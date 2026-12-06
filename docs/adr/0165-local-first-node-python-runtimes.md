---
status: accepted
---

# Node.js / Python 本机优先，安装包不再内置解释器

## 背景

[ADR-0011](./0011-bundled-portable-runtimes-and-source-redirection.md) 面向没有开发环境、只能访问国内镜像的普通用户：把当前平台的 Node.js 与 python-build-standalone 归档随安装包分发，首启拷到 `~/.vetta/runtimes/`，托管版在 PATH 中永远优先，并向全局 `process.env` 注入 npmmirror / 清华镜像。

Desktop 现在面向开发者。开发者通常已有自己的 Node.js / Python、registry、pip 配置和虚拟环境；托管版前置会让同一项目在 Vetta 内外行为不一致，全局镜像注入会覆盖项目钉住的私有源。v0.6.42 的 Windows 发布 ZIP 中，Node.js / Python 归档约占 x64 77 MiB、ARM64 70 MiB，每个用户都要下载。[ADR-0134](./0134-git-detection-over-bundling.md) 已经对 Git 采用「检测并引导安装、系统版优先」，体验得到验证。

## 决策

1. **默认包不内置 Node.js / Python。** 移除 vendor staging 与 `vendor` extraResources；应用启动不 seed、不下载、不自动升级解释器。没有解释器时应用照常启动和进入会话，依赖它的功能给出解释与安装入口。打包由 `prepare-pack.js` 与 electron-builder `afterPack` 的资源合同检查守护。
2. **本机兼容版优先，私有版后备。** 检测到满足调用要求的本机解释器即使用，即使私有版也存在；本机没有可用候选时，使用 Vetta 用户目录中仍兼容的私有版（优先推荐版本，否则继续使用已安装的兼容版本）。两者都没有时显示「未检测到」或「版本不兼容」。
3. **私有版只在用户操作时安装。** 「设置 → 应用环境」提供「重新检测」「为 Vetta 安装」「修复 / 卸载」。Node.js 来自官方 `nodejs.org/dist` 归档，Python 来自 GitHub Releases 上 `astral-sh/python-build-standalone` 的 `install_only` 归档；来源、推荐版本、平台文件名与校验信息由 `apps/desktop/src/main/runtimes/manifest.json` 统一维护。本次不同时升级推荐版本（Node.js `22.22.2`、Python `3.13.12`）。
4. **不改全局环境，不强推镜像。** 不写系统 PATH、注册表、登录脚本、系统级包目录、全局 npm 前缀或 pip 配置。使用本机环境时尊重用户与项目的 registry、pip 配置和虚拟环境；项目显式指定的解释器或已激活的虚拟环境不被私有版覆盖。
5. **一次选择，统一生效于新进程。** Agent Shell、插件命令、`host-node` 服务、stdio MCP 与 IM sidecar 的子进程环境从未注入托管项的基线重建，`node/npm/npx` 与 `python/pip` 来自同一次选择。重新检测或安装后只影响新启动的进程，已启动的终端、MCP、插件服务与 IM sidecar 不强行重启，需要时提示用户重启。
6. **保留升级数据。** 旧版已解压的私有安装、项目文件与登记信息保留，作为后备继续可用，不自动删除；旧托管 npm / pip 包不迁移到系统环境。卸载只删除用户确认的 Vetta 私有目录。
7. **构建矩阵不变。** `VETTA_VENDOR_PLATFORM` 保留为目标平台标签，继续供 CLI、IM gateway、原生依赖与语音能力的目标解析使用。

## 备选方案

- **保持内置、只把托管版降为后备。** 体积问题不变，且大多数开发者永远用不到内置版。
- **首启自动下载私有版。** 未经确认联网；本机已有兼容版时纯属浪费。
- **引入版本管理器或全局切换器。** 与用户已有的 nvm / pyenv / uv 等工具重叠，超出「让 Vetta 能用上一个兼容解释器」的范围。
- **继续使用 npmmirror 作为 Node.js 首选源。** 面向开发者后以官方来源为准，减少镜像同步延迟和来源差异带来的校验问题；需要镜像的用户可自行配置本机环境。

## 后果

- 默认包体积下降（参考值：Windows x64 约 −77 MiB，ARM64 约 −70 MiB，以同格式最终产物为准）；macOS 不再需要为内置解释器逐个签名公证。
- 默认构建不再依赖 npmmirror / GitHub 解释器下载的可达性。
- 没有本机解释器且无法访问 `nodejs.org` / GitHub 的用户需要自行准备环境；这是面向开发者后的已知取舍。
- 本 ADR 取代 ADR-0011 中「随包内置 vendor、托管版永远前置、全局注入国内镜像」的部分；「不碰原生编译工具链」等边界仍然成立。Git 的合同（ADR-0134）不变。
