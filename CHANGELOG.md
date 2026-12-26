# Changelog

## 0.6.2 — 2026-12-26

- 兼容 DSH `0.4.0-alpha.2`：`engines.dsh` 放宽为 `^0.3.0-rc.3 || ^0.4.0-alpha.2`，同时保留对 0.3 系列的兼容。插件使用的技能、命令、工具、系统提示词、Web 路由和界面槽位接口在 0.4 中保持可用。

## 0.6.1 — 2026-12-20

- 修复配置改为 SSH 仓库地址后仍使用旧 HTTPS remote 的问题：当本地 remote 与配置指向同一仓库但协议/写法不同（如旧 `https://github.com/...`、新 `git@github.com:...`）时，启动/保存配置会把 remote 更新为配置中的地址，再执行同步。
- 认证错误提示和记忆来源提示里的旧中文入口名「共享记忆」统一为「记忆仓」。

## 0.6.0 — 2026-12-20

- 彻底统一为 **memrepo / 记忆仓**，不再保留 `shared-memory` 双套命名：
  - 技能名 `shared-memory` → `memrepo`（技能路径 `skills/memrepo/SKILL.md`，旧仓库会自动迁移并清理旧 `skills/shared-memory/` 目录）
  - 命令 `/shared-memory` → `/memrepo`
  - 默认记忆目录 `~/shared-memory` → `~/memrepo`；记忆仓库 GitHub 地址改为 `Lixxcn/memrepo`
  - 本地 HTTP 路由前缀 `/__dsh-memrepo/api/...`、前端命名空间与槽位 id、内部段落名/日志前缀、凭据占位符示例（`MEMREPO_GITHUB_TOKEN`）、测试与文档全部同步更新
- 升级提示：其他已部署环境（如东京服务器）需同时把记忆目录移动到 `~/memrepo`、remote 改为 `https://github.com/Lixxcn/memrepo.git`、profile 配置里的 `repository` 改为 `Lixxcn/memrepo`、`memoryDir` 改为 `~/memrepo`；旧 GitHub 地址会自动跳转，但建议更新。插件配置 id 继续为 `memrepo`。
- 旧版共享记忆仓库中 `skills/shared-memory/SKILL.md` 会在启动/同步时自动迁移到 `skills/memrepo/SKILL.md`，旧模板哈希保留用于自动升级。

## 0.5.0 — 2026-12-20

- 插件配置 id 从 `memrepo` 改为 `memrepo`（插件插入项与配置编辑器回退匹配同步更新）；旧插件安装时如已部署 profile 仍写着 `- id: memrepo`，升级后需把该行改成 `- id: memrepo`（其余 config 字段不变），否则 profile 里的仓库/记忆来源覆盖不会生效。
- 当前 Mac 的 desktop profile 已同步迁移；东京环境升级时也要把 `~/.dsh/profiles/<profile>/cordis.patch.yml` 里对应插件的 `- id: memrepo` 改成 `- id: memrepo`。
- 技能名 `memrepo`、`/memrepo` 命令和源码内部 UI 槽位名保持不变。

## 0.4.1 — 2026-12-20

- 插件展示名改为「记忆仓」（英文界面 Memory repo）：侧边栏入口、设置页、插件元数据、命令输出、文档与共享仓库 README/索引标题统一更新。
- 插件包名保持 `dsh-memrepo`；插件配置 id（`memrepo`）、技能名（`memrepo`）和 `/memrepo` 命令保持不变，避免已部署 profile 的配置失效。

## 0.4.0 — 2026-12-20

- 插件更名为 **dsh-memrepo**（记忆仓库）：npm 包名、GitHub 仓库、客户端模块 id、插件入口名、默认 stateDir（`~/.dsh/dsh-memrepo`）、README 与安装示例统一更新。
- 旧包名 `dsh-memrepo-sync` 后续会标记 deprecated 并指向 `dsh-memrepo`；插件配置 id（`memrepo`）与技能名（`memrepo`）保持不变，已有配置和记忆仓库无需迁移。
- 共享记忆仓库的 README 模板同步新插件名；旧模板哈希保留以便自动刷新。

## 0.3.4 — 2026-12-19

- 重做插件图标：蓝绿双记忆卡片 + 星芒，小尺寸下更清晰；新增 `assets/icon-180.png` 供插件市场卡片使用，并随 npm 包发布。
- 修复设置页「共享记忆」显示默认齿轮图标的问题：注册 `settings.section.icon` 槽位，改用插件自己的图标（跟随主题色）。
- 测试补上 `settings.section.icon` 注册与图标的校验。

## 0.3.3 — 2026-12-18

- 技能改为更主动地写入记忆：description 与 `memory` 工具说明明确「不必等用户说记住」；SKILL.md 新增「何时写入（主动记忆）」清单，区分核心记忆、详细记忆和候选记忆的触发条件，并补充「不要写」「去重与维护」规则。推断的个人特征只进详细 `candidate`，不写核心。
- 绑定内置模板旧哈希，未修改过的旧仓库会自动刷新到新版 SKILL.md。

## 0.3.2 — 2026-12-18

- 页面改为三个页签：「核心记忆」「详细记忆」「配置」；同步状态卡片固定在顶部，核心记忆与详细记忆分区展示。
- 「详细记忆」新增环境筛选：全部环境、全局（global）、各个 `env:<id>`；选项从现有记忆的 scope 自动汇总，当前环境带「（当前）」标记，并可与搜索、类型、状态筛选叠加。
- 核心记忆详情只在核心页签显示，详细记忆详情只在详细页签显示；拆分后的文案同步补齐中英文。

## 0.3.1 — 2026-12-18

- 去掉详细记忆 frontmatter 的 `source` 字段：`scope` 已足以表达跨环境适用范围，不再要求记录来源/渠道；技能、README、索引、页面详情与模板同步更新。旧记忆里残留的 `source` 会被忽略（不再读取或展示）。
- 读取规则改为按语义描述：只看 `scope`，不按写入的智能体/渠道过滤；其他智能体写的 global 或当前环境记忆仍可读。
- 迁移现有共享记忆与模板：删除所有现有详细记忆的 `source:` 行，模板自动升级；新增模板历史哈希以兼容旧仓库自动刷新。

## 0.3.0 — 2026-12-18

### 环境作用域（记忆来源）与跨智能体读取

- 新增配置 `memorySource`（设置页「记忆来源（当前环境）」）：给当前机器/部署一个环境标识（如 `mac-mini`、`tencent-cloud-tokyo`），校验为字母/数字/点/下划线/连字符（1–64 字符）。
- 核心记忆分层：`USER.md`、`MEMORY.md` 为**全局**核心记忆；新增 `environments/<memorySource>/MEMORY.md` 为**当前环境专属**核心记忆，只注入配置了相同 `memorySource` 的环境。`memory` 工具新增 `target: "environment"`（add / patch / remove，同样受字符预算约束）；快照标题与 `memory` 工具说明会显式告知当前环境、可读取的 scope 以及写入规则。
- 详细记忆新增 frontmatter `scope`：`global`（缺省兼容）或 `env:<id>` / `[env:<A>, env:<B>]`；`INDEX.md` 每行显示 `范围: ...` 并说明读取规则。`source` 仅作为产生来源，**不限制跨智能体读取**：其他智能体写入的 global 或包含当前环境的记忆都可读取。
- 技能正文、系统提示词与仓库 README 同步更新：明确当前环境、只读 global + 当前环境 scope；环境特有事实（主机、路径、服务、本机工具）必须写入 `environment` target 或 `scope: [env:<当前环境>]` 的详细记忆，不能写进全局 `USER.md` / `MEMORY.md`；未配置记忆来源时只读取全局记忆。
- 同步白名单与文件监听纳入 `environments/`，环境记忆文件随 Git 同步到所有设备（仅当前环境会读取）。
- 当前 Mac 环境配置为 `mac-mini`；原东京服务器的 6 条环境相关详细记忆标注 `scope: env:tencent-cloud-tokyo`，4 条跨环境记忆标注 `global`；原全局 `MEMORY.md` 的 5 条服务器环境笔记迁移到 `environments/tencent-cloud-tokyo/MEMORY.md`，全局 `MEMORY.md` 清空。东京环境需在插件配置里把记忆来源设为 `tencent-cloud-tokyo`。

### 记忆编辑与删除（用户二次确认）

- 设置页「记忆文件」页签支持编辑与删除记忆：
  - 详细记忆：点开正文后可编辑完整 Markdown 并保存，或删除整个记忆文件；保存时校验文件未被其他设备/操作改动（`expectedRaw` 不匹配返回 409 阻止覆盖）。
  - 核心记忆：可按条目编辑或删除（`USER.md` / `MEMORY.md` / 当前环境的 `environments/<env>/MEMORY.md`），复用 `memory` 工具的预算检查与原子写入。
  - 所有编辑和删除都要经过二次确认弹窗（编辑先打开编辑框，点保存后再确认；删除点击后弹出确认框）。
- 新增同源 API：`POST /api/core`、`POST /api/entry/save`、`POST /api/entry/delete`；仍走 DSH Connection 准入校验；`POST /api/config` 支持保存 `memorySource`。
- 首页状态卡片/命令 `/memrepo status` 显示当前记忆来源；有记忆来源时核心记忆卡片增加「环境记忆」卡片。
- 补充环境作用域、索引 scope、编辑删除、环境文件同步测试（共 51 项）。

## 0.2.1 — 2026-12-18

- 认证失败时在状态/错误信息中追加可操作提示：HTTPS 凭据缺失时建议把 remote 改为 SSH、把 `repository` 直接写成 SSH 地址（如 `git@github.com:owner/repo.git`）、配置 DSH 凭据里的 PAT 凭据名，或使用 `gh auth login`；SSH `publickey` 失败时提示检查 SSH key 授权。
- 设置页仓库表单的提示与占位符补充 SSH 地址示例，并区分 SSH（走本机 key，不填凭据名）与 HTTPS（需要凭据）的配置方式。
- 首次同步前本地只有插件生成的空骨架提交（`README.md` / `USER.md` / `MEMORY.md` / `INDEX.md` / `SKILL.md` / `.gitkeep`，核心记忆无条目、没有详细记忆、模板未被改动），而远端已有历史时，直接对齐远端分支，避免因无关初始化提交产生 rebase 冲突；含任何真实核心/详细记忆或自定义模板时不会自动重置。
- 补充鉴权提示与远端历史对齐测试（共 47 项）。

## 0.2.0 — 2026-12-17

### Hermes 风格的有界核心记忆

- 新增 `USER.md`（用户画像，1,375 字符）与 `MEMORY.md`（智能体笔记，2,200 字符）两个核心记忆文件；每个新会话通过 `systemPrompt.section` 以冻结快照自动注入，块头显示用量，条目用 `§` 分隔。
- 注册 DSH `memory` 工具（target `user` / `memory`；add / patch / remove）。操作以 `operations` 批量原子提交，按最终结果检查字符预算；超限返回 `current_entries` 和需要腾出的字符数，要求先精简再添加，不静默丢弃。
- 保留原有的详细记忆（`memories/`、`projects/`、`INDEX.md`）：核心记忆放每个会话都值得知道的事实，长篇详情仍按需查阅；技能正文同步改为两层规则。
- 旧仓库的 `profile.md` 一次性迁移到 `USER.md`；未改动的旧内置 SKILL.md / README.md 自动刷新，自定义内容不会被覆盖。
- 新增配置 `userCharLimit`（1375）、`memoryCharLimit`（2200）；`/memrepo status` 和「记忆文件」页签显示核心记忆用量。
- 迁移后删除被取代的旧 `profile.md`（不再保留副本），并清理旧版遗留的空 `archive/` 目录；自动提交白名单支持暂存这些删除。
- 新方案不再归档被取代或忘掉的详细记忆：技能与仓库 README 改为要求直接删除旧文件（Git 历史仍保留）。内置模板刷新逻辑记录所有历史版本哈希，旧版未修改的 `SKILL.md` / `README.md` 可自动升级到新版；同步拉取到新版技能后会重新注册运行时技能。
- 设置页「记忆文件」页签新增可点击的「核心记忆」卡片：列出 `USER.md` / `MEMORY.md` 的条目数、字符用量条与第一条预览，点开后在右侧查看完整正文；详细记忆状态计数改标为「详细记忆」。

- 侧边栏新增「共享记忆」入口（`sidebar.panellist`）和 `main` 全局面板；点侧边栏图标即可直接打开同一页面，查看记忆、编辑仓库设置、立即同步。
- 页面组件同时注册 `settings.section` 与 `main`；新增跟随主题色的 SVG 图标和主面板滚动/顶部安全区样式。
- 共享记忆页面改为「记忆文件」（第一）与「配置」（第二）两个页签；修复仓库设置表单被纵向 flex 拉伸导致的过大间距。
- 「配置」页签新增「怎么配置」三步引导、隐私/权限注意事项与每个字段的说明，引导用户完成 GitHub 私有仓库配置。

## 0.1.1 — 2026-12-17

- 设置页新增「仓库设置」表单：可直接编辑 `repository` / `branch` / `credentialRef`，保存经 DSH config-editor 写回配置并重载插件。
- 新增 `POST /__dsh-memrepo/api/config`（同源准入校验）；状态接口补 `credentialRef` 字段供表单回填。
- 更新 README 与设置页文案：记忆内容只读，仓库设置可编辑。

## 0.1.0 — 2026-12-16

首个版本，按《DSH 共享记忆方案》v0.5 设计实现：

- DSH Host 插件 `memrepo-sync`
  - `repository` / `branch` / `memoryDir` / `syncIntervalMs` / `syncAfterWriteDelayMs` / `autoCommit` / `credentialRef` 等配置
  - 首次 clone / 初始化 / 补骨架；非空非 Git 目录与 remote 不一致时报错且不覆盖
  - 定时同步 + 写入后延迟同步 + 进程内互斥
  - 白名单自动提交（`git add` 限定路径）；`fetch` → `rebase` → `push`，从不 force push
  - 冲突暂停自动同步、保留冲突现场；解决后 `/memrepo sync` 或「立即同步」恢复
  - `INDEX.md` 自动生成：文件监听（约 1 秒）与每次同步前重建
  - 注册 `memrepo` 技能（正文取仓库里的 SKILL.md，注入实际 memoryDir）
  - `/memrepo status`、`/memrepo sync` 命令
  - 只读 JSON 路由，供设置页读取状态、列表、正文和触发手动同步
- 浏览器端 `settings.section`「共享记忆」页面：状态卡片、搜索/类型/状态筛选、记忆列表、正文查看、立即同步（v0.2.0 起同时展示核心记忆）
- 记忆仓库骨架：`README.md`、`profile.md`、`skills/memrepo/SKILL.md`、`memories/`、`projects/`、`archive/`
- 中英文插件元数据 (`locale/zh.json`, `locale/en.json`)、图标、README
- 36 个 node:test 单元/集成测试（含真实 git 双机同步与冲突场景、插件入口与设置页渲染冒烟）
