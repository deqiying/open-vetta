# ADR-0179：能力页拆分为首页与管理页，并支持技能的全局与项目级激活策略

## 状态

已采纳。增量补充 [ADR-0020](./0020-generic-agent-skill-scope.md)、[ADR-0049](./0049-abilities-unify-storage-and-presentation-not-installation.md) 与 [ADR-0153](./0153-mcp-install-scope.md)。

## 背景

1. 能力页（`/abilities`）原先以单个列表通过「公开 / 个人」分段切换同时承载市场发现与本地管理，导致已安装插件、技能、MCP 混排且操作语义不统一。
2. 遵循 ADR-0020 读取的 `~/.agents/skills` 通用技能对所有项目生效且在桌面端为只读；用户经常希望按项目粒度控制哪些通用技能或内置技能生效，包括「全局默认禁用，仅在特定项目开启」的场景。
3. 后端已支持非必需系统插件的整体启停（`system-plugin-prefs.json`）以及项目级 `.vetta/mcp.json`（ADR-0153），但桌面端能力页缺少对应的集中管理视图。

## 决策

1. **首页与管理页拆分为双静态路由**：
   - `/abilities` 聚焦能力发现、探索与添加，顶栏提供「能力管理」按钮跳转至 `/abilities/manage`。
   - `/abilities/manage` 拆分为「技能管理」「已安装插件」「MCP 管理」三个标签，共享页内详情抽屉（`?detail=`）与项目上下文（`?project=`）。旧深链 `/abilities?scope=mine` 自动重定向到 `/abilities/manage`。
2. **本机独立策略文件 `~/.vetta/skill-policies.json`**：
   - 使用稳定策略键 `<scope>:<name>`（`builtin` / `managed` / `agents-user` / `user` / `project` / `agents-project`）存储 `global` 与按归一化项目键索引的 `projects` 布尔覆写表。
   - 生效规则：`projects[projectKey][skillKey] ?? global[skillKey] ?? defaultEnabled`。由此同时支持「全局开、特定项目关」与「全局默认禁用、特定项目开启」，且避免同名跨来源互相锁定。
   - 不写入项目仓库的 `.vetta/settings.json`，从而不污染 Git 工作区，并统一覆盖本地项目、默认「对话」项目（per-session 子目录归一到项目根）与 SSH 远程项目。
   - `@vetta/coding-agent` 的 `computeSkillsFingerprint` 将 `skill-policies.json` 纳入指纹，运行中会话在下一 Turn 自动热生效。
3. **插件附带技能随插件整体控制**：
   - 遵循 ADR-0049，插件附带技能不在技能管理页拆散独立开关；所有非 `required` 的已安装插件（含系统插件）均可在「已安装插件」标签整体开启或关闭。
4. **MCP 管理支持全局与项目作用域切换**：
   - 在「MCP 管理」标签复用项目选择器，通过 `vetta:mcp:get-project` / `vetta:mcp:set-project` 管理项目级 `.vetta/mcp.json`，只读展示 `.mcp.json`，远程 SSH 项目明确提示只读边界（ADR-0153）。

## 备选方案

- **写入各项目 `<cwd>/.vetta/settings.json`**：会污染用户项目仓库的 Git 状态，远程 SSH 项目落点分裂，且全局视图下难以低成本汇总各项目覆写数，未采用。
- **按纯 `name` 而非 `<scope>:<name>` 存开关**：当全局 `~/.agents/skills/foo` 与项目 `<cwd>/.agents/skills/foo` 同名时无法单独关闭前者而保留后者，未采用。

## 后果

- 放宽了 ADR-0020 决策 5 中“`agents-*` 在桌面端列表无单项启停”的限制；但仍严格保持“Vetta 原生优先于通用”和“`.agents/skills` 目录只读保护”的不变量。
- `window.vetta.skills.list(cwd)` 继续只返回当前项目生效技能（斜杠菜单与会话提示词自动同步）；新增 `listManageable(cwd)` 专门供管理页展示含禁用项在内的完整状态。
