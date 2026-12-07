---
status: accepted
---

# ADR-0168：内置浏览器迁入主进程宿主托管（WebContentsView）并提供伴随式 CDP 调试工具

日期：2026-12-07

## 背景

OpenVetta 早期内置浏览器基于 Renderer 内的 Electron `<webview>` 标签实现，并由 `BrowserPanelView` 按 `workspaceId` 绑定 React `key`。该架构存在四个结构性问题：

1. **页面归 UI 组件管**：收起右侧 `ActivityPanel`、切换工作空间或渲染进程刷新/HMR 时，`<webview>` 被卸载重建，表单输入、滚动位置、前端状态与导航历史全部丢失。
2. **单工作空间仅限单页且易串台**：每个工作空间仅保留单个 URL，`window.open` 会覆盖当前页面；异步导航和事件缺少主进程代际隔离，快速切换时易发生状态错落。
3. **安全面偏大**：主窗口必须开启 `webviewTag: true`，`BrowserCaptureService` 依赖渲染进程传入裸 `webContentsId`。
4. **无法与 Agent 实时协作**：内置浏览器对主进程与 Agent 不可见，用户正在预览的本地开发页无法在后台被 Agent 直接快照、读取 Console 或交互。

## 决策

1. **主进程唯一事实源（`BuiltinBrowserHost` + `BuiltinBrowserPane` + `BrowserBackingHost`）**：
   - Electron Main 按 `(workspaceId, tabId)` 拥有所有内置浏览器标签页的 `WebContentsView`（包装在原生裁剪 `View` 容器中），彻底关闭主窗口 `webviewTag`。
   - Renderer 只渲染工具栏、内嵌多标签栏（方案 A：`ActivityPanel` 顶栏仍保持单个「浏览器」Tab）和一个 DOM 占位洞（`viewportRef`），通过 `ResizeObserver` 上报几何位置；主进程结合 `uiZoomFactor` 将 CSS 像素换算为窗口 DIP 坐标并夹紧在窗口内容区内。
   - 切换标签、切换工作空间、收起面板时，仅将当前原生视图 `park()` 到懒创建的不可见沙盒窗口 `BrowserBackingHost` 中，不销毁也不重载网页；渲染进程整页刷新/HMR 仅调用 `detachPresentation()`，页面全部保留供 Renderer 通过 `listTabs` 无缝水合。

2. **三层异步防串台与有界 LRU 后台休眠**：
   - Pane 级 `navigationEpoch` / `stateEventsEpoch` / `stateUrl` 拦截旧文档迟到事件并过滤 `ERR_ABORTED (-3)`；
   - Host 级 `navigationVersion` 与 `operationTail` 串行队列钉死 `WebContents` 实例；
   - Renderer 级 `requestSeq` 与 `(workspaceId, tabId)` 上下文校验丢弃过期 IPC 回包。
   - 后台活页受有界 LRU 上限治理（默认保留 8 个后台活页），自动豁免播放音频、导航加载中或有活跃操作的页面；被淘汰页通过 `discard()` 释放 `WebContentsView` 并保留 URL、标题与静音偏好，再次激活时懒恢复。

3. **冻结帧过渡解决原生视图穿透（`BrowserCapture` 与浮层遮挡）**：
   - `BrowserCapture`（ADR-0161）保持 `version: 1` 持久化合同不变，IPC 参数由裸 `guestId` 升级为语义化 `{ workspaceId, tabId }`。
   - 进入截图选区、打开弹窗/下拉菜单/抽屉、面板拖拽或被更高层级浮动 Tab 遮挡时，先抓取当前视口冻结帧渲染于占位洞底层，再 `park()` 原生 `WebContentsView`，使 `BrowserSelectionView` 与各类浮层正常显示且无白屏闪烁；选区期间滚轮事件转发至后台页并刷新冻结帧。

4. **伴随式 Agent CDP 工具（`builtin_browser`）与 ADR-0090 清晰分工**：
   - 新增 `builtin_browser` Extension Tool，仅在 `project` / `conversation` 场景激活，通过受信任的 `sessionId` + `cwd` 显式绑定该会话的内置浏览器标签页，绝不回落到其他会话的可见页。
   - 后台执行基于 `BrowserBackingHost` + `Emulation.setFocusEmulationEnabled(true)`，默认不弹开已收起的面板、不抢焦点；CDP 实施默认拒绝白名单（禁止 Cookie/Storage/Target/Network 拦截类方法）与 30 秒超时自动 `debugger.detach()` 恢复。
   - 与 ADR-0090 的独立 `agent-browser` CLI 互补而非替代：`agent-browser` 面向独立自动化与多账号任务，`builtin_browser` 面向人机协同调试右侧预览页。

## 备选方案

| 方案 | 未采纳原因 |
| --- | --- |
| 继续使用 `<webview>` + 全局隐藏 DOM 池 | `<webview>` 在 Electron 中已属遗留机制，存在焦点异常、`webviewTag: true` 安全面以及 Renderer 重载即销毁等结构性缺陷 |
| 每个网页作为 `ActivityPanel` 顶栏独立 Tab | OpenVetta 顶栏已承载文件/端口/计划/Todo/Debug/插件等多个功能 Tab，继续平铺网页会加剧顶栏溢出 |
| 为选区截图新建第二层透明 `WebContentsView` | 需维护独立前端 bundle 与主题同步，复杂度远高于冻结帧复用现有 `BrowserSelectionView` |
| 后台页无上限常驻 | OpenVetta 多工作空间切换频繁，无上限保活会导致长期运行内存持续膨胀 |

## 后果

- 切换标签、收起面板、切换工作空间及开发态 HMR 均保留页面表单、滚动位置与浏览历史。
- `window-manager.ts` 关闭 `webviewTag: true`，`BrowserCaptureService` 不再信任渲染进程传入的裸 `webContentsId`。
- 后台活页受 LRU 上限控制，超限休眠的页面在重新激活时会按记忆 URL 重新加载（不承诺跨休眠或跨进程重启恢复未保存表单）。
- Agent 可在后台协作调试当前工作空间的内置浏览器预览页，同时保持与 ADR-0088 / ADR-0090 的职责与安全边界清晰分离。
