---
status: accepted
---

# 桌面包里的 `vetta` 命令改由 Go 启动器在 Electron 自带的 Node 上运行

## 背景

Desktop 把 Agent 使用的 `vetta` 命令（`@vetta/cli-host`）放在 `Resources/cli-app/bin/<platform>-<arch>/vetta[.exe]`，并在 `~/.vetta/agent/bin/` 写入指向它的 shim（Windows 上是一份拷贝）。该文件以前是 `bun build --compile` 产出的独立可执行文件，自带完整的 Bun 运行时，单个约 100 MiB，而安装包里已经有 Electron 及其内置的 Node.js。

四种沙箱（macOS seatbelt、Linux bubblewrap、Windows 受限令牌宿主与策略）、`VETTA_CLI_APP_PATH` 环境变量和 `desktop-config.json` 的 `vettaCliAppPath` 都假定它是「一个可以直接执行、也可以整体拷贝的可执行文件」。

## 决策

1. **JS 部分改为 Node bundle。** `compile-standalone.mjs --runtime node` 用与独立 CLI 相同的入口生成 ESM bundle，输出到 `Resources/coding-agent/dist/vetta-cli.mjs`，Photon wasm 放在同一目录。bundle 放在 coding-agent 的打包目录下，版本、主题等资源沿用该包的 `package.json` 与 `dist/` 布局。独立分发的 CLI（`--runtime bun`，默认值）保持不变。
2. **原路径上放一个 Go 启动器。** `apps/desktop/native/cli-launcher` 编译为约 2 MiB 的 `vetta[.exe]`，用 `ELECTRON_RUN_AS_NODE=1` 运行安装包内的 Electron 来执行 bundle；如果调用方没有设置 `VETTA_PACKAGE_DIR`，启动器会把它补成 `Resources/coding-agent`。macOS / Linux 上启动器直接 `exec` 成 Electron 进程（PID、TTY、信号不变）；Windows 上启动器继承控制台句柄、等待子进程，再原样返回退出码。
3. **启动器自己定位安装目录。** 先看自身是否处于打包布局中；如果被拷贝到别处（Windows 的 `~/.vetta/agent/bin/vetta.exe`、沙箱临时目录），依次读取 `VETTA_CLI_APP_PATH` 与 `desktop-config.json` 中 Desktop 记录的原始路径。Electron 位置按平台布局推导（Windows 版本目录同样适用），找不到时回退到 `VETTA_DESKTOP_EXE` 或配置里的 `vettaAppPath`。
4. **合同不变。** `VETTA_CLI_APP_PATH`、shim 位置与形式、沙箱的拷贝和挂载逻辑都不变。
5. **由机械检查守护。** electron-builder `afterPack` 要求每个发布包都包含本平台的启动器和 bundle，并拒绝超过 16 MiB 的启动器，防止有人重新嵌入一份 JS 运行时。启动器的 Go 测试会以真实进程验证参数、环境、stdin/stdout/stderr 和退出码，并纳入发布流水线。

## 备选方案

| 方案 | 结论 | 原因 |
| --- | --- | --- |
| 保持 Bun 单文件 | 否决 | 每个包多带一份约 100 MiB 的运行时，只为执行几 MiB 的 JS |
| shell / `.cmd` 脚本 shim | 否决 | Windows 已经刻意移除 `vetta.cmd`；沙箱会把 CLI 当作 `vetta.exe` 拷贝，改成脚本要同时改动四种沙箱 |
| 用 Electron GUI 模式加 `--cli` 参数 | 否决 | Windows 上 GUI Electron 会过早关闭 stdio（IM sidecar 已因此改用 `ELECTRON_RUN_AS_NODE`），而且每次调用都会走完整的应用启动 |
| 在启动器里内嵌路径 | 否决 | Windows 采用版本目录布局，安装位置不固定；运行时推导加上 Desktop 记录的路径更稳妥 |

## 后果

- 每个桌面安装包减少约 100 MiB（解压后）。启动器体积约 2 MiB，构建依赖原本已用于 IM gateway 与 ssh-helper 的 Go 工具链。
- CLI 改在 Electron 自带的 Node（当前为 Electron 34 / Node 20）上运行。冷启动时间与原来的 Bun 二进制相当（本机实测约 0.5 秒）。`@mariozechner/clipboard` 这类原生可选依赖不会进入 bundle，代码中原有的降级路径照常生效。
- 用户机器上没有 Electron 进程也能运行 CLI，前提是安装目录完整；从 AppImage 运行时，`vettaCliAppPath` 指向的挂载路径在应用退出后失效，这一限制与原来相同。
- 开发态 `ensureDevVettaCliShim` 仍然编译 Bun 可执行文件，不受影响。
