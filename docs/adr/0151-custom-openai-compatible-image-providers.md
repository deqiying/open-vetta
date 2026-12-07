# ADR-0151：在 OpenAI 兼容协议上放开自定义图片服务

## 状态

已采纳。部分修订 ADR-0057（Vetta Provider 内置于 desktop）与 `image-gen` README 中「自定义 API 逃生舱已撤」的结论；不改变 ADR-0056（服务端按积分计量，服务端仓库中）与 ADR-0059（通用媒体协议）。

## 背景

「设置 → Agent 配置 → 图片」的下拉只列出已注册的媒体 Provider，实际只有内置的 `desktop-app:vetta` 网关 Provider。用户要用自己的生图服务（官方 OpenAI、聚合站、自建网关）无处可填（openvetta/open-vetta#75、openvetta/open-vetta#71）。

此前撤掉「自定义 API」的理由有两条：客户端不应持有 key；一旦允许自带 key，客户端就要自养一套 provider 适配，而改图协议各家不同，与服务端已有适配形成长期双维护。项目负责人评估后决定：**只在 OpenAI 兼容这一种协议上放开**，其余协议仍不支持。

## 决策

### 1. 一种协议，两个端点

新增主进程内的 OpenAI 兼容图片 Provider 工厂（`openai-compatible-image-provider.ts`），只发：

- 文生图：`POST {baseUrl}/images/generations`，JSON：`model`、`prompt`、`n=1`、`size`；
- 图生图：`POST {baseUrl}/images/edits`，`multipart/form-data`：`model`、`prompt`、`n`、`size`、`image`。

响应只认 `data[0].b64_json` 或 `data[0].url`。Base URL 由用户填写并包含版本段（如 `https://api.example.com/v1`）。不做路径改写、不做其他协议（Replicate、Gemini、聚合站私有改图形态等）的适配——这些仍是明确不支持。

### 2. 每个用户配置对应一个注册到现有 Registry 的 Provider

用户可添加多条服务：名称、Base URL、API Key、模型名，并标注支持文生图 / 图生图。每条注册为 `custom-openai:<uuid>`，`ownerId = desktop-app`，模型目录里有且仅有用户填的那个模型。因此：

- 设置页两个下拉、`image-gen` 插件的 `selectImageProvider` / `selectImageModel`、Registry 的模型校验全部沿用，**不改插件、不改协议**；
- 插件仍然不感知 key、不能指定 URL（ADR-0057 的「媒体 API 不接受 path、URL、header、token」不变）；
- 未标注的模式不会出现在对应下拉里，Registry 会拒绝该模式的提交。

### 3. 机密边界

- API Key 只写入 `CredentialVault`（Electron safeStorage 加密，命名空间 `image-providers`，与模型 key 同一机制）。
- 非机密字段存 `~/.vetta/desktop-app/custom-image-providers.json`，**不**进 `desktop-config.json`，key 绝不进任何明文文件。
- 渲染进程是单向写入：`save` 可带 `apiKey`，`list` 只返回 `hasApiKey`；编辑时 key 留空表示沿用。
- key 只在发请求时从 Vault 取出，写入 `Authorization` 头；不进 Provider 描述符、Registry 日志、Job 元数据。上游错误文本若回显了 key，会在进入错误信息前被替换为 `***`，且只回显 JSON 错误里的 `message`、不回显整页 HTML。
- 图片响应是 URL 时，仅当与 Base URL 同源才附带 `Authorization`，避免把 key 发给 CDN 等第三方。
- 编辑时若 Base URL 的主机（origin）变了，必须重新输入 key，避免把旧 key 悄悄发给另一个服务。
- Base URL 仅允许 `http(s)`，禁止内嵌用户名密码、query、fragment。允许 `http` 是为了本机/内网自建网关。
- 安全存储不可用（`safeStorage` 无后端）时拒绝保存，不降级为明文。

### 4. 网络栈

请求走 Electron `net.fetch`（Chromium 网络栈），跟随应用代理设置；超时 300 秒，可随任务取消。

## 边界与不做

- 不做协议探测、模型列表拉取、连通性测试按钮。
- 不做按次计费、尺寸白名单：尺寸原样转发给上游，由上游决定是否接受；价格由用户自己的账户承担。
- 不做视频；不做 OpenAI 之外的协议。
- 自定义服务与内置 Vetta 网关并存；「自动选择」仍优先内置 Vetta Provider，不会因用户添加了自定义服务而静默改走用户 key。

## 结果

- `image-gen` README 关于「逃生舱已撤」的描述改为「仅在 OpenAI 兼容协议上由宿主提供」；插件侧仍无凭据设置项、无 `network.fetch` 权限。
- 双维护风险被限定在两个端点、一种响应形态内；改图的私有形态差异继续只在服务端适配。
- 遗留：未在真实第三方服务上做联调；各家对 `size`、`n`、`images/edits` 字段的容忍度不同，不兼容时会以上游错误信息的形式返回给 Agent。

## 修订：复用 `models.json` 已有 AI 服务商的生图模型

后续实践中，用户在「模型配置」（`models.json`）里已维护好了 OpenAI 兼容网关的 Base URL、API Key 与自定义请求头，再在「Agent 配置 → 图片」重复录入同一端点成本过高。因此补充以下能力，与独立的「自定义图片服务」并存：

1. **`models.json` 模型定义增加 `imageGeneration?: { textToImage?: boolean; imageToImage?: boolean }`**：
   - 在模型编辑弹窗可直接勾选「文生图 / 图生图」，并通过 `models.dev` 元数据查找（`modalities.output` 包含 `image`）提供自动补齐建议；
   - 主进程新增 `ModelConfigImageProviderBridge`，监听 `models.json` 变更，将启用状态、具备合法 `http(s)` Base URL 且含生图标记模型的服务商注册为 `model-config:<providerId>`，复用同一 OpenAI 兼容图片协议实现（并透传服务商的自定义 `headers`）。
2. **保留独立的「自定义图片服务」**：
   - 已有 `custom-image-providers.json` 与独立添加入口保持不变，方便为生图单独配置独立网关、密钥或专门的模型集合；两者注册到同一 `MediaProviderRegistry`，均可在「Agent 配置 → 图片」的下拉中选用。
3. **机密边界不变**：
   - 桥接服务商的 API Key 仅在 `submit()` 时从 `ModelCredentialStore` / 环境变量按需读取，不进描述符与日志；若服务商未配置任何密钥（如本机免鉴权网关），允许不附带 `Authorization` 头请求；同源下载策略与错误脱敏保持一致。

## 修订（2026）：多协议适配与 2025–2026 生图能力升级

随着主流生图模型（OpenAI `gpt-image-1.5` / `gpt-image-1`、Google `gemini-2.5-flash-image` / `gemini-3-pro-image-preview` 及 OpenAI Responses 原生 `image_generation` 工具）成为常规端点，仅支持单一 `/images/*` 协议与单图编辑已无法覆盖用户自带的官方/聚合服务。本次修订按以下边界扩展，不改变机密存储与插件无凭据原则：

1. **三套显式生图协议（`ImageGenerationProtocol`）**：
   - `openai-images`（默认，向后兼容旧配置）：`POST {baseUrl}/images/generations`（JSON）与 `POST {baseUrl}/images/edits`（`multipart/form-data`，单图用 `image`，多图 2–16 张用 `image[]`，可选 `mask`、`quality`、`background`、`output_format`、`input_fidelity`）。
   - `google-gemini`：`POST {baseUrl}/models/{model}:generateContent`（JSON，`responseModalities: ["IMAGE"]`，支持 1–16 张 `inlineData` 参考图、`imageConfig.aspectRatio` 与 `imageConfig.imageSize`），默认使用 `x-goog-api-key` 认证头（若配置了自定义认证头则尊重用户头），不支持 `mask` 时返回明确 `invalid-request`。
   - `openai-responses`：`POST {baseUrl}/responses`（JSON，携带 `tools: [{ type: "image_generation", ... }]`、`tool_choice: { type: "image_generation" }`、`store: false`，支持 1–16 张 `input_image`），从 `output` 中提取 `image_generation_call.result`，不支持 `mask` 时返回明确 `invalid-request`。
   - 「自定义图片服务」显式保存 `protocol`（旧配置缺省回退 `openai-images`）；`models.json` 的 `imageGeneration.protocol` 可按模型显式覆写，未填写时按 `api` 推断（`google-generative-ai` → `google-gemini`，其余 → `openai-images`）。
2. **公共媒体契约与 `image-gen` 工具增强**：
   - `MediaGenerateInput` / `PluginMediaGenerateRequest` 增加可选的 `quality`、`background`、`outputFormat`、`inputFidelity`（仅在调用方显式指定时透传给上游，保持对严格校验旧网关的最小载荷兼容）。
   - `edit_image` 支持最多 16 张参考图（`sourceImageIds` / `sourceImagePaths`）及可选 `maskImagePath`（以 `role: "mask"` 传给宿主），并完整兼容原有单图 `sourceImageId` / `sourceImagePath`。
3. **统一环境变量 API Key 解析**：
   - `ModelConfigImageProviderBridge` 与 `CustomImageProviderManager` 统一复用 `@vetta-org/runtime-node` 的 `createNodeConfigurationValueResolver`，在配置值为环境变量名（如 `OPENAI_API_KEY`）、`env:VAR`、`$VAR`、`${VAR}` 或 `!cmd` / `cmd:` 时按需解析；仍不隐式回退读取未配置的宿主环境变量。

## 修订（2026-12）：移除独立「自定义图片服务」，全面收口至「模型配置」

为消除「Agent 配置 → 图片」与「模型配置」两套并行的端点与密钥维护入口，本次修订完全移除独立的「自定义图片服务」：

1. **移除独立入口、存储与 IPC**：
   - 移除「Agent 配置 → 图片」中的自定义图片服务列表与表单，仅保留文生图/图生图默认模型选择与「前往模型配置」跳转入口；
   - 移除 `CustomImageProviderManager`、`vetta:media:custom-image-providers:{list,save,remove}` IPC 通道与 preload `media.customImageProviders` 接口；
   - 启动时通过幂等迁移（`migrateLegacyCustomImageProviders`）自动把存量 `~/.vetta/desktop-app/custom-image-providers.json` 及 Vault `image-providers` 命名空间密钥迁入 `models.json` 与 `ModelCredentialStore`，并同步改写 `desktop-config.json` 中指向 `custom-openai:<id>` 的默认路由为 `model-config:<providerId>`，成功后清理旧文件与旧密钥。
2. **专用纯生图端点类型与对话模型隔离**：
   - 「模型配置」的端点 API 类型新增 `openai-images` 与 `google-gemini-images` 两个纯生图端点类型（同时保留 `openai-completions` / `openai-responses` / `google-generative-ai` 等混合端点能力）；
   - `ModelConfigImageProviderBridge` 将 `google-gemini-images` 与 `google-generative-ai` 默认推断为 `google-gemini` 生图协议，`openai-images` 默认推断为 `openai-images` 生图协议，并支持模型级 `imageGeneration.protocol` 显式覆写；
   - 凡有效 API 为 `openai-images` 或 `google-gemini-images` 的纯生图模型，在 `coding-agent` `loadLocalModelConfig`、`ModelSettingsService.list()` 与桌面端对话模型选择器 `useModelOptions` 中统一排除，避免污染聊天与默认模型选择；在模型编辑表单中默认开启「支持文生图」并隐藏仅对对话模型有效的参数。
