# ADR-0177：读写屏障分段波次并发工具调度与保序消息提交

日期：2026-12-09

状态：已接受

## 背景

此前 `@vetta/agent-core`（`executeRuntimeToolCalls` 与 `executeToolCalls`）对单次模型响应返回的多条 `toolCall` 全部严格串行 `await`。当模型在一次响应中同时发起多个只读或独立工具（如多次 `read`、`grep`、`glob`、`bash`）时，总耗时为各调用串行累加；而在混入写入操作（如 `edit`、`write`）时，直接整批盲目并发又会破坏同文件顺序编辑与 ADR-0166 的单轮文件变更归因。

此外，`@vetta/runtime-core` 的 `AgentEventProjector` 此前在收到 `tool_execution_finish` 时立即发射持久化 `message` 事件。若并发波次按完成顺序结束，直接落盘会导致磁盘 JSONL 顺序与内存 `state.messages` 及 `assistant` 的 `toolCall` 原始顺序不一致。

## 决策

- **Fail-closed 工具并发合同**：在 `@vetta/agent-core`（`RuntimeToolDefinition` / `AgentTool`）与 `@vetta/runtime-core`（`RuntimeToolDefinition`）增加可选布尔字段 `supportsParallelToolCalls?: boolean`，缺省视为 `false`（充当独占串行屏障）。`@vetta/runtime-tools` 的 `freezeToolDefinition` 与 `@vetta/runtime-core` 的 `toAgentTool` 显式透传该字段；未加载工具的 `unlisted-tool-stub` 保持默认 `false`。
- **静态分段波次调度（Wave Partitioning）**：在 `packages/agent/src/shared/tool-batch-scheduler.ts` 实现纯函数 `partitionToolCallWaves` 与 `runWaveWithConcurrency`，由 `executeRuntimeToolCalls` 与 `executeToolCalls` 共享：
  - 连续的 `supportsParallelToolCalls === true` 调用合并为同一个 `parallel` 波次；
  - 任意 `supportsParallelToolCalls !== true`（含未知工具）独立成为长度为 1 的 `serial` 屏障波次，严格隔离前后波次；
  - 单波次默认并发上限 `maxParallelToolCalls = 8`（可在 `AgentRunLimits` / `AgentLoopLimits` 配置），避免本地子进程或 SSH 通道过载；
  - 波次内单个工具报错只转为自身的 `isError: true` 结果，不取消同波次兄弟工具；`AbortSignal` 传播至波次内全部在途调用并等待收尾后退出；`steering` 消息在每个波次结束后检查，命中时跳过后续所有未启动波次。
- **实时观测与保序持久化分离**：`tool_execution_finish` / `tool.execution.end` / `tool.end` 按真实完成顺序实时发射，保证 UI 卡片与 Telemetry 耗时精确；`AgentEventProjector`（以及 `agentLoop` 的 `message_start`/`message_end`）按 `assistant` 消息中的原始 `toolCall` 顺序缓冲并冲刷 `toolResult` 消息，确保磁盘 JSONL、`turn.end` 与模型上下文顺序完全一致。
- **工具分类策略**：
  - `@vetta/runtime-node/coding`（同时覆盖 `@vetta/runtime-ssh`）：`read`、`grep`、`glob`、`find`、`ls`、`dir_tree`、`bash`、`shell` 标记为 `supportsParallelToolCalls: true`；`edit`、`write` 显式标记为 `false` 充当屏障；在 `bash`/`shell` 描述中引导模型用 `&&` 或分轮处理存在先后依赖的命令。
  - `@vetta/coding-agent` 与 `@vetta/agent-team` 中的纯只读查询工具（`current_time`、`get_goal`、`kb_list_available_tags`、`kb_filter_by_tags`、`list_agents`、`team_list_members`、`team_get_task`、`team_read_shared_history`）标记为 `true`；交互阻塞、状态写入、工具面变更与子代理控制类工具保持默认 `false`。
  - 外部扩展（MCP / Plugin / Extension）默认 `false`；`@vetta/runtime-mcp`、`@vetta-org/capability-sdk` 与 Desktop MCP 配置开放 Server 级 `supportsParallelToolCalls?: boolean` 开关并纳入工具刷新 `fingerprint`。
- **并发沙箱授权去重**：`packages/coding-agent/src/execution/sandbox/tool-utils.ts` 对同一会话并发触发的 `confirmSandboxPermission` 按 `sessionId` 串行化并在进入临界区后重查 `findSessionGrant`，避免并发越界读取同一目录时重复弹窗。

## 备选与后果

- **未在 TS 中手写异步 `RwLock` 队列**：静态分段波次与严格 FIFO 读写锁语义等价，但纯函数更易验证、与波次级 `steering` 检查及保序提交天然契合。
- **未对 `bash`/`shell` 采用黑名单写检测或动态白名单分类**：已有 `collectShellWritePermissionRequests` 面向工作区外路径预检，漏判 Git 写命令、构建器、格式化器与脚本写入；本期采用纯静态 `true` 加工具描述约束，获得最大并发收益且零命令解析误杀，代价是模型若在同一轮拆发有依赖的 `bash` 调用可能触发竞态并需下轮重试。
- **后果**：混合工具批次（如 `[read, read, bash, edit, grep, grep]`）实现「前置并行 → 写入屏障串行 → 后置并行」，且不破坏会话持久化顺序、Prompt Cache 稳定性和 ADR-0166 文件变更归因。
