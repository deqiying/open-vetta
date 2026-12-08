---
status: accepted
---

# Sherpa 语音引擎与语音模型一起按需安装，安装包不再携带

## 背景

[ADR-0164](./0164-on-demand-speech-models.md) 把约 160 MiB 的语音模型改为由用户在应用内下载，但启用语音的 Windows x64 包仍然携带 `sherpa-onnx-win-x64` 原生引擎（约 22 MiB，主要是 `onnxruntime.dll`），并把它从 asar 中解包。在决定下载模型之前，引擎本身用不上；而大多数用户永远不会使用语音输入。

## 决策

1. **引擎也是一个按需资源包。** `speech-input/engine-manifest.json` 固定 npm 包版本，并列出每个文件的长度、SHA-256 和镜像地址（jsDelivr 的 `cdn` 与 `fastly` 两个 npm 镜像）。引擎安装到 `~/.vetta/speech-engine/<id>/`，下载、校验、原子发布、取消和清理都使用与模型相同的 `asset-packs/pack-installer`。npmmirror 不对这个包提供单文件访问，因此不作为下载源。
2. **对用户仍然是一个「离线语音模型」。** `SpeechModelManager` 同时管理引擎和模型，两者都就绪才算就绪。状态里的 `totalBytes` 只计算尚未安装的部分；一次确认按「先引擎、后模型」的顺序下载缺失的组件。移除时两者一起删掉。IPC 与 Renderer 合同不变。
3. **识别宿主按绝对路径加载引擎。** `initialize` 命令新增 `engine` 字段，宿主用 `createRequire` 加载用户目录中的 `sherpa-onnx.node`，同目录的 DLL 由 Windows 按模块所在目录解析。宿主仍然运行在独立的 utility process 中。
4. **打包合同收紧。** `sherpa-onnx-win-x64` 不再 staged、external 或解包；`afterPack` 发现任何产物带有它就让构建失败。`VETTA_SPEECH_INPUT_ENABLED` 仍然决定识别宿主和麦克风入口是否进入产物。
5. **开发依赖保留。** `sherpa-onnx-win-x64` 仍然留在 `optionalDependencies` 中，供 `verify:speech-host` 冒烟测试使用，同时作为清单的比对基准：测试要求清单版本与依赖版本一致，并在包存在时逐文件核对长度和哈希。

## 备选方案

| 方案 | 结论 | 原因 |
| --- | --- | --- |
| 保持引擎随包 | 否决 | 所有 Windows x64 用户都要为少数人使用的功能多下载 22 MiB |
| 从 npm tarball 下载后解压 | 暂不采用 | 需要额外的归档解压与路径校验；逐文件下载可以直接复用现有的校验和发布流程 |
| 引擎与模型合并为一个资源包 | 否决 | 安装记录会变化，老用户已经下载的 160 MiB 模型会被判为不匹配，需要重新下载 |

## 后果

- Windows x64 安装包再减少约 22 MiB（解压后）。
- 已经下载过模型的老用户升级后，第一次使用语音时只需补下约 22 MiB 的引擎。
- 引擎下载依赖 jsDelivr 可达；两个镜像都不可达时，界面显示与模型下载失败相同的提示和重试入口。
- 引擎二进制由上游 npm 包发布，没有 Vetta 的签名；完整性由固定的 SHA-256 保证。
