# 构建模式与环境变量

*[English](./build-modes.en.md)*

Vetta Desktop 只有一种发行形态：**不连接任何 Vetta 服务端**（serv-less）。账号登录、订阅与积分、云端能力市场、远程模型目录这些依赖服务端的能力已经移除，决策记录见 [ADR-0156](../adr/0156-desktop-drops-vetta-serv.md)。

客户端能力全部在本地：本地会话、编码 Agent、插件系统、主题、自带 API Key 的模型、IM 旁路、知识库，以及来自 GitHub 仓库的能力市场。

能力来源只来自 GitHub 仓库与本地安装状态。发行版通过 `VETTA_OPEN_MARKETPLACE_REPOSITORY` 注册可选的内置默认仓库；
未设置、空串或纯空白表示不注册，代码不兜底到官方地址。
用户可在「能力 → 市场来源」管理多个 GitHub 仓库，分别启停、自动更新或手动刷新；单源失败不阻断其他来源。
同名能力保留来源身份，实际安装冲突仍需显式处理，不会静默覆盖。

`VETTA_OPEN_MARKETPLACE_REPOSITORY` 用于声明发行版的内置默认仓库；日常添加来源使用界面，无须重新构建。
移除环境配置不会删除已经保存的来源，也不会卸载能力；已有来源可在界面停用。
默认省略 `VETTA_OPEN_MARKETPLACE_ARCHIVE_URL`，让它从仓库与分支推导。
修改环境文件后须重启开发进程（仅刷新页面无效）；之后仓库内容更新只需点击刷新。
来源与升级语义见 [GitHub 能力市场](../open-marketplace.md)。

---

## 打包构建

Windows、macOS、Linux 使用同一个入口；脚本按当前宿主选择平台，并通过 `openvetta/open-vetta` 的 GitHub Releases 更新。GitHub 能力来源仅取环境配置，不由脚本自动补充。

```bash
cd apps/desktop
bun run dist:opensource
```

需要只生成解压目录用于验证时：

```bash
bun run dist:opensource -- --target dir
```

fork 可在 `apps/desktop/.env.opensource` 覆盖 GitHub 仓库和 Marketplace 坐标；provider 不能覆盖：

```bash
VETTA_UPDATE_GITHUB_OWNER=your-org
VETTA_UPDATE_GITHUB_REPO=your-fork
VETTA_OPEN_MARKETPLACE_REPOSITORY=your-org/your-marketplace
```

构建环境**不接受** `VETTA_SERVER_URL` / `VETTA_SITE_URL`——登录、官方市场与远程模型目录都不在产物里，配置它们会直接让前置检查失败。

## 环境变量文件

`.env.*` 一律不纳入版本控制。`apps/desktop/.env.example` 是变量索引，复制成 `.env.development` 后按需修改。

打包时用 `VETTA_BUILD_ENV=<mode>` 指定加载哪个 `.env.<mode>`：

```bash
VETTA_BUILD_ENV=production bun run pack     # 读 .env.production
bun run pack:test                           # 等价于 VETTA_BUILD_ENV=test
```

优先级：**命令行内联 > 进程环境变量 > `.env.<mode>` > `.env` > 代码默认值**。

### 参考：典型的 `.env.production`

本团队官方发版用的配置，供参考——你的生产端点、更新源、租户大概率不同：

```bash
VETTA_UPDATE_PROVIDER=generic
VETTA_UPDATE_URL=https://releases.openvetta.com/desktop/stable
VETTA_R2_BUCKET=vetta-releases
VETTA_R2_PREFIX=desktop/stable
VETTA_TENANT=common
VETTA_SPEECH_INPUT_ENABLED=false
```

### 参考：典型的 `.env.test`

```bash
# 未配置 provider 时默认使用 stable 更新源；测试专用地址可显式覆盖 VETTA_UPDATE_URL。
VETTA_UPDATE_PROVIDER=generic
VETTA_UPDATE_URL=https://releases.openvetta.com/desktop/test
```

---

## 变量参考

### 能力市场来源

| 变量 | 说明 |
| --- | --- |
| `VETTA_OPEN_MARKETPLACE_REPOSITORY` | 可选的内置 GitHub 源；留空不注册，没有仓库地址默认值 |
| `VETTA_OPEN_MARKETPLACE_REF` | 分支或标签，缺省 `main` |
| `VETTA_OPEN_MARKETPLACE_ARCHIVE_URL` | 直接指定归档地址，省略时由仓库与 REF 推导 |

### 构建期裁剪

| 变量 | 说明 |
| --- | --- |
| `VETTA_SPEECH_INPUT_ENABLED` | 整个构建范围的语音能力开关，只接受 `true` / `false`，缺省开启。开启时仅 Windows x64 包编入 Sherpa 原生引擎、识别宿主与麦克风入口；`false` 时三者都不进入产物。任何取值都不打包语音模型 |
| `VETTA_TENANT` | 系统插件租户，决定打包哪些 preset 插件。取值见 `packages/plugins/tenants.json` |
| `VETTA_BUILD_ENV` | 指定加载哪个 `.env.<mode>` |

### 默认包不含的内容

所有默认包都不含语音模型数据，也不含 Node.js / Python 解释器（[ADR-0164](../adr/0164-on-demand-speech-models.md)、[ADR-0165](../adr/0165-local-first-node-python-runtimes.md)）。构建与打包不访问模型或解释器下载源，没有新增的「捆绑模型」或「捆绑运行时」构建模式：

- 语音模型由用户在应用内确认后下载；`bun run prepare:speech-models[:dev]` 只用于开发和实模型 smoke。
- Node.js / Python 优先使用本机已安装的兼容版本，缺失时用户可在「设置 → 环境」为 Vetta 安装私有版本。
- `VETTA_VENDOR_PLATFORM` 仍是目标平台标签，供 CLI、IM gateway、原生依赖与语音目标解析使用，不再下载解释器；`VETTA_SKIP_VENDOR` 已无作用。
- 打包时 `prepare-pack.js` 拒绝登记 `speech-models` / `vendor` 资源，electron-builder `afterPack` 再检查真实产物：不得出现这两个目录，Sherpa 只能出现在开启语音的 Windows x64 包中。

### 开发期开关

| 变量 | 说明 |
| --- | --- |
| `VETTA_SHOW_UI_THEME` | `true` 时在外观设置里显示「界面主题」区段 |

### 自动更新

| 变量 | 说明 |
| --- | --- |
| `VETTA_UPDATE_PROVIDER` | `github`（正式发行）或 `generic`（自建更新源） |
| `VETTA_UPDATE_URL` | `generic` 用，适用于 R2、自建对象存储或任意静态 HTTP/CDN 根路径 |
| `VETTA_UPDATE_GITHUB_OWNER` · `VETTA_UPDATE_GITHUB_REPO` | GitHub 更新源与客户端「查看发布版本」的仓库坐标；Actions 默认采用当前仓库 |
| `VETTA_R2_BUCKET` · `VETTA_R2_PREFIX` | R2 上传目标，仅 `publish:updates:r2` 使用 |

自动更新源由构建配置决定；切换 provider 无需修改客户端代码。macOS ad-hoc 自用包不内置自动更新配置，设置中的「查看发布版本」只打开构建仓库的 GitHub Releases。
已安装且仍指向上游的 Windows 客户端不会自动切到 fork，需手动安装一次 fork 的正式包。平台细节见 [macOS](./macos-auto-update.md) 与 [Windows](./windows-auto-update.md)。

### 可观测性

| 变量 | 说明 |
| --- | --- |
| `VETTA_MAIN_SOURCEMAP` | 仅本地调试 Main 堆栈时单独生成 Source Map |
| `VETTA_TRACING` | 设为 `langfuse` 开启 Agent / LLM / 工具调用全链路 trace |
| `VETTA_TRACING_TRACE_NAME` · `LANGFUSE_PUBLIC_KEY` · `LANGFUSE_BASE_URL` | Langfuse 配置 |
| `LANGFUSE_TRACING_ENVIRONMENT` · `LANGFUSE_RELEASE` · `OTEL_SERVICE_NAME` | 可选元数据 |

---

## 机密变量

**以下变量不要写入任何 `.env` 文件**，只通过 shell 环境或 CI Secret 注入：

- **Cloudflare R2 上传凭据**：`VETTA_R2_ACCOUNT_ID`、`VETTA_R2_ACCESS_KEY_ID`、`VETTA_R2_SECRET_ACCESS_KEY`
- **macOS 签名与公证**：`CSC_LINK`、`CSC_KEY_PASSWORD`、`APPLE_ID`、`APPLE_TEAM_ID`、`APPLE_API_*`
  CI 变体：`MACOS_CERTIFICATE_P12_BASE64`、`MACOS_CERTIFICATE_PASSWORD`、`APPLE_API_KEY_P8_BASE64`、`APPLE_API_KEY_ID`、`APPLE_API_ISSUER`
  正式 Developer ID 签名与公证需配置相应凭据。流程见 [apple-code-signing.md](../deploy/apple-code-signing.md)。
  未配置凭据时，可显式设 `VETTA_MAC_SIGNING_MODE=adhoc` 生成仅供手动安装的 DMG；它不需要证书，不公证，且不能与正式签名要求或 Apple 签名凭据同用。
- **Langfuse**：`LANGFUSE_SECRET_KEY`

`VETTA_REQUIRE_MAC_SIGNATURE=1` 仅供 macOS CI 产物校验步骤使用，不是客户端配置。

---

## CI

`.github/workflows/desktop-release.yml` 在 `prepare` job 解析构建配置。通用发布配置的优先级：

1. **Actions → desktop-release → Run workflow 表单**（仅 `workflow_dispatch`；选 `default` 或留空表示不覆盖）
2. **Environment / 仓库 Variables**（job 声明了 `environment: desktop-production` 时，Environment 覆盖同名仓库变量）
3. 内置默认：`VETTA_RELEASE_TARGET=github`（发布到 GitHub Releases）

GitHub 能力源读取 `VETTA_OPEN_MARKETPLACE_REPOSITORY` Variable，手动运行时可由
`marketplace_repository` 表单覆盖；均未配置就不内置 GitHub 源。想随安装包提供官方仓库时，将 Variable
设为 `https://github.com/openvetta/vetta-official-marketplace`，不用修改代码。

**fork 未设置 Actions 仓库变量 `VETTA_CLIENT_BUILD_PROFILE` 时默认用 `desktop-only`**：Windows 可正式发布，macOS 仅为 ad-hoc 自用包，暂停 Linux 安装包与移动端应用构建。要恢复全平台，在仓库 Variables 中设为 `full`。
正式 GitHub 发布默认用当前仓库作更新源。发布目标等配置仍可放到 Settings → Environments → `desktop-production` → Environment variables（密钥走 Environment secrets）：

```
VETTA_RELEASE_TARGET = github
VETTA_UPDATE_PROVIDER = github
```

可选：`VETTA_UPDATE_URL_TEST` / `VETTA_R2_PREFIX_TEST`（以及 `_STABLE`）。手动 Run 时把 channel 选成 `test` 会优先用它们；没有的话，若现有 URL/前缀末段是 `stable`/`test`/`beta`/`prod`/`production`，则改写成 `test`。

表单可以覆盖租户、语音开关、发布目标和通道。**不要在表单里填 R2 key、证书或 DSN**——它们继续走 Secrets。

`main` 分支上匹配 Desktop 版本的 `v*` tag（非 `main` 分支的 tag 会自动跳过），以及解析后 channel 为 `stable` / `test` 的 `workflow_dispatch` 会进入正式或测试发布；默认并行构建 Windows 双架构与 macOS 双架构（ad-hoc 签名），任一架构完成即单独推送到 GitHub Release。首次验证时显式勾选 `artifacts_only`；这一模式只上传 Actions Artifacts，即使仓库配置了默认发布通道也不会发布。若只想把两个 ad-hoc DMG 单独发到非 Latest Pre-release，勾选 `publish_macos_adhoc`，不上传自动更新清单。选任一开关时，`channel` 留 `default`。

发布矩阵在独立质量 Job 通过后开始。Mac 自用构建从最终 DMG 内验证 App 签名与架构，正式 macOS 签名和公证门禁不变。表单必须在 GitHub 默认分支上才看得到。详情见[发版下载与失败恢复](./release-ci.md)。
