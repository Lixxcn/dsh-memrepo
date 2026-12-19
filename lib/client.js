/**
 * Browser half of dsh-shared-memory-sync.
 *
 * Registers one read-only Settings section ("共享记忆" / "Shared memory") that
 * lists memories from the local repository, lets the user filter them, read a
 * note's Markdown body, see sync status, and trigger a manual sync.
 *
 * Loaded by DSH's client module system as a lazy factory: the module id must
 * equal the package name. No side effects run at factory time; everything is
 * registered inside apply() as effects of the client context.
 */
window.__ModuleLoader__.load({
  id: 'dsh-shared-memory-sync',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useState } = React

    const NS = 'shared-memory'
    const PANEL_ID = 'shared-memory'
    const API = '/__dsh-shared-memory/api'

    const ZH = {
      nav: '共享记忆',
      title: '共享记忆',
      subtitle: '智能体自动记下关于你的长期信息；你可以查看、编辑或删除（编辑和删除需二次确认）。',
      tabCore: '核心记忆',
      tabDetailed: '详细记忆',
      tabConfig: '配置',
      syncNow: '立即同步',
      syncing: '同步中…',
      lastSync: '最后同步',
      never: '从未',
      countLabel: '详细记忆',
      repository: '仓库',
      branch: '分支',
      localDir: '本地目录',
      divergence: '领先 / 落后',
      unset: '未配置',
      notConfigured: '未配置共享记忆仓库',
      notConfiguredHint:
        '当前记忆只保存在本地。到「配置」页签填写 GitHub 仓库地址（owner/repo 或完整 URL）并保存，插件会自动 clone 并开始同步。',
      loadFailed: '加载失败',
      state_idle: '待同步',
      state_ok: '已同步',
      state_syncing: '同步中…',
      state_error: '同步失败',
      state_conflict: '存在冲突，自动同步已暂停',
      state_unconfigured: '未配置仓库（仅本地）',
      searchPlaceholder: '搜索标题、摘要、标签…',
      typeFilter: '按类型筛选',
      allTypes: '全部类型',
      statusFilter: '按状态筛选',
      envFilter: '按环境筛选',
      allEnvs: '全部环境',
      envCurrentTag: '（当前）',
      allStatuses: '全部状态',
      status_confirmed: '已确认',
      status_candidate: '待确认',
      status_superseded: '已取代',
      type_preference: '偏好',
      type_fact: '事实',
      type_decision: '决定',
      type_lesson: '经验',
      type_project: '项目',
      emptyTitle: '还没有记忆',
      emptyHint: '在对话里对智能体说「记住……」，或出现值得长期保存的偏好/事实时，它会自动写入并同步到这里。',
      noMatch: '没有匹配的记忆',
      selectHint: '选择一条详细记忆查看正文',
      selectCoreHint: '选择一条核心记忆查看正文、编辑或删除',
      loading: '加载中…',
      close: '关闭',
      detailType: '类型',
      detailStatus: '状态',
      detailUpdated: '更新',
      detailCreated: '创建',
      detailConfidence: '可信度',
      detailTags: '标签',
      conflictHint: '请先解决这些文件的冲突（编辑文件、去掉冲突标记），再点「立即同步」继续：',
      syncSuccess: '同步完成。',
      syncFailed: '同步未完成，请查看下面的状态详情。',
      coreMemoryLabel: '核心记忆（每个新会话自动加载）',
      coreUserLabel: 'USER.md · 用户画像',
      coreNotesLabel: 'MEMORY.md · 智能体笔记',
      coreMemoryHint: '这两个小文件有字符上限，会随每次新会话进入系统提示词；智能体用 memory 工具维护它们。点击可查看完整内容。',
      coreEmpty: '暂无条目',
      coreEntriesUnit: '条',
      coreOpenHint: '点击查看完整内容',
      readonlyHint: '记忆由智能体生成与维护 · 你也可以编辑或删除记忆（都需要二次确认）',
      memorySourceLabel: '记忆来源（当前环境）',
      memorySourcePlaceholder: '例如 mac-mini 或 tencent-cloud-tokyo',
      memorySourceHelp: '给当前机器/部署起一个环境标识。插件会把它注入技能与系统提示词，告诉智能体现在位于哪个环境、只读取全局记忆和 scope 包含 env:<此环境> 的记忆；环境专属笔记存到 environments/<环境>/MEMORY.md。留空则只读取全局记忆，不注入环境专属记忆。只能使用字母、数字、点、下划线和连字符。',
      coreEnvLabel: '环境记忆（当前环境专属）',
      coreEnvNotConfigured: '未配置记忆来源（环境）：目前只读取全局记忆。到「配置」页签填写记忆来源后，环境专属记忆才会生效。',
      detailScope: '范围',
      scopeGlobal: '全局',
      edit: '编辑',
      delete: '删除',
      save: '保存',
      cancel: '取消',
      editCoreTitle: '编辑核心记忆条目',
      editMemoryTitle: '编辑详细记忆',
      editCoreHint: '修改这一条核心记忆条目（支持换行；不能包含单独一行的 §）。保存后下一个新会话生效。',
      editMemoryHint: '编辑完整 Markdown（含 frontmatter 的 title / summary / scope / tags 等）。保存后会重建索引并在后台同步。',
      confirmTitle: '请再次确认',
      confirmSaveTitle: '确认保存修改？',
      confirmSaveMessage: '保存后会写入记忆仓库，并在后台自动同步到 GitHub。',
      confirmDeleteTitle: '确认删除这条记忆？',
      confirmDeleteMessage: '删除后该文件会从当前记忆仓库移除（Git 历史仍保留）。',
      deleteCoreEntryConfirm: '将删除这条核心记忆条目：',
      deleteMemoryConfirm: '将删除这个详细记忆文件：',
      confirmSave: '确认保存',
      confirmDelete: '确认删除',
      savedNotice: '已保存，后台会自动同步。',
      deletedNotice: '已删除，后台会自动同步。',
      operationFailed: '操作失败',
      noEntries: '（暂无条目）',
      settingsTitle: '仓库设置',
      settingsHint: '这里配置用于跨设备同步的 GitHub 私有仓库。留空时，记忆只保存在本机。',
      configGuideTitle: '怎么配置',
      configGuideStep1: '先在 GitHub 新建一个私有仓库（New repository → 选 Private）。空仓库也可以。',
      configGuideStep2: '在下面填写仓库地址和本机记忆来源（环境标识，例如 mac-mini）；分支一般保持 main。',
      configGuideStep3: '点「保存仓库设置」。插件会自动连接并 clone 仓库，之后在后台同步；在「记忆文件」页签可查看记忆。',
      configGuideFooter: '记忆由智能体自动生成和维护，不需要你手动编辑。',
      configRepositoryHelp: '填 owner/repo（例如 Lixxcn/shared-memory，默认走 HTTPS）；只配置了 SSH key 的机器请直接填 SSH 地址，例如 git@github.com:Lixxcn/shared-memory.git。也接受完整 HTTPS 地址。',
      configBranchHelp: '不知道就保持 main。',
      repositoryPlaceholder: 'owner/repo、https://… 或 git@github.com:owner/repo.git',
      branchPlaceholder: 'main',
      credentialLabel: '凭据名（可选）',
      credentialPlaceholder: 'SHARED_MEMORY_GITHUB_TOKEN',
      credentialHint: '通常留空，使用系统 git 凭据（gh auth / credential helper）。SSH 地址不需要填这里，走本机 SSH key。HTTPS 地址若无法访问仓库：把只有该仓库 Contents 读写权限的 GitHub token 存入 DSH Credentials，再在这里填凭据的名称（不是 token 本身）。',
      saveConfig: '保存仓库设置',
      savingConfig: '保存中…',
      configSaved: '已保存，正在重新连接仓库…',
      configSaveFailed: '保存设置失败',
    }

    const EN = {
      nav: 'Shared memory',
      title: 'Shared memory',
      subtitle: 'Long-term facts your agents remember about you. View, edit, or delete them (editing and deletion require a second confirmation).',
      tabCore: 'Core memory',
      tabDetailed: 'Detailed memory',
      tabConfig: 'Configuration',
      syncNow: 'Sync now',
      syncing: 'Syncing…',
      lastSync: 'Last sync',
      never: 'Never',
      countLabel: 'Detailed memories',
      repository: 'Repository',
      branch: 'Branch',
      localDir: 'Local directory',
      divergence: 'Ahead / behind',
      unset: 'Not set',
      notConfigured: 'No repository configured',
      notConfiguredHint:
        'Memory currently stays on this machine only. Fill in the repository in the Configuration tab (owner/repo or a full URL) and save — the plugin clones it and starts syncing.',
      loadFailed: 'Failed to load',
      state_idle: 'Idle',
      state_ok: 'Synced',
      state_syncing: 'Syncing…',
      state_error: 'Sync failed',
      state_conflict: 'Conflict — auto sync paused',
      state_unconfigured: 'Local only',
      searchPlaceholder: 'Search title, summary, tags…',
      typeFilter: 'Filter by type',
      allTypes: 'All types',
      statusFilter: 'Filter by status',
      envFilter: 'Filter by environment',
      allEnvs: 'All environments',
      envCurrentTag: ' (current)',
      allStatuses: 'All statuses',
      status_confirmed: 'Confirmed',
      status_candidate: 'Candidate',
      status_superseded: 'Superseded',
      type_preference: 'Preference',
      type_fact: 'Fact',
      type_decision: 'Decision',
      type_lesson: 'Lesson',
      type_project: 'Project',
      emptyTitle: 'No memories yet',
      emptyHint: 'Tell your agent “remember …”, or when a durable preference or fact comes up it writes it here automatically and syncs.',
      noMatch: 'No matching memory',
      selectHint: 'Select a detailed memory to read, edit or delete it',
      selectCoreHint: 'Select a core memory to read, edit or delete it',
      loading: 'Loading…',
      close: 'Close',
      detailType: 'Type',
      detailStatus: 'Status',
      detailUpdated: 'Updated',
      detailCreated: 'Created',
      detailConfidence: 'Confidence',
      detailTags: 'Tags',
      conflictHint: 'Resolve the conflicts in these files (remove the markers and merge the content), then click “Sync now” to continue:',
      syncSuccess: 'Sync complete.',
      syncFailed: 'Sync did not complete — see the status below.',
      coreMemoryLabel: 'Core memory (loaded in every new session)',
      coreUserLabel: 'USER.md · User profile',
      coreNotesLabel: 'MEMORY.md · Agent notes',
      coreMemoryHint: 'These two small, size-bounded files are injected into the system prompt at each new session. Agents maintain them with the memory tool. Click an entry to read its full content.',
      coreEmpty: 'No entries yet',
      coreEntriesUnit: 'entries',
      coreOpenHint: 'Click to read the full content',
      readonlyHint: 'Memories are written and maintained by agents · You can also edit or delete them (both require a second confirmation)',
      memorySourceLabel: 'Memory source (current environment)',
      memorySourcePlaceholder: 'e.g. mac-mini or tencent-cloud-tokyo',
      memorySourceHelp: 'A stable identifier for this machine/deployment. It is injected into the skill and system prompt so the agent knows which environment it is in and reads only global memories plus memories scoped to env:<this id>. Environment-specific notes live in environments/<id>/MEMORY.md. Leave empty to read only global memories and inject no environment-specific notes. Allowed: letters, digits, dot, underscore and hyphen.',
      coreEnvLabel: 'Environment memory (current environment only)',
      coreEnvNotConfigured: 'Memory source is not configured: only global memories are in scope. Set it in the Configuration tab to enable environment-specific memories.',
      detailScope: 'Scope',
      scopeGlobal: 'Global',
      edit: 'Edit',
      delete: 'Delete',
      save: 'Save',
      cancel: 'Cancel',
      editCoreTitle: 'Edit core memory entry',
      editMemoryTitle: 'Edit detailed memory',
      editCoreHint: 'Edit this one core memory entry (multiline allowed; it must not contain a line with only §). The change appears in the next new session.',
      editMemoryHint: 'Edit the full Markdown (including frontmatter fields such as title / summary / scope / tags). Saving rebuilds the index and syncs in the background.',
      confirmTitle: 'Please confirm again',
      confirmSaveTitle: 'Save these changes?',
      confirmSaveMessage: 'Saving writes to the memory repository and automatically syncs to GitHub in the background.',
      confirmDeleteTitle: 'Delete this memory?',
      confirmDeleteMessage: 'The file will be removed from the current memory repository (Git history still keeps it).',
      deleteCoreEntryConfirm: 'This core memory entry will be deleted:',
      deleteMemoryConfirm: 'This detailed memory file will be deleted:',
      confirmSave: 'Confirm save',
      confirmDelete: 'Confirm delete',
      savedNotice: 'Saved — syncing in the background.',
      deletedNotice: 'Deleted — syncing in the background.',
      operationFailed: 'Operation failed',
      noEntries: '(no entries yet)',
      settingsTitle: 'Repository settings',
      settingsHint: 'This configures the private GitHub repository used to sync memory across devices. Leave it empty to keep memory only on this machine.',
      configGuideTitle: 'How to set up',
      configGuideStep1: 'First create a private repository on GitHub (New repository → Private). An empty repository is fine.',
      configGuideStep2: 'Fill in the repository and this machine\'s memory source (environment id, e.g. mac-mini); usually keep the branch on main.',
      configGuideStep3: 'Click “Save repository settings”. The plugin connects and clones the repo, then syncs in the background. View memories on the Memory files tab.',
      configGuideFooter: 'Agents write and maintain memories automatically; you do not need to edit the files by hand.',
      configRepositoryHelp: 'Enter owner/repo (for example, Lixxcn/shared-memory — this uses HTTPS by default). On an SSH-only machine enter the SSH URL instead, e.g. git@github.com:Lixxcn/shared-memory.git. A full HTTPS URL also works.',
      configBranchHelp: 'Keep main unless you know you use another branch.',
      repositoryPlaceholder: 'owner/repo, https://… or git@github.com:owner/repo.git',
      branchPlaceholder: 'main',
      credentialLabel: 'Credential name (optional)',
      credentialPlaceholder: 'SHARED_MEMORY_GITHUB_TOKEN',
      credentialHint: 'Usually leave empty to use system git credentials (gh auth / credential helper). SSH URLs do not need this — they use your SSH key. If an HTTPS URL cannot access the repo, store a GitHub token with Contents read/write access to this repository in DSH Credentials and enter its credential name here — not the token itself.',
      saveConfig: 'Save repository settings',
      savingConfig: 'Saving…',
      configSaved: 'Saved — reconnecting to the repository…',
      configSaveFailed: 'Failed to save settings',
    }

    const TYPE_KEYS = ['preference', 'fact', 'decision', 'lesson', 'project']
    const STATUS_KEYS = ['confirmed', 'candidate']

    const CSS = `
.sm-root { display: flex; flex-direction: column; gap: 14px; width: 100%; max-width: 960px; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.5; }
.sm-panel-page { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; overflow: hidden; background: var(--dsw-alias-bg-base); }
.sm-panel-scroll { flex: 1; min-height: 0; overflow: auto; scrollbar-gutter: stable; }
.sm-panel-content { width: 100%; max-width: 960px; margin: 0 auto; box-sizing: border-box; padding: calc(28px + var(--dsh-frame-top-clearance, 0px)) clamp(24px, 4vw, 48px) 48px; }
@media (max-width: 767px) { .sm-panel-content { padding-inline: 20px; } }
.sm-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.sm-title { font-size: 18px; font-weight: 600; letter-spacing: .01em; }
.sm-subtitle { margin-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 12.5px; }
.sm-btn { font: inherit; color: var(--dsw-alias-label-primary); background: transparent; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; padding: 6px 12px; cursor: pointer; white-space: nowrap; }
.sm-btn:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
.sm-btn:disabled { opacity: .55; cursor: default; }
.sm-btn-primary { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
.sm-card { background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
.sm-status-top { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; }
.sm-state { font-weight: 600; }
.sm-tone-ok { color: var(--dsw-alias-state-success-primary); }
.sm-tone-warn { color: var(--dsw-alias-state-warn-primary); }
.sm-tone-error { color: var(--dsw-alias-state-error-primary); }
.sm-tone-idle { color: var(--dsw-alias-label-secondary); }
.sm-tone-brand { color: var(--dsw-alias-brand-primary); }
.sm-dim { color: var(--dsw-alias-label-secondary); font-size: 12.5px; }
.sm-meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 8px 16px; }
.sm-meta { min-width: 0; }
.sm-meta-k { color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.sm-meta-v { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; }
.sm-hint { color: var(--dsw-alias-label-secondary); font-size: 12.5px; }
.sm-warn { color: var(--dsw-alias-state-warn-primary); }
.sm-error { color: var(--dsw-alias-state-error-primary); font-size: 12.5px; white-space: pre-wrap; word-break: break-word; }
.sm-notice { border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 8px 12px; font-size: 12.5px; white-space: pre-wrap; word-break: break-word; }
.sm-notice-success { border-color: var(--dsw-alias-state-success-primary); color: var(--dsw-alias-state-success-primary); }
.sm-notice-error { border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }
.sm-notice-warn { border-color: var(--dsw-alias-state-warn-primary); color: var(--dsw-alias-state-warn-primary); }
.sm-toolbar { display: flex; flex-wrap: wrap; gap: 8px; }
.sm-input, .sm-select { font: inherit; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 6px 10px; outline: none; }
.sm-input { flex: 1 1 220px; min-width: 160px; }
.sm-input:focus, .sm-select:focus { border-color: var(--dsw-alias-brand-primary); }
.sm-layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: start; }
@media (max-width: 760px) { .sm-layout { grid-template-columns: minmax(0, 1fr); } }
.sm-pane { background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; min-height: 180px; max-height: 520px; overflow: auto; }
.sm-items { list-style: none; margin: 0; padding: 6px; display: flex; flex-direction: column; gap: 2px; }
.sm-item { display: flex; flex-direction: column; gap: 2px; width: 100%; text-align: left; font: inherit; color: inherit; background: transparent; border: 1px solid transparent; border-radius: 8px; padding: 8px 10px; cursor: pointer; }
.sm-item:hover { background: var(--dsw-alias-bg-layer-2); }
.sm-item.is-active { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
.sm-item-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.sm-item-title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-item-summary { color: var(--dsw-alias-label-secondary); font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-item-meta { color: var(--dsw-alias-label-secondary); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-tag { flex: none; font-size: 11px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px; padding: 1px 7px; color: var(--dsw-alias-label-secondary); }
.sm-tag-confirmed { color: var(--dsw-alias-state-success-primary); border-color: var(--dsw-alias-state-success-primary); }
.sm-tag-candidate { color: var(--dsw-alias-state-warn-primary); border-color: var(--dsw-alias-state-warn-primary); }
.sm-empty { padding: 28px 16px; text-align: center; color: var(--dsw-alias-label-secondary); display: flex; flex-direction: column; gap: 6px; }
.sm-empty-title { color: var(--dsw-alias-label-primary); font-weight: 600; font-size: 13.5px; }
.sm-detail { padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
.sm-detail-empty { padding: 32px 16px; text-align: center; color: var(--dsw-alias-label-secondary); }
.sm-detail-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.sm-detail-title { font-size: 15px; font-weight: 600; }
.sm-link { font: inherit; color: var(--dsw-alias-brand-primary); background: transparent; border: 0; padding: 0; cursor: pointer; }
.sm-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.sm-chip { font-size: 11.5px; color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); border-radius: 6px; padding: 2px 7px; }
.sm-detail-path { color: var(--dsw-alias-label-secondary); font-size: 11.5px; word-break: break-all; }
.sm-body { margin: 0; padding: 10px 12px; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; white-space: pre-wrap; word-break: break-word; font-family: inherit; font-size: 13px; line-height: 1.65; }
.sm-foot { color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.sm-config-title { font-weight: 600; font-size: 13.5px; }
.sm-config-form { display: flex; flex-direction: column; gap: 10px; }
.sm-config-row { display: flex; flex-wrap: wrap; gap: 10px; }
.sm-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.sm-config-row .sm-field { flex: 1 1 220px; }
.sm-field-label { color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.sm-config-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.sm-config-form .sm-input { width: 100%; flex: none; box-sizing: border-box; }

.sm-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.sm-tab { font: inherit; color: var(--dsw-alias-label-secondary); background: transparent; border: 0; border-bottom: 2px solid transparent; padding: 8px 14px; margin-bottom: -1px; cursor: pointer; }
.sm-tab:hover { color: var(--dsw-alias-label-primary); }
.sm-tab.is-active { color: var(--dsw-alias-label-primary); border-bottom-color: var(--dsw-alias-brand-primary); font-weight: 600; }
.sm-tab:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.sm-tabpanel { display: flex; flex-direction: column; gap: 14px; }
.sm-tabpanel[hidden] { display: none; }
.sm-guide { border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 10px 12px; background: var(--dsw-alias-bg-layer-2); display: flex; flex-direction: column; gap: 6px; }
.sm-guide-title { font-weight: 600; font-size: 12.5px; }
.sm-guide-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; }
.sm-guide-footer { color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.sm-field-hint { color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.45; }
.sm-core { display: flex; flex-direction: column; gap: 6px; border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 10px; }
.sm-core-card { gap: 8px; }
.sm-core-item { width: 100%; }
.sm-core-preview { color: var(--dsw-alias-label-secondary); font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-core-title { font-weight: 600; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.sm-core-row { display: flex; align-items: center; gap: 8px; font-size: 11.5px; }
.sm-core-name { flex: 0 0 auto; color: var(--dsw-alias-label-secondary); }
.sm-core-bar { flex: 1 1 auto; height: 4px; border-radius: 2px; background: var(--dsw-alias-border-l1); overflow: hidden; min-width: 60px; }
.sm-core-fill { height: 100%; background: var(--dsw-alias-brand-primary); }
.sm-core-count { flex: 0 0 auto; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.sm-detail-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.sm-btn-small { padding: 3px 9px; font-size: 12px; }
.sm-btn-danger { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
.sm-btn-danger:hover:not(:disabled) { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); opacity: .8; }
.sm-core-entries { display: flex; flex-direction: column; gap: 10px; }
.sm-core-entry { display: flex; flex-direction: column; gap: 4px; }
.sm-entry-actions { display: flex; justify-content: flex-end; gap: 8px; }
.sm-editor-area { width: 100%; min-height: 220px; box-sizing: border-box; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.55; resize: vertical; }
.sm-modal-backdrop { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; padding: 20px; background: rgba(0, 0, 0, .45); }
.sm-modal { width: min(620px, 100%); max-height: 86vh; overflow: auto; box-sizing: border-box; display: flex; flex-direction: column; gap: 12px; padding: 16px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); box-shadow: 0 12px 40px rgba(0, 0, 0, .35); }
.sm-modal-title { font-size: 15px; font-weight: 600; }
.sm-modal-message { white-space: pre-wrap; word-break: break-word; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
.sm-modal-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
`

    function formatWhen(iso) {
      if (!iso) return ''
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return String(iso)
      try {
        return date.toLocaleString()
      } catch {
        return String(iso)
      }
    }

    function toneOf(state) {
      if (state === 'ok') return 'ok'
      if (state === 'error') return 'error'
      if (state === 'conflict') return 'warn'
      if (state === 'syncing') return 'brand'
      return 'idle'
    }

    function SharedMemoryView(props) {
      const t = props.t
      const [status, setStatus] = useState(null)
      const [entries, setEntries] = useState([])
      const [core, setCore] = useState(null)
      const [loading, setLoading] = useState(true)
      const [loadError, setLoadError] = useState(null)
      const [query, setQuery] = useState('')
      const [typeFilter, setTypeFilter] = useState('all')
      const [statusFilter, setStatusFilter] = useState('all')
      const [envFilter, setEnvFilter] = useState('all')
      const [selectedPath, setSelectedPath] = useState(null)
      const [selectedCore, setSelectedCore] = useState(null)
      const [detail, setDetail] = useState(null)
      const [detailError, setDetailError] = useState(null)
      const [syncing, setSyncing] = useState(false)
      const [notice, setNotice] = useState(null)
      const [activeTab, setActiveTab] = useState('core')
      const [repositoryDraft, setRepositoryDraft] = useState(null)
      const [branchDraft, setBranchDraft] = useState(null)
      const [credentialDraft, setCredentialDraft] = useState(null)
      const [memorySourceDraft, setMemorySourceDraft] = useState(null)
      const [savingConfig, setSavingConfig] = useState(false)
      const [configNotice, setConfigNotice] = useState(null)
      const [editor, setEditor] = useState(null)
      const [confirmDelete, setConfirmDelete] = useState(null)
      const [mutating, setMutating] = useState(false)

      const refresh = useCallback(async () => {
        try {
          const res = await fetch(`${API}/list`, { cache: 'no-store' })
          const body = await res.json().catch(() => null)
          if (!res.ok || !body || body.ok === false) throw new Error((body && body.error) || `HTTP ${res.status}`)
          setEntries(Array.isArray(body.entries) ? body.entries : [])
          setCore(body.core && typeof body.core === 'object' ? body.core : null)
          setStatus(body.status || null)
          setLoadError(null)
        } catch (err) {
          setLoadError(String((err && err.message) || err))
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => {
        let cancelled = false
        const tick = () => { if (!cancelled) refresh() }
        tick()
        const timer = setInterval(tick, 15000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [refresh])

      useEffect(() => {
        if (!selectedPath) {
          setDetail(null)
          setDetailError(null)
          return undefined
        }
        let cancelled = false
        setDetail(null)
        setDetailError(null)
        fetch(`${API}/entry?path=${encodeURIComponent(selectedPath)}`, { cache: 'no-store' })
          .then((res) => res.json().then((body) => ({ res, body })))
          .then(({ res, body }) => {
            if (cancelled) return
            if (!res.ok || !body || !body.ok) throw new Error((body && body.error) || `HTTP ${res.status}`)
            setDetail(body)
          })
          .catch((err) => {
            if (cancelled) return
            setDetail(null)
            setDetailError(String((err && err.message) || err))
          })
        return () => { cancelled = true }
      }, [selectedPath])

      const onSync = useCallback(async () => {
        setSyncing(true)
        setNotice(null)
        try {
          const res = await fetch(`${API}/sync`, { method: 'POST', cache: 'no-store' })
          const body = await res.json().catch(() => null)
          if (!body) throw new Error(`HTTP ${res.status}`)
          const st = body.status || {}
          if (st.state === 'ok') setNotice({ kind: 'success', text: t('syncSuccess') })
          else if (st.state === 'unconfigured') setNotice({ kind: 'warn', text: t('notConfiguredHint') })
          else setNotice({ kind: 'error', text: st.error || t('syncFailed') })
          await refresh()
        } catch (err) {
          setNotice({ kind: 'error', text: String((err && err.message) || err) })
        } finally {
          setSyncing(false)
        }
      }, [refresh, t])

      const filterLabel = (kind, value) => {
        const key = `${kind}_${value}`
        const label = t(key)
        return label && label !== key ? label : value
      }

      const presentTypes = useMemo(() => {
        const seen = new Set(TYPE_KEYS)
        for (const entry of entries) if (entry.type) seen.add(entry.type)
        return Array.from(seen)
      }, [entries])

      const presentEnvironments = useMemo(() => {
        const seen = new Set()
        for (const entry of entries) {
          const scopes = Array.isArray(entry.scopes)
            ? entry.scopes
            : String(entry.scope || 'global').split(',').map((part) => part.trim()).filter(Boolean)
          for (const scope of scopes) if (scope.startsWith('env:')) seen.add(scope)
        }
        const current = status && status.memorySource
        if (current) seen.add(`env:${current}`)
        const list = Array.from(seen)
        const currentToken = current ? `env:${current}` : ''
        list.sort((a, b) => {
          if (a === currentToken) return -1
          if (b === currentToken) return 1
          return a.localeCompare(b)
        })
        return list
      }, [entries, status])

      const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase()
        return entries.filter((entry) => {
          if (typeFilter !== 'all' && entry.type !== typeFilter) return false
          if (statusFilter !== 'all' && entry.status !== statusFilter) return false
          if (envFilter !== 'all') {
            const scopes = Array.isArray(entry.scopes)
              ? entry.scopes
              : String(entry.scope || 'global').split(',').map((part) => part.trim()).filter(Boolean)
            if (!scopes.includes(envFilter)) return false
          }
          if (needle === '') return true
          const haystack = [entry.title, entry.summary, entry.path, entry.scope || '', (entry.tags || []).join(' ')].join(' ').toLowerCase()
          return haystack.includes(needle)
        })
      }, [entries, query, typeFilter, statusFilter, envFilter])

      const state = status ? status.state : 'idle'
      const repositoryValue = repositoryDraft === null ? ((status && status.repository) || '') : repositoryDraft
      const branchValue = branchDraft === null ? ((status && status.branch) || 'main') : branchDraft
      const credentialValue = credentialDraft === null ? ((status && status.credentialRef) || '') : credentialDraft
      const memorySourceValue = memorySourceDraft === null ? ((status && status.memorySource) || '') : memorySourceDraft

      const onSaveConfig = useCallback(async () => {
        setSavingConfig(true)
        setConfigNotice(null)
        const nextRepository = repositoryValue.trim()
        const nextBranch = branchValue.trim() || 'main'
        const nextCredentialRef = credentialValue.trim()
        const nextMemorySource = memorySourceValue.trim()
        try {
          const res = await fetch(`${API}/config`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            cache: 'no-store',
            body: JSON.stringify({ repository: nextRepository, branch: nextBranch, credentialRef: nextCredentialRef, memorySource: nextMemorySource }),
          })
          const body = await res.json().catch(() => null)
          if (!res.ok || !body || body.ok === false) throw new Error((body && body.error) || `HTTP ${res.status}`)
          setConfigNotice({ kind: 'success', text: t('configSaved') })
          setStatus((prev) => (prev ? {
            ...prev,
            repository: nextRepository,
            branch: nextBranch,
            credentialRef: nextCredentialRef,
            memorySource: nextMemorySource,
            configured: Boolean(nextRepository),
          } : prev))
          setRepositoryDraft(null)
          setBranchDraft(null)
          setCredentialDraft(null)
          setMemorySourceDraft(null)
          await refresh()
        } catch (err) {
          setConfigNotice({ kind: 'error', text: `${t('configSaveFailed')}: ${String((err && err.message) || err)}` })
        } finally {
          setSavingConfig(false)
        }
      }, [repositoryValue, branchValue, credentialValue, memorySourceValue, refresh, t])
      const stateLabel = (`state_${state}` in ZH) ? t(`state_${state}`) : state
      const metaItem = (key, label, value) => h('div', { key, className: 'sm-meta' },
        h('div', { className: 'sm-meta-k' }, label),
        h('div', { className: 'sm-meta-v', title: typeof value === 'string' ? value : undefined }, value))

      const coreUsageOf = (target) => {
        const fromList = core && core[target] && core[target].usage
        if (fromList) return fromList
        return (status && status.coreMemory && status.coreMemory[target]) || null
      }

      const coreRow = (target, label) => {
        const usage = coreUsageOf(target)
        const info = core && core[target]
        const entriesCount = info && Array.isArray(info.entries) ? info.entries.length : 0
        const preview = entriesCount > 0
          ? info.entries[0].replace(/\s+/g, ' ').trim()
          : (info ? t('coreEmpty') : t('loading'))
        const percent = Math.max(0, Math.min(100, Number(usage && usage.percent) || 0))
        const active = selectedCore === target
        return h('button', {
          key: target,
          type: 'button',
          className: `sm-item sm-core-item${active ? ' is-active' : ''}`,
          onClick: () => { setSelectedCore(target); setSelectedPath(null) },
          'aria-current': active ? 'true' : undefined,
          title: t('coreOpenHint'),
        },
          h('div', { className: 'sm-item-top' },
            h('span', { className: 'sm-item-title' }, label),
            h('span', { className: 'sm-core-count' }, usage
              ? `${Number(usage.chars) || 0} / ${Number(usage.limit) || 0}`
              : '—')),
          h('div', { className: 'sm-core-bar', role: 'presentation' },
            h('div', { className: 'sm-core-fill', style: { width: `${percent}%` } })),
          h('div', { className: 'sm-core-preview' }, preview),
          h('div', { className: 'sm-item-meta' },
            info
              ? `${entriesCount} ${t('coreEntriesUnit')} · ${info.file} · ${t('coreOpenHint')}`
              : (target === 'user' ? 'USER.md' : target === 'memory' ? 'MEMORY.md' : `environments/${(status && status.memorySource) || '<env>'}/MEMORY.md`)))
      }

      const coreCard = h('div', { className: 'sm-card sm-core-card' },
        h('div', { className: 'sm-core-title' }, t('coreMemoryLabel')),
        coreRow('user', t('coreUserLabel')),
        coreRow('memory', t('coreNotesLabel')),
        status && status.memorySource ? coreRow('environment', `${t('coreEnvLabel')} · ${status.memorySource}`) : null,
        !status || !status.memorySource ? h('div', { className: 'sm-hint' }, t('coreEnvNotConfigured')) : null,
        h('div', { className: 'sm-hint' }, t('coreMemoryHint')))

      const statusCard = h('div', { className: 'sm-card' },
        h('div', { className: 'sm-status-top' },
          h('span', { className: `sm-state sm-tone-${toneOf(state)}` }, stateLabel),
          h('span', { className: 'sm-dim' }, `${t('lastSync')} ${status && status.lastSyncAt ? formatWhen(status.lastSyncAt) : t('never')}`),
          h('span', { className: 'sm-dim' }, `${t('countLabel')} ${status && typeof status.memoryCount === 'number' ? status.memoryCount : entries.length}`)),
        h('div', { className: 'sm-meta-grid' },
          metaItem('repo', t('repository'), (status && status.repository) || t('unset')),
          metaItem('branch', t('branch'), (status && status.branch) || '—'),
          metaItem('source', t('memorySourceLabel'), (status && status.memorySource) || t('unset')),
          metaItem('dir', t('localDir'), (status && status.memoryDir) || '—'),
          metaItem('div', t('divergence'), status && (status.ahead || status.behind) ? `↑${status.ahead || 0} ↓${status.behind || 0}` : '—')),
        status && status.configured === false ? h('div', { className: 'sm-hint' }, t('notConfiguredHint')) : null,
        state === 'conflict'
          ? h('div', { className: 'sm-hint sm-warn' }, `${t('conflictHint')} ${(status.conflictFiles || []).join(', ')}`)
          : null,
        status && status.error ? h('div', { className: 'sm-error' }, status.error) : null)

      const configCard = h('div', { className: 'sm-card sm-config' },
        h('div', { className: 'sm-config-title' }, t('settingsTitle')),
        h('div', { className: 'sm-hint' }, t('settingsHint')),
        h('div', { className: 'sm-guide' },
          h('div', { className: 'sm-guide-title' }, t('configGuideTitle')),
          h('ol', { className: 'sm-guide-list' },
            h('li', null, t('configGuideStep1')),
            h('li', null, t('configGuideStep2')),
            h('li', null, t('configGuideStep3')))),
        h('form', {
          className: 'sm-config-form',
          onSubmit: (event) => { event.preventDefault(); onSaveConfig() },
        },
          h('div', { className: 'sm-config-row' },
            h('div', { className: 'sm-field' },
              h('span', { className: 'sm-field-label' }, t('repository')),
              h('input', {
                className: 'sm-input', type: 'text', value: repositoryValue,
                placeholder: t('repositoryPlaceholder'), spellCheck: false, autoComplete: 'off',
                'aria-label': t('repository'),
                onChange: (event) => { setRepositoryDraft(event.target.value); setConfigNotice(null) },
              }),
              h('div', { className: 'sm-field-hint' }, t('configRepositoryHelp'))),
            h('div', { className: 'sm-field' },
              h('span', { className: 'sm-field-label' }, t('branch')),
              h('input', {
                className: 'sm-input', type: 'text', value: branchValue,
                placeholder: t('branchPlaceholder'), spellCheck: false, autoComplete: 'off',
                'aria-label': t('branch'),
                onChange: (event) => { setBranchDraft(event.target.value); setConfigNotice(null) },
              }),
              h('div', { className: 'sm-field-hint' }, t('configBranchHelp')))),
          h('div', { className: 'sm-field' },
            h('span', { className: 'sm-field-label' }, t('memorySourceLabel')),
            h('input', {
              className: 'sm-input', type: 'text', value: memorySourceValue,
              placeholder: t('memorySourcePlaceholder'), spellCheck: false, autoComplete: 'off',
              'aria-label': t('memorySourceLabel'),
              onChange: (event) => { setMemorySourceDraft(event.target.value); setConfigNotice(null) },
            }),
            h('div', { className: 'sm-field-hint' }, t('memorySourceHelp'))),
          h('div', { className: 'sm-field' },
            h('span', { className: 'sm-field-label' }, t('credentialLabel')),
            h('input', {
              className: 'sm-input', type: 'text', value: credentialValue,
              placeholder: t('credentialPlaceholder'), spellCheck: false, autoComplete: 'off',
              'aria-label': t('credentialLabel'),
              onChange: (event) => { setCredentialDraft(event.target.value); setConfigNotice(null) },
            }),
            h('div', { className: 'sm-field-hint' }, t('credentialHint'))),
          h('div', { className: 'sm-config-actions' },
            h('button', { type: 'submit', className: 'sm-btn sm-btn-primary', disabled: savingConfig },
              savingConfig ? t('savingConfig') : t('saveConfig'))),
          configNotice ? h('div', { className: `sm-notice sm-notice-${configNotice.kind}`, role: 'status' }, configNotice.text) : null),
        h('div', { className: 'sm-guide-footer' }, t('configGuideFooter')))

      const toolbarChildren = [
        h('input', {
          key: 'search',
          className: 'sm-input', type: 'search', value: query,
          placeholder: t('searchPlaceholder'), 'aria-label': t('searchPlaceholder'),
          onChange: (event) => setQuery(event.target.value),
        }),
        h('select', {
          key: 'env',
          className: 'sm-select', value: envFilter, 'aria-label': t('envFilter'),
          onChange: (event) => setEnvFilter(event.target.value),
        }, h('option', { value: 'all' }, t('allEnvs')),
          h('option', { value: 'global' }, t('scopeGlobal')),
          presentEnvironments.map((token) => {
            const id = token.slice(4)
            const current = status && status.memorySource === id
            return h('option', { key: token, value: token }, `${id}${current ? t('envCurrentTag') : ''}`)
          })),
        h('select', {
          key: 'type',
          className: 'sm-select', value: typeFilter, 'aria-label': t('typeFilter'),
          onChange: (event) => setTypeFilter(event.target.value),
        }, h('option', { value: 'all' }, t('allTypes')),
          presentTypes.map((type) => h('option', { key: type, value: type }, filterLabel('type', type)))),
        h('select', {
          key: 'status',
          className: 'sm-select', value: statusFilter, 'aria-label': t('statusFilter'),
          onChange: (event) => setStatusFilter(event.target.value),
        }, h('option', { value: 'all' }, t('allStatuses')),
          STATUS_KEYS.map((value) => h('option', { key: value, value }, filterLabel('status', value)))),
      ]

      const listNode = h('div', { className: 'sm-pane' },
        filtered.length === 0
          ? h('div', { className: 'sm-empty' },
              entries.length === 0
                ? [h('div', { key: 'title', className: 'sm-empty-title' }, t('emptyTitle')),
                   h('div', { key: 'hint' }, t('emptyHint'))]
                : t('noMatch'))
          : h('ul', { className: 'sm-items' }, filtered.map((entry) => h('li', { key: entry.path },
              h('button', {
                type: 'button',
                className: `sm-item${selectedPath === entry.path ? ' is-active' : ''}`,
                onClick: () => { setSelectedPath(entry.path); setSelectedCore(null) },
                'aria-current': selectedPath === entry.path ? 'true' : undefined,
              },
                h('div', { className: 'sm-item-top' },
                  h('span', { className: 'sm-item-title' }, entry.title || entry.path),
                  h('span', { className: `sm-tag sm-tag-${entry.status || 'confirmed'}` }, filterLabel('status', entry.status || 'confirmed'))),
                h('div', { className: 'sm-item-summary' }, entry.summary || ''),
                h('div', { className: 'sm-item-meta' },
                  [entry.type ? filterLabel('type', entry.type) : '', entry.scope ? `${t('detailScope')}: ${entry.scope === 'global' ? t('scopeGlobal') : entry.scope}` : '', ...(entry.tags || []).map((tag) => `#${tag}`), entry.updated || '']
                    .filter(Boolean).join(' · ')))))))

      let coreDetailNode
      if (!selectedCore) {
        coreDetailNode = h('div', { className: 'sm-detail-empty' }, t('selectCoreHint'))
      } else {
        const info = core && core[selectedCore]
        if (!info) {
          coreDetailNode = h('div', { className: 'sm-detail-empty' }, loadError ? h('div', { className: 'sm-error' }, loadError) : t('loading'))
        } else {
          const label = selectedCore === 'user'
            ? t('coreUserLabel')
            : selectedCore === 'memory'
              ? t('coreNotesLabel')
              : `${t('coreEnvLabel')} · ${(status && status.memorySource) || ''}`
          const usage = info.usage || {}
          const count = Array.isArray(info.entries) ? info.entries.length : 0
          const chips = [
            selectedCore === 'environment' ? `${t('memorySourceLabel')}: ${(status && status.memorySource) || ''}` : t('coreMemoryLabel'),
            `${Number(usage.chars) || 0} / ${Number(usage.limit) || 0}`,
            `${count} ${t('coreEntriesUnit')}`,
          ]
          const coreEntries = Array.isArray(info.entries) ? info.entries : []
          coreDetailNode = h('div', { className: 'sm-detail' },
            h('div', { className: 'sm-detail-top' },
              h('div', { className: 'sm-detail-title' }, label),
              h('button', { type: 'button', className: 'sm-link', onClick: () => setSelectedCore(null) }, t('close'))),
            h('div', { className: 'sm-chips' }, chips.map((text, index) => h('span', { key: index, className: 'sm-chip' }, text))),
            h('div', { className: 'sm-detail-path' }, info.file || ''),
            coreEntries.length === 0
              ? h('div', { className: 'sm-detail-empty' }, t('coreEmpty'))
              : h('div', { className: 'sm-core-entries' }, coreEntries.map((entryText, index) => h('div', { key: index, className: 'sm-core-entry' },
                  h('pre', { className: 'sm-body' }, entryText),
                  h('div', { className: 'sm-entry-actions' },
                    h('button', {
                      type: 'button', className: 'sm-btn sm-btn-small',
                      onClick: () => setEditor({ kind: 'core', target: selectedCore, oldText: entryText, value: entryText, title: t('editCoreTitle') }),
                    }, t('edit')),
                    h('button', {
                      type: 'button', className: 'sm-btn sm-btn-small sm-btn-danger',
                      onClick: () => setConfirmDelete({
                        kind: 'delete-core',
                        payload: { target: selectedCore, old_text: entryText },
                        title: t('confirmDeleteTitle'),
                        message: `${t('deleteCoreEntryConfirm')}\n${entryText}`,
                      }),
                    }, t('delete')))))))
        }
      }
      let detailNode
      if (!selectedPath) {
        detailNode = h('div', { className: 'sm-detail-empty' }, t('selectHint'))
      } else if (detailError) {
        detailNode = h('div', { className: 'sm-empty' }, h('div', { className: 'sm-error' }, detailError))
      } else if (!detail) {
        detailNode = h('div', { className: 'sm-detail-empty' }, t('loading'))
      } else {
        const entry = detail.entry || {}
        const chips = [
          entry.type ? `${t('detailType')}: ${filterLabel('type', entry.type)}` : '',
          entry.scope ? `${t('detailScope')}: ${entry.scope === 'global' ? t('scopeGlobal') : entry.scope}` : '',
          entry.status ? `${t('detailStatus')}: ${filterLabel('status', entry.status)}` : '',
          entry.updated ? `${t('detailUpdated')}: ${entry.updated}` : '',
          entry.created ? `${t('detailCreated')}: ${entry.created}` : '',
          entry.confidence ? `${t('detailConfidence')}: ${entry.confidence}` : '',
          (entry.tags && entry.tags.length) ? `${t('detailTags')}: ${entry.tags.map((tag) => `#${tag}`).join(' ')}` : '',
        ].filter(Boolean)
        detailNode = h('div', { className: 'sm-detail' },
          h('div', { className: 'sm-detail-top' },
            h('div', { className: 'sm-detail-title' }, entry.title || detail.path),
            h('div', { className: 'sm-detail-actions' },
              h('button', {
                type: 'button', className: 'sm-btn sm-btn-small',
                onClick: () => setEditor({ kind: 'detail', path: detail.path, expectedRaw: detail.raw, value: detail.raw, title: t('editMemoryTitle') }),
              }, t('edit')),
              h('button', {
                type: 'button', className: 'sm-btn sm-btn-small sm-btn-danger',
                onClick: () => setConfirmDelete({
                  kind: 'delete-detail',
                  payload: { path: detail.path, expectedRaw: detail.raw },
                  title: t('confirmDeleteTitle'),
                  message: `${t('deleteMemoryConfirm')}\n${detail.path}`,
                }),
              }, t('delete')),
              h('button', { type: 'button', className: 'sm-link', onClick: () => setSelectedPath(null) }, t('close')))),
          chips.length > 0 ? h('div', { className: 'sm-chips' }, chips.map((text, index) => h('span', { key: index, className: 'sm-chip' }, text))) : null,
          h('div', { className: 'sm-detail-path' }, detail.path || ''),
          h('pre', { className: 'sm-body' }, detail.body || ''))
      }

      const requestEditorSave = () => {
        if (!editor) return
        if (editor.kind === 'detail') {
          setConfirmDelete({
            kind: 'save-detail',
            payload: { path: editor.path, raw: editor.value, expectedRaw: editor.expectedRaw },
            title: t('confirmSaveTitle'),
            message: t('confirmSaveMessage'),
          })
        } else {
          setConfirmDelete({
            kind: 'save-core',
            payload: { target: editor.target, old_text: editor.oldText, content: editor.value },
            title: t('confirmSaveTitle'),
            message: t('confirmSaveMessage'),
          })
        }
      }

      const executeConfirm = useCallback(async () => {
        const action = confirmDelete
        if (!action || mutating) return
        setMutating(true)
        setNotice(null)
        try {
          if (action.kind === 'save-detail') {
            const res = await fetch(`${API}/entry/save`, {
              method: 'POST', headers: { 'content-type': 'application/json' }, cache: 'no-store',
              body: JSON.stringify(action.payload),
            })
            const body = await res.json().catch(() => null)
            if (!res.ok || !body || body.ok === false) throw new Error((body && body.error) || `HTTP ${res.status}`)
            setDetail({ path: body.path, entry: body.entry, body: body.body, raw: body.raw })
            setEditor(null)
            setConfirmDelete(null)
            setNotice({ kind: 'success', text: t('savedNotice') })
            await refresh()
          } else if (action.kind === 'delete-detail') {
            const res = await fetch(`${API}/entry/delete`, {
              method: 'POST', headers: { 'content-type': 'application/json' }, cache: 'no-store',
              body: JSON.stringify(action.payload),
            })
            const body = await res.json().catch(() => null)
            if (!res.ok || !body || body.ok === false) throw new Error((body && body.error) || `HTTP ${res.status}`)
            setConfirmDelete(null)
            setSelectedPath(null)
            setDetail(null)
            setNotice({ kind: 'success', text: t('deletedNotice') })
            await refresh()
          } else {
            const payload = action.kind === 'save-core'
              ? action.payload
              : { target: action.payload.target, action: 'remove', old_text: action.payload.old_text }
            const res = await fetch(`${API}/core`, {
              method: 'POST', headers: { 'content-type': 'application/json' }, cache: 'no-store',
              body: JSON.stringify(payload),
            })
            const body = await res.json().catch(() => null)
            if (!res.ok || !body || body.ok === false) throw new Error((body && body.error) || `HTTP ${res.status}`)
            setEditor(null)
            setConfirmDelete(null)
            setNotice({ kind: 'success', text: action.kind === 'save-core' ? t('savedNotice') : t('deletedNotice') })
            await refresh()
          }
        } catch (err) {
          setConfirmDelete(null)
          setNotice({ kind: 'error', text: `${t('operationFailed')}: ${String((err && err.message) || err)}` })
        } finally {
          setMutating(false)
        }
      }, [confirmDelete, mutating, refresh, t])

      const editorModal = editor ? h('div', { className: 'sm-modal-backdrop', role: 'presentation' },
        h('div', { className: 'sm-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': editor.title },
          h('div', { className: 'sm-modal-title' }, editor.title),
          h('div', { className: 'sm-hint' }, editor.kind === 'core' ? t('editCoreHint') : t('editMemoryHint')),
          h('textarea', {
            className: 'sm-input sm-editor-area',
            value: editor.value,
            autoFocus: true,
            'aria-label': editor.title,
            onChange: (event) => setEditor({ ...editor, value: event.target.value }),
          }),
          h('div', { className: 'sm-modal-actions' },
            h('button', { type: 'button', className: 'sm-btn', disabled: mutating, onClick: () => setEditor(null) }, t('cancel')),
            h('button', { type: 'button', className: 'sm-btn sm-btn-primary', disabled: mutating, onClick: requestEditorSave }, t('save'))))) : null

      const confirmModal = confirmDelete ? h('div', { className: 'sm-modal-backdrop', role: 'presentation' },
        h('div', { className: 'sm-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': confirmDelete.title },
          h('div', { className: 'sm-modal-title' }, confirmDelete.title),
          h('div', { className: 'sm-modal-message' }, confirmDelete.message),
          h('div', { className: 'sm-modal-actions' },
            h('button', { type: 'button', className: 'sm-btn', disabled: mutating, onClick: () => setConfirmDelete(null) }, t('cancel')),
            h('button', {
              type: 'button',
              className: `sm-btn ${String(confirmDelete.kind).startsWith('delete') ? 'sm-btn-danger' : 'sm-btn-primary'}`,
              disabled: mutating,
              onClick: executeConfirm,
            }, mutating ? t('loading') : (String(confirmDelete.kind).startsWith('delete') ? t('confirmDelete') : t('confirmSave')))))) : null

      return h('div', { className: 'sm-root' },
        h('style', null, CSS),
        h('div', { className: 'sm-head' },
          h('div', null,
            h('div', { className: 'sm-title' }, t('title')),
            h('div', { className: 'sm-subtitle' }, t('subtitle'))),
          h('button', {
            type: 'button', className: 'sm-btn sm-btn-primary', onClick: onSync,
            disabled: syncing || !!(status && status.busy),
          }, syncing || (status && status.busy) ? t('syncing') : t('syncNow'))),
        notice ? h('div', { className: `sm-notice sm-notice-${notice.kind}`, role: 'status' }, notice.text) : null,
        loadError ? h('div', { className: 'sm-notice sm-notice-error' }, `${t('loadFailed')}: ${loadError}`) : null,
        statusCard,
        h('div', { className: 'sm-tabs', role: 'tablist', 'aria-label': t('title') },
          h('button', {
            type: 'button', role: 'tab',
            className: `sm-tab${activeTab === 'core' ? ' is-active' : ''}`,
            'aria-selected': activeTab === 'core',
            onClick: () => setActiveTab('core'),
          }, t('tabCore')),
          h('button', {
            type: 'button', role: 'tab',
            className: `sm-tab${activeTab === 'detailed' ? ' is-active' : ''}`,
            'aria-selected': activeTab === 'detailed',
            onClick: () => setActiveTab('detailed'),
          }, t('tabDetailed')),
          h('button', {
            type: 'button', role: 'tab',
            className: `sm-tab${activeTab === 'config' ? ' is-active' : ''}`,
            'aria-selected': activeTab === 'config',
            onClick: () => setActiveTab('config'),
          }, t('tabConfig'))),
        h('div', { className: 'sm-tabpanel', role: 'tabpanel', hidden: activeTab !== 'core' },
          h('div', { className: 'sm-layout' },
            coreCard,
            h('div', { className: 'sm-pane' }, coreDetailNode)),
          h('div', { className: 'sm-foot' }, t('readonlyHint')),
          loading ? h('div', { className: 'sm-foot' }, t('loading')) : null),
        h('div', { className: 'sm-tabpanel', role: 'tabpanel', hidden: activeTab !== 'detailed' },
          h('div', { className: 'sm-toolbar' }, toolbarChildren),
          h('div', { className: 'sm-layout' },
            listNode,
            h('div', { className: 'sm-pane' }, detailNode)),
          h('div', { className: 'sm-foot' }, t('readonlyHint'))),
        h('div', { className: 'sm-tabpanel', role: 'tabpanel', hidden: activeTab !== 'config' }, configCard),
        editorModal,
        confirmModal)
    }

    function apply(ctx) {
    function SharedMemoryPanelPage(props) {
      return h('div', { className: 'sm-panel-page' },
        h('div', { className: 'sm-panel-scroll' },
          h('div', { className: 'sm-panel-content' },
            h(SharedMemoryView, { t: props.t }))))
    }

    function SharedMemoryPanelIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 36 36', fill: 'none',
        'aria-hidden': 'true', focusable: 'false',
      },
        // Back card (translucent) + front memory card with a spark and two
        // note lines cut out of the fill, so it inherits the shell's color.
        h('rect', { x: 8.6, y: 8, width: 15.4, height: 21.4, rx: 4.6, fill: 'currentColor', opacity: 0.38, transform: 'rotate(-11 16.3 18.7)' }),
        h('path', { fillRule: 'evenodd', clipRule: 'evenodd', fill: 'currentColor', d: 'M17.6 6.4H24.8A5.2 5.2 0 0 1 30 11.6V24.8A5.2 5.2 0 0 1 24.8 30H17.6A5.2 5.2 0 0 1 12.4 24.8V11.6A5.2 5.2 0 0 1 17.6 6.4ZM21.2 10.15Q22.05 14.75 26.65 15.6Q22.05 16.45 21.2 21.05Q20.35 16.45 15.75 15.6Q20.35 14.75 21.2 10.15ZM17.2 21.6H25A1 1 0 0 1 25 23.6H17.2A1 1 0 0 1 17.2 21.6ZM17.2 25.2H22.3A1 1 0 0 1 22.3 27.2H17.2A1 1 0 0 1 17.2 25.2Z' }))
    }

      ctx.effect(
        () => ctx.locale.register(NS, { zh: ZH, en: EN }),
        'shared-memory: locale dictionaries',
      )
      const t = ctx.locale.bind(NS)
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: PANEL_ID,
        order: 55,
        label: () => t('nav'),
      }, () => h(SharedMemoryView, { t })))
      // The Settings shell renders a default glyph unless a matching
      // settings.section.icon contribution uses the same id.
      ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: PANEL_ID,
      }, SharedMemoryPanelIcon))
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
      }, SharedMemoryPanelPage))
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 20,
        locale: NS,
        label: () => t('nav'),
      }, SharedMemoryPanelIcon))
    }

    return { inject: ['slots', 'locale'], apply }
  },
})
