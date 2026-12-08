---
status: accepted
---

# 语音模型由用户按需安装，安装包只带 Windows x64 语音引擎

> 「安装包携带 Sherpa 引擎」的部分已由 [ADR-0175](./0175-on-demand-speech-engine.md) 取代：引擎与模型一起按需安装。

## 背景

[ADR-0070](./0070-windows-local-streaming-speech-input.md) 让启用语音的 Windows x64 构建在打包时下载约 160 MiB 的中文 Zipformer 模型，作为 `Resources/speech-models/` 随包分发，运行时不联网、不提供下载入口。Desktop 改为面向开发者后，大多数用户不使用语音输入，却要为它承担安装包体积；v0.6.42 的 Windows x64 发布 ZIP 中，模型约占 120 MiB（压缩后，不含 Sherpa）。默认构建还因此依赖模型上游的可达性。

## 决策

1. **拆开「编译语音能力」与「分发模型数据」。** 启用语音的 Windows x64 包仍包含 Sherpa-ONNX 原生依赖、识别宿主和麦克风入口；任何默认包都不包含模型数据。`build`、`prepare-pack.js` 与默认发布 CI 不读取模型 manifest，不下载、不复制模型，也不登记 `speech-models` extraResources。
2. **保留 `VETTA_SPEECH_INPUT_ENABLED` 的原语义。** 它仍是严格的构建范围开关：`false` 时引擎、识别宿主、麦克风权限装配与入口都不进入产物；它不是「下载模式」切换，也不新增捆绑模型的构建模式。Windows ARM64、macOS 与 Linux 不增加入口或语音原生库。
3. **模型由用户确认后在应用内安装。** 点麦克风发现未安装时先提示体积与用途，用户确认后才联网，不申请麦克风权限、不开始录音。主进程按源码内 manifest 下载到 Vetta 用户目录（`~/.vetta/speech-models/<model-id>/`），逐文件校验长度与 SHA-256 后原子发布；失败、取消或异常退出不把部分下载当作已安装。安装后识别仍在独立 utility process 中离线运行。
4. **升级不迁移、不自动下载。** 新版不复制旧安装包内的模型，旧版语音用户升级后首次使用需显式下载一次；之后同 ID、同校验清单的用户目录安装可跨应用升级复用。回退到旧版时，旧版按原规则读取自身随包模型，不删除用户目录。
5. **`prepare:speech-models[:dev]` 只作显式入口保留。** 它用于开发调试和实模型 smoke（如 `verify:speech-host`），不挂回默认打包链路。
6. **打包合同由机械检查守护。** `prepare-pack.js` 拒绝登记 `speech-models` / `vendor`；electron-builder `afterPack` 检查真实产物，禁止 `Resources/speech-models/`，并要求 `sherpa-onnx-win-x64`（含原生代码）当且仅当产物为启用语音的 `win32-x64` 时存在；`verify:desktop:contracts` 静态检查默认打包脚本不调用模型准备。

## 备选方案

| 方案 | 结论 | 原因 |
| --- | --- | --- |
| 维持随包分发 | 否决 | 所有 Windows x64 用户为少数人使用的功能承担约 120 MiB 下载与磁盘占用 |
| 新增「捆绑模型」构建模式 | 否决 | 多一条需要长期验证的发布矩阵分支，且与按需安装的升级语义冲突 |
| 用 `VETTA_SPEECH_INPUT_ENABLED` 兼作下载模式开关 | 否决 | 改变既有开关语义，关闭构建与按需构建难以区分 |
| 首次启动自动下载 | 否决 | 未经确认联网并占用带宽；离线环境首启体验受影响 |
| 升级时自动复制旧随包模型 | 否决 | 安装目录随版本切换和卸载变化，复制时机与完整性都不可控；显式下载一次的代价更可预期 |

## 后果

- 默认 Windows x64 安装包不再包含模型；默认构建不再依赖模型上游可达。
- 语音用户首次使用多一次显式下载（当前约 160 MiB 原始文件），之后离线可用。
- 运行时新增模型下载、校验、取消与移除路径，以及独立的模型安装状态；这些由主进程语音服务与设置 UI 承担，IPC 不接受 Renderer 传入的 URL 或路径。
- 本 ADR 取代 ADR-0070 中「模型随包分发、运行时不提供下载」的部分；Sherpa 版本、utility process 隔离、音频采集与权限边界等其余决策不变。模型 manifest 需固定到上游 revision，并在发布前复核长度、SHA-256 与模型使用条款。
