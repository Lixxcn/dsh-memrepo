# Changelog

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
- 新增配置 `userCharLimit`（1375）、`memoryCharLimit`（2200）；`/shared-memory status` 和「记忆文件」页签显示核心记忆用量。
- 迁移后删除被取代的旧 `profile.md`（不再保留副本），并清理旧版遗留的空 `archive/` 目录；自动提交白名单支持暂存这些删除。
- 新方案不再归档被取代或忘掉的详细记忆：技能与仓库 README 改为要求直接删除旧文件（Git 历史仍保留）。内置模板刷新逻辑记录所有历史版本哈希，旧版未修改的 `SKILL.md` / `README.md` 可自动升级到新版；同步拉取到新版技能后会重新注册运行时技能。
- 设置页「记忆文件」页签新增可点击的「核心记忆」卡片：列出 `USER.md` / `MEMORY.md` 的条目数、字符用量条与第一条预览，点开后在右侧查看完整正文；详细记忆状态计数改标为「详细记忆」。

- 侧边栏新增「共享记忆」入口（`sidebar.panellist`）和 `main` 全局面板；点侧边栏图标即可直接打开同一页面，查看记忆、编辑仓库设置、立即同步。
- 页面组件同时注册 `settings.section` 与 `main`；新增跟随主题色的 SVG 图标和主面板滚动/顶部安全区样式。
- 共享记忆页面改为「记忆文件」（第一）与「配置」（第二）两个页签；修复仓库设置表单被纵向 flex 拉伸导致的过大间距。
- 「配置」页签新增「怎么配置」三步引导、隐私/权限注意事项与每个字段的说明，引导用户完成 GitHub 私有仓库配置。

## 0.1.1 — 2026-12-17

- 设置页新增「仓库设置」表单：可直接编辑 `repository` / `branch` / `credentialRef`，保存经 DSH config-editor 写回配置并重载插件。
- 新增 `POST /__dsh-shared-memory/api/config`（同源准入校验）；状态接口补 `credentialRef` 字段供表单回填。
- 更新 README 与设置页文案：记忆内容只读，仓库设置可编辑。

## 0.1.0 — 2026-12-16

首个版本，按《DSH 共享记忆方案》v0.5 设计实现：

- DSH Host 插件 `shared-memory-sync`
  - `repository` / `branch` / `memoryDir` / `syncIntervalMs` / `syncAfterWriteDelayMs` / `autoCommit` / `credentialRef` 等配置
  - 首次 clone / 初始化 / 补骨架；非空非 Git 目录与 remote 不一致时报错且不覆盖
  - 定时同步 + 写入后延迟同步 + 进程内互斥
  - 白名单自动提交（`git add` 限定路径）；`fetch` → `rebase` → `push`，从不 force push
  - 冲突暂停自动同步、保留冲突现场；解决后 `/shared-memory sync` 或「立即同步」恢复
  - `INDEX.md` 自动生成：文件监听（约 1 秒）与每次同步前重建
  - 注册 `shared-memory` 技能（正文取仓库里的 SKILL.md，注入实际 memoryDir）
  - `/shared-memory status`、`/shared-memory sync` 命令
  - 只读 JSON 路由，供设置页读取状态、列表、正文和触发手动同步
- 浏览器端 `settings.section`「共享记忆」页面：状态卡片、搜索/类型/状态筛选、记忆列表、正文查看、立即同步（v0.2.0 起同时展示核心记忆）
- 记忆仓库骨架：`README.md`、`profile.md`、`skills/shared-memory/SKILL.md`、`memories/`、`projects/`、`archive/`
- 中英文插件元数据 (`locale/zh.json`, `locale/en.json`)、图标、README
- 36 个 node:test 单元/集成测试（含真实 git 双机同步与冲突场景、插件入口与设置页渲染冒烟）
