# ADR-0167：Desktop 设置界面改为模态弹窗，插件配置入口迁至侧边栏「更多」分组

## 状态

已接受

## 背景

1. **设置页占据主会话页面。** Desktop 原先通过一级路由 `/settings/$tab` 在 `<Outlet />` 中整页渲染设置，打开设置会卸载当前 `ChatPage`（返回后重建消息列表与滚动位置），导致用户在查看报错、调试模型或调整偏好时与对话上下文割裂。
2. **「设置 → 更多选项」将整页插件硬塞进设置壳。** 按 ADR-0105，`sidebar: false` 的插件配置视图曾统一挂在「设置 → 更多选项」标签页中，并通过 `?view=<pluginId>/<viewId>` 在设置壳右侧内嵌渲染整页 `PluginWorkspaceViewSurface`。这不仅需要从侧边栏「更多 → 更多选项 → 设置 → 插件」多跳两层，还使设置弹窗化时不得不承载整页插件的 `fillContent` 与沉浸式顶栏。

## 决策

1. **设置改为由 `settingsModalAtom` 驱动的响应式模态弹窗（`SettingsModal`）。**
   - 挂载于 `RootLayoutView`（通过 `createPortal(..., document.body)`，层叠 `z-[45]`），内容区按需懒加载并在关闭后卸载；常规窗口使用居中模态框（`min(1040px, calc(100vw - 48px)) × min(760px, calc(100vh - 48px))`），窄窗口（`< 760px`）自动退化为近全屏并折叠左侧分类栏。
   - 保留 `/settings/$tab` 路由作为无渲染 `beforeLoad` 兼容桥：命中外部深链或 `plugin-official-navigation.ts` 改写的 hash 路径时，转为打开 `SettingsModal` 并重定向回最近一次非 `/settings` 页面，保持底页不卸载，对旧链接与插件导航协议 100% 向后兼容；`/settings/extensions?view=<plugin>/<view>` 自动重定向到 `/workspace/$pluginId/$viewId`。
   - 分层 z-index 与 `Escape` 让渡：`SettingsModal`（`z-[45]`）低于内部二级 Radix `Dialog / Drawer / Select / Popover`（`z-50`）与全局 `ConfirmDialog`（`z-[100]`）/`Toaster`（`z-[200]`），不使用 `modal={true}` 锁死 `document.body`；当检测到更高浮层或快捷键录制态时，`SettingsModal` 放行 `Escape` 与遮罩点击。
   - `useSettingsAiAssist` 改为直接通过 `window.vetta.session.create` + `prompt` 在后台建会话发送，并乐观写入 `sessionsMapAtom`，不再改写前台 `activeSessionAtom`，防止弹窗背后的活跃对话被顶替。
2. **「更多选项」移出设置，插件配置视图（`sidebar: false`）统一收口至主界面侧边栏「更多」弹层底部分组。**
   - 删除设置中的 `extensions` 标签、`embeddedView` 内嵌分支及 `SettingsSidebarView` 专为其保留的二级子菜单树；移除 `sidebar-nav-layout.ts` 中的 `EXTENSIONS_NAV_KEY` 锁尾逻辑。
   - 侧边栏「更多」弹层（`SidebarNavigation` / `SidebarNavMorePanel`）在可拖拽收纳区之后增加只读的「插件配置」独立分组（不可拖拽、不可置顶），展示所有 `sidebar: false` 视图；`initialize-hosted-routes.ts` 统一将全部插件工作区视图导向 `/workspace/$pluginId/$viewId`。
   - `PluginWorkspaceViewContribution.sidebar` 字段签名与运行时语义完全向后兼容，仅调整宿主呈现位置并同步更新 SDK 注释与文档。

## 备选方案

- **将设置作为 URL search param 挂在根路由**：需穿透所有静态路由的 `validateSearch` 并污染浏览历史栈，维护成本高于 Jotai 状态 + `/settings/$tab` 兼容桥。
- **保留「更多选项」作为独立中转整页（`/extensions`）**：仍多一次中转点击；目前低频插件配置页数量有限，直接收纳在可滚动的侧边栏「更多」底部分组可一步直达。

## 后果

- 打开/关闭设置不再卸载主会话页面，响应更快且上下文连续；`SettingsSidebarView` 与 `SettingsPage` 回归纯宿主流设置职责。
- 所有插件工作区视图统一走单一整页路由 `/workspace/$pluginId/$viewId`，`sidebar: false` 视图从主界面侧边栏「更多 → 插件配置」一步直达。
- 未来若新增位于设置弹窗之上且未采用 Radix `data-slot="dialog-content" / "drawer-content"` 的自定义全局浮层，需确保其 `z-index > 45` 并在需要时配合 `ShortcutScopeStack` 拦截 `Escape`。
