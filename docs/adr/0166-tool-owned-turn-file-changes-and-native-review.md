# ADR-0166：以工具层结构化变更证据和 Desktop 原生审阅替代 Git 插件工作区快照

日期：2026-12-06

状态：已接受

## 背景

此前「本轮 Agent 改动」卡片与「本轮」审阅视图由内置 Git 系统插件（`packages/plugins/presets/git`）实现：在 `turn-start` 和 `turn-end` 时使用私有索引（`vetta-turn-snapshot.index`）对整个 Git 工作区执行 `git add -A` 与 `git write-tree`，再按 `cwd` 存储最近一轮的两棵树差值。

这种实现存在三个结构性缺陷：

1. **只读轮误报与外部污染**：本轮仅执行读取/搜索工具，期间同仓库被其他并行会话或用户手动修改的文件也会进入快照差值，被标为「本轮改动」。
2. **多会话串台**：状态与持久化均按 `cwd` 全局共享，同项目下切换会话会看到其他会话的改动卡片，且仅能保留最近一轮。
3. **单活订阅导致基线漂移**：插件只订阅当前活跃会话，切走会话漏接 `turn-start` 后在 `turn-end` 回退到旧的 `lastKnown` 快照，将两轮之间的外部编辑一并算入本轮。

## 决策

- **工具层产出精确变更事实**：在 `@vetta/runtime-tools` 定义 `CodingToolFileMutation` 合同，`@vetta/runtime-node` 的 `edit` 与 `write`（以及 `@vetta/runtime-ssh` 的远端 `write` 读前端口）在成功落盘后回调 `onFileMutated`，报告工作区内相对路径、新增/修改操作、写前/写后字节以及二进制/超限标记（单侧上限 2 MiB）。观测器错误与工具执行结果隔离。
- **明确归因边界**：本轮改动仅归因结构化文件编辑工具（`edit` / `write`）；`bash` / `shell` 命令产生的任意磁盘副作用继续由 Git 面板的「变更」页承接，不在共享工作区中猜测来源。
- **会话级净变化聚合与轻量持久化**：`@vetta/coding-agent` 新增 `TurnFileChangesParticipant`（实现 `RuntimeDocumentParticipant`），按 `turnId` 合并同一轮内对同一文件的多次修改（保留首次写前与最后写后，净零变更自动剔除），仅在有净变更的回合结束时将轻量元数据写入 `vetta.turn_file_changes` custom entry，并通过 `session.extension` 实时通知渲染进程。只读轮次不写任何条目或快照。
- **会话私有 Blob 快照与安全回滚**：Desktop 主进程 `NodeTurnSnapshotStore` 按会话路径哈希在 `~/.vetta/desktop-app/turn-snapshots/` 存放内容寻址的写前/写后字节与 sidecar 状态（`revertedPaths` 及未发送审阅意见），不碰 `.git`、不与运行中会话的 `.jsonl` 竞争写锁，并在删除会话时联动清理、按会话配额（100 MiB）裁剪最旧 Blob。`TurnChangesService` 生成标准 unified diff，在本地和 SSH 远端撤回/恢复前均执行 SHA-256 哈希冲突检测，仅在用户确认 `force: true` 时覆盖后续外部修改。
- **迁出为 Desktop 原生能力并支持每轮历史挂卡**：每条改过文件的历史助手回复下方都挂载原生 `TurnChangesCard`（最新轮默认展开，历史轮默认折叠，展开态外置至 `expansionStore`），原生内置「审阅」Activity Tab（`turn-review`）支持在当前会话所有有改动的历史轮次间切换查看 diff、逐行评论并发送给 Agent，Git 与非 Git 项目均可用。
- **内置 Git 插件瘦身**：移除 `packages/plugins/presets/git` 中的私有索引快照、Turn 卡与本轮审阅实现及 `ui.slot.turn-card` 权限，回归纯粹的工作区变更、提交图与顶栏分支状态职责。

## 备选与后果

- **未在 Git 插件内继续保留整仓快照并仅加工具门控**：虽然能拦截纯只读轮次，但一旦本轮执行了 `edit` 或 `bash`，同目录并发会话和手动编辑仍会混入 diff，且仍受限于单活订阅与按 `cwd` 共享的架构。
- **未在本次同时引入每会话 Git Worktree**：Worktree 隔离属于独立的并行开发工作流改造，留待后续独立决策；本次先彻底修复单目录与多会话下的本轮变更归因、历史多轮回看与安全撤回。
- **后果**：只读轮次不再产生误报，多会话与历史轮次天然隔离，非 Git 项目获得同等审阅体验；代价是单靠 `bash`/`shell` 改写的文件不会出现在单轮卡片中（仍在 Git「变更」页完整可见），且历史撤回受限于会话私有快照目录的配额与保留周期。
