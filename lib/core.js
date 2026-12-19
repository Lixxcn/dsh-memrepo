/**
 * Synchronisation engine for the memrepo memory repository.
 *
 * This module is deliberately free of DSH imports so it can be unit-tested
 * with plain Node against temporary git repositories. The DSH host plugin in
 * `lib/index.js` wires it to ctx.skills, ctx.commands, HTTP routes and
 * credentials.
 *
 * A memory repository is the single source of truth. The plugin never offers
 * memory read/write tools: agents use their normal file tools against the
 * local clone. The plugin only keeps that clone in sync with git.
 */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  GitError,
  GitRunner,
  abortRebase,
  addRemote,
  cloneRepository,
  commitWhitelist,
  comparableRemote,
  continueRebase,
  countDivergence,
  ensureBranch,
  expandHome,
  fetchBranch,
  getIdentity,
  getRemoteUrl,
  gitVersion,
  IDENTITY_ERROR,
  MEMORY_WHITELIST,
  hasConflictMarkers,
  initRepository,
  isGitRepo,
  pushBranch,
  rebaseInProgress,
  rebaseOnto,
  repositoryUrl,
  setRemoteUrl,
  stageFiles,
  takeUpstreamIndex,
  unmergedFiles,
} from './git.js'
import { readEntryFile, scanEntries, writeIndex } from './indexer.js'
import { getCoreMemoryStatus, getCoreMemoryView, isValidMemorySource, normalizeMemorySource, readCoreEntries, renderCoreMemorySnapshot, runCoreMemoryTool } from './core-memory.js'
import { LEGACY_TEMPLATE_SHA256, README_MD, SKELETON_DIRS, SKELETON_FILES, SKILL_DESCRIPTION, SKILL_MD, SKILL_NAME, parseSkillMarkdown } from './skeleton.js'
import { splitFrontmatter } from './frontmatter.js'

/** @typedef {ReturnType<typeof normalizeConfig>} SharedMemoryConfig */

export class SyncConflictError extends Error {
  constructor(files) {
    super(`同步冲突：${files.join(', ')}`)
    this.name = 'SyncConflictError'
    this.files = files
  }
}

const HTTPS_AUTH_FAILURE = /could not read Username|terminal prompts disabled|Authentication failed|Support for password authentication was removed|Invalid username or password|HTTP Basic: Access denied|The requested URL returned error: (?:401|403)/i
const SSH_AUTH_FAILURE = /Permission denied \(publickey\)|Could not read from remote repository|Host key verification failed/i

/**
 * Extra actionable guidance appended to authentication errors. Plain git
 * messages only say a credential is missing; users on SSH-only machines need
 * to know that the HTTPS URL can be swapped for an SSH remote/URL or that a
 * PAT credential name can be configured.
 * @param {unknown} message
 * @returns {string} hint text (without leading newline), or ''
 */
export function authFailureHint(message) {
  const text = String(message ?? '')
  if (HTTPS_AUTH_FAILURE.test(text)) {
    return '提示：GitHub HTTPS 认证失败，本机没有可用的 HTTPS 凭据。任选其一：① 只配了 SSH key 的机器，推荐把 remote 改为 SSH（git remote set-url origin git@github.com:<owner>/<repo>.git），或把插件配置的 repository 直接写成 git@github.com:<owner>/<repo>.git；② 把仅授权该仓库 Contents 读写权限的 PAT 存入 DSH 凭据，再在「记忆仓 → 配置 → 凭据名」填凭据名称（不是 token 本身）；③ 配置 gh auth login 或系统 git credential helper。'
  }
  if (SSH_AUTH_FAILURE.test(text)) {
    return '提示：GitHub SSH 认证失败。请确认本机 SSH key 已添加到 GitHub 且对该仓库有权限（可用 ssh -T git@github.com 测试）；或改用 HTTPS 地址并在 DSH 凭据里配置 PAT 的凭据名。'
  }
  return ''
}

const DEFAULTS = {
  repository: '',
  branch: 'main',
  memoryDir: '~/memrepo',
  syncIntervalMs: 300000,
  syncAfterWriteDelayMs: 15000,
  autoCommit: true,
  credentialRef: '',
  remote: 'origin',
  stateDir: '~/.dsh/dsh-memrepo',
  gitTimeoutMs: 60000,
  userCharLimit: 1375,
  memoryCharLimit: 2200,
  memorySource: '',
}

/** @param {unknown} value @param {number} fallback */
function nonNegative(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : fallback
}

/** @param {unknown} value @param {number} fallback */
function positiveLimit(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 1 ? Math.floor(number) : fallback
}

/**
 * Fill defaults, expand `~`, resolve relative paths.
 * @param {Record<string, unknown>} [raw]
 * @returns {SharedMemoryConfig}
 */
export function normalizeConfig(raw = {}) {
  const merged = { ...DEFAULTS, ...(raw ?? {}) }
  const memoryDirRaw = String(merged.memoryDir ?? '').trim() || DEFAULTS.memoryDir
  const stateDirRaw = String(merged.stateDir ?? '').trim() || DEFAULTS.stateDir
  const config = {
    repository: String(merged.repository ?? '').trim(),
    branch: String(merged.branch ?? '').trim() || DEFAULTS.branch,
    memoryDir: path.resolve(expandHome(memoryDirRaw)),
    syncIntervalMs: nonNegative(merged.syncIntervalMs, DEFAULTS.syncIntervalMs),
    syncAfterWriteDelayMs: nonNegative(merged.syncAfterWriteDelayMs, DEFAULTS.syncAfterWriteDelayMs),
    autoCommit: merged.autoCommit !== false,
    credentialRef: String(merged.credentialRef ?? '').trim(),
    remote: String(merged.remote ?? '').trim() || DEFAULTS.remote,
    stateDir: path.resolve(expandHome(stateDirRaw)),
    gitTimeoutMs: nonNegative(merged.gitTimeoutMs, DEFAULTS.gitTimeoutMs),
    userCharLimit: positiveLimit(merged.userCharLimit, DEFAULTS.userCharLimit),
    memoryCharLimit: positiveLimit(merged.memoryCharLimit, DEFAULTS.memoryCharLimit),
    memorySource: normalizeMemorySource(merged.memorySource),
  }
  if (config.branch.startsWith('-') || /[\s~^:?*\[\\]/.test(config.branch)) {
    throw new Error(`branch 名称无效：「${config.branch}」`)
  }
  if (/[\s~^:?*\[\\]/.test(config.remote) || config.remote.startsWith('-')) {
    throw new Error(`remote 名称无效：「${config.remote}」`)
  }
  if (config.memorySource !== '' && !isValidMemorySource(config.memorySource)) {
    throw new Error(`记忆来源 memorySource 无效：「${config.memorySource}」（只能使用字母、数字、点、下划线和连字符，1–64 个字符）`)
  }
  return config
}

function defaultLogger() {
  return {
    info: (...args) => console.log(...args),
    warn: (...args) => console.warn(...args),
    error: (...args) => console.error(...args),
    debug: () => {},
  }
}

/** @param {string} message */
function stripVcsCredentials(message) {
  return String(message ?? '').replace(/(https?:\/\/)[^/@\s]+@/gi, '$1***@')
}

/**
 * @param {Record<string, unknown>} rawConfig
 * @param {{
 *   logger?: { info?: Function, warn?: Function, error?: Function, debug?: Function },
 *   resolveCredential?: (ref: string) => Promise<unknown> | unknown,
 *   onSynced?: (status: Record<string, any>) => void,
 *   pollIntervalMs?: number,
 *   debounceMs?: number,
 * }} [options]
 */
export class SharedMemoryCore {
  constructor(rawConfig = {}, options = {}) {
    this.config = normalizeConfig(rawConfig)
    this.options = options
    const base = options.logger ?? defaultLogger()
    this.logger = {
      info: typeof base.info === 'function' ? base.info.bind(base) : () => {},
      warn: typeof base.warn === 'function' ? base.warn.bind(base) : () => {},
      error: typeof base.error === 'function' ? base.error.bind(base) : () => {},
      debug: typeof base.debug === 'function' ? base.debug.bind(base) : () => {},
    }

    /** @type {Record<string, any>} */
    this.state = this._loadState()
    this._syncPromise = null
    this._memoryCount = typeof this.state.memoryCount === 'number' ? this.state.memoryCount : null
    this._pollTimer = null
    this._intervalTimer = null
    this._rebuildTimer = null
    this._syncTimer = null
    this._lastSignature = ''
    this._checking = false
    this._stopped = false
  }

  // ───────────────────────────── state ─────────────────────────────

  _initialState() {
    return {
      scope: `${this.config.memoryDir}|${this.config.repository}`,
      state: 'idle',
      error: null,
      conflictFiles: [],
      conflictPaused: false,
      lastSyncAt: null,
      lastAttemptAt: null,
      lastIndexAt: null,
      ahead: 0,
      behind: 0,
      lastCommit: null,
      memoryCount: null,
    }
  }

  _stateFile() {
    return path.join(this.config.stateDir, 'state.json')
  }

  _loadState() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this._stateFile(), 'utf8'))
      // A state file written for another memoryDir/repository is stale.
      if (parsed && parsed.scope === `${this.config.memoryDir}|${this.config.repository}`) {
        return { ...this._initialState(), ...parsed }
      }
    } catch {
      // no state yet, or unreadable: start clean
    }
    return this._initialState()
  }

  _persist() {
    try {
      fs.mkdirSync(this.config.stateDir, { recursive: true })
      const tmp = `${this._stateFile()}.${process.pid}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8')
      fs.renameSync(tmp, this._stateFile())
    } catch (error) {
      this.logger.warn('[memrepo] 无法写入同步状态:', error?.message ?? error)
    }
  }

  /** @param {Record<string, any>} patch */
  _setState(patch) {
    this.state = { ...this.state, ...patch }
    this._persist()
  }

  /** @returns {Record<string, any>} */
  getStatus() {
    return {
      ...this.state,
      busy: this._syncPromise !== null,
      configured: Boolean(this.config.repository),
      repository: this.config.repository,
      branch: this.config.branch,
      memoryDir: this.config.memoryDir,
      remote: this.config.remote,
      autoCommit: this.config.autoCommit,
      syncIntervalMs: this.config.syncIntervalMs,
      syncAfterWriteDelayMs: this.config.syncAfterWriteDelayMs,
      hasCredentialRef: Boolean(this.config.credentialRef),
      credentialRef: this.config.credentialRef,
      memoryCount: this._memoryCount ?? this.state.memoryCount ?? 0,
      userCharLimit: this.config.userCharLimit,
      memoryCharLimit: this.config.memoryCharLimit,
      memorySource: this.config.memorySource,
      coreMemory: this.getCoreMemoryUsage(),
    }
  }

  /** Live per-store character usage for the two always-on core files. */
  getCoreMemoryUsage() {
    try {
      return getCoreMemoryStatus(this.config.memoryDir, {
        user: this.config.userCharLimit,
        memory: this.config.memoryCharLimit,
        environment: this.config.memoryCharLimit,
      }, this.config.memorySource)
    } catch {
      return null
    }
  }

  /** Parsed core entries + raw text for the read-only viewer. */
  getCoreMemoryView() {
    try {
      return getCoreMemoryView(this.config.memoryDir, {
        user: this.config.userCharLimit,
        memory: this.config.memoryCharLimit,
        environment: this.config.memoryCharLimit,
      }, this.config.memorySource)
    } catch {
      return null
    }
  }

  /** System-prompt snapshot text for the two bounded core-memory files. */
  renderCoreMemorySnapshot() {
    return renderCoreMemorySnapshot({
      memoryDir: this.config.memoryDir,
      userCharLimit: this.config.userCharLimit,
      memoryCharLimit: this.config.memoryCharLimit,
      memorySource: this.config.memorySource,
    })
  }

  /** Handle one `memory` tool call against the bounded core stores. */
  runMemoryTool(input) {
    return runCoreMemoryTool(this.config.memoryDir, {
      user: this.config.userCharLimit,
      memory: this.config.memoryCharLimit,
      environment: this.config.memoryCharLimit,
    }, input, { memorySource: this.config.memorySource })
  }

  // ───────────────────────────── helpers ─────────────────────────────

  /** @param {unknown} error */
  _safeMessage(error) {
    const message = error instanceof Error ? error.message : String(error ?? '')
    return stripVcsCredentials(message)
  }

  /** Safe message plus protocol-specific authentication guidance when relevant. */
  _describeError(error) {
    const message = this._safeMessage(error)
    const hint = authFailureHint(message)
    return hint ? `${message}\n${hint}` : message
  }

  /**
   * True when the working tree contains nothing but the plugin-generated
   * skeleton (plus .gitkeep files): no core entries and no detailed notes.
   * Such a repo can safely adopt an existing remote history instead of
   * rebasing an unrelated local-only init commit.
   */
  async _isLocalOnlySkeleton() {
    const { memoryDir } = this.config
    try {
      if (readCoreEntries(memoryDir, 'user').length > 0) return false
      if (readCoreEntries(memoryDir, 'memory').length > 0) return false
      // Only adopt remote history when the bundled docs are still pristine
      // templates; user-edited README/SKILL files must not be silently lost.
      for (const [rel, current] of [['README.md', README_MD], ['skills/memrepo/SKILL.md', SKILL_MD]]) {
        let text
        try {
          text = await fsp.readFile(path.join(memoryDir, ...rel.split('/')), 'utf8')
        } catch {
          continue
        }
        const normalized = text.replace(/\r\n/g, '\n')
        const digest = crypto.createHash('sha256').update(normalized).digest('hex')
        const known = new Set([...(LEGACY_TEMPLATE_SHA256[rel] ?? []), crypto.createHash('sha256').update(current).digest('hex')])
        if (!known.has(digest)) return false
      }
      const allowed = new Set([
        'README.md',
        'USER.md',
        'MEMORY.md',
        'INDEX.md',
        'skills/memrepo/SKILL.md',
        'memories/.gitkeep',
        'projects/.gitkeep',
        'environments/.gitkeep',
      ])
      const walk = async (relative) => {
        const absolute = relative === '' ? memoryDir : path.join(memoryDir, ...relative.split('/'))
        let entries
        try {
          entries = await fsp.readdir(absolute, { withFileTypes: true })
        } catch {
          return true
        }
        for (const entry of entries) {
          if (entry.name === '.git' || entry.name === '.DS_Store') continue
          const rel = relative === '' ? entry.name : `${relative}/${entry.name}`
          if (entry.isDirectory()) {
            if (!(await walk(rel))) return false
          } else if (!allowed.has(rel)) {
            return false
          }
        }
        return true
      }
      return await walk('')
    } catch {
      return false
    }
  }

  async _token() {
    const ref = this.config.credentialRef
    if (!ref || typeof this.options.resolveCredential !== 'function') return undefined
    try {
      const resolved = await this.options.resolveCredential(ref)
      const value = typeof resolved === 'string' ? resolved : /** @type {any} */ (resolved)?.value
      if (!value) {
        this.logger.warn(`[memrepo] 凭据「${ref}」未配置，回退到系统 git 凭据`)
        return undefined
      }
      return String(value)
    } catch (error) {
      this.logger.warn(`[memrepo] 解析凭据「${ref}」失败，回退到系统 git 凭据:`, error?.message ?? error)
      return undefined
    }
  }

  /** @returns {Promise<GitRunner>} */
  async _makeGit() {
    const token = await this._token()
    return new GitRunner({ cwd: this.config.memoryDir, token, timeoutMs: this.config.gitTimeoutMs })
  }

  /** @returns {Promise<{ token?: string, timeoutMs: number }>} */
  async _gitOptions() {
    return { token: await this._token(), timeoutMs: this.config.gitTimeoutMs }
  }

  // ───────────────────────────── bootstrap ─────────────────────────────

  /**
   * Make the local memory directory usable: clone / init / verify remote /
   * fill missing skeleton files / regenerate INDEX.md / (when a repository is
   * configured) perform the first sync.
   */
  async bootstrap() {
    const { memoryDir, branch, remote } = this.config
    const repoUrl = repositoryUrl(this.config.repository)
    try {
      await gitVersion()
    } catch {
      throw new Error('未找到系统 git。请先安装 git 并把 git 加入 PATH 后重启 DSH。')
    }

    if (!fs.existsSync(memoryDir)) {
      if (repoUrl) {
        try {
          await cloneRepository(repoUrl, memoryDir, await this._gitOptions())
        } catch (error) {
          // We created the directory just now: remove the partial clone so a
          // later retry starts clean. Never touch a directory that pre-existed.
          try {
            await fsp.rm(memoryDir, { recursive: true, force: true })
          } catch {
            // ignore cleanup failure
          }
          throw new Error(`克隆记忆仓失败：${this._safeMessage(error)}`)
        }
      } else {
        await fsp.mkdir(memoryDir, { recursive: true })
        await initRepository(memoryDir, branch, await this._gitOptions())
      }
    } else {
      const stat = await fsp.stat(memoryDir)
      if (!stat.isDirectory()) throw new Error(`memoryDir 已存在但不是目录：${memoryDir}`)
      if (!isGitRepo(memoryDir)) {
        const items = (await fsp.readdir(memoryDir)).filter((name) => name !== '.DS_Store')
        if (items.length > 0) {
          throw new Error(
            `memoryDir 存在但不是一个 Git 仓库，且目录非空：${memoryDir}\n` +
              '为避免覆盖已有内容已停止。请清空该目录、改配置 memoryDir，或手动把它初始化为 Git 仓库后重试。',
          )
        }
        await initRepository(memoryDir, branch, await this._gitOptions())
      }
    }

    if (!isGitRepo(memoryDir)) {
      throw new Error(`无法初始化 Git 仓库：${memoryDir}`)
    }

    const existingRemote = await getRemoteUrl(memoryDir, remote)
    if (repoUrl) {
      if (existingRemote) {
        if (comparableRemote(existingRemote) !== comparableRemote(repoUrl)) {
          throw new Error(
            `记忆仓库的 remote「${remote}」与配置的 repository 不一致：\n` +
              `  现有：${existingRemote}\n  配置：${repoUrl}\n` +
              '为避免误操作，插件不会自动修改 remote。请核对插件配置，或自行调整 remote 后重试。',
          )
        }
        // Same repository, but the existing remote may still use an older
        // transport (for example HTTPS left over from a previous setup while
        // the user now configured an SSH address). Follow the configured URL.
        if (existingRemote !== repoUrl) {
          await setRemoteUrl(memoryDir, remote, repoUrl)
          this.logger.info(`[memrepo] 已将 remote「${remote}」更新为配置的仓库地址`)
        }
      } else {
        await addRemote(memoryDir, remote, repoUrl)
      }
    }

    await ensureBranch(memoryDir, branch)
    const created = await this.ensureSkeleton()
    await this.rebuildIndex()
    if (created.length > 0) this.logger.info(`[memrepo] 已补齐骨架文件: ${created.join(', ')}`)
    if (repoUrl) {
      await this.sync({ manual: true, initial: true })
    } else {
      this._setState({ state: 'unconfigured', error: null })
    }
    return this.getStatus()
  }

  /**
   * Write skeleton files only where missing; never overwrite user content.
   * @returns {Promise<string[]>} created relative paths
   */
  async ensureSkeleton() {
    const { memoryDir } = this.config
    /** @type {string[]} */
    const created = []
    // Older repos stored the user profile in profile.md. Migrate it once to
    // the Hermes-style bounded USER.md and delete the replaced file: the old
    // copy must not linger in the working tree (git history keeps it).
    const userPath = path.join(memoryDir, 'USER.md')
    const legacyProfilePath = path.join(memoryDir, 'profile.md')
    if (fs.existsSync(legacyProfilePath)) {
      if (!fs.existsSync(userPath)) {
        const legacy = await fsp.readFile(legacyProfilePath, 'utf8')
        const content = legacy.trim()
        if (content.length > this.config.userCharLimit) {
          this.logger.warn(`[memrepo] profile.md 有 ${content.length} 字符，超过 USER.md 上限 ${this.config.userCharLimit}；已迁移，请用 memory 工具精简。`)
        }
        await fsp.writeFile(userPath, content, 'utf8')
        created.push('USER.md')
      }
      await fsp.rm(legacyProfilePath, { force: true })
      this.logger.info('[memrepo] 已迁移并删除旧的 profile.md（画像由 USER.md 接管）')
    }
    // 0.4.1 and earlier stored the skill under skills/shared-memory/.
    // Move it to skills/memrepo/ before filling/refreshing templates.
    const legacySkillPath = path.join(memoryDir, 'skills', 'shared-memory', 'SKILL.md')
    const newSkillPath = path.join(memoryDir, 'skills', 'memrepo', 'SKILL.md')
    if (fs.existsSync(legacySkillPath)) {
      if (!fs.existsSync(newSkillPath)) {
        await fsp.mkdir(path.dirname(newSkillPath), { recursive: true })
        await fsp.rename(legacySkillPath, newSkillPath)
        this.logger.info('[memrepo] 已迁移技能路径：skills/shared-memory → skills/memrepo')
      } else {
        await fsp.rm(legacySkillPath, { force: true })
      }
      try { await fsp.rmdir(path.dirname(legacySkillPath)) } catch { /* not empty or already gone */ }
    }
    for (const [rel, content] of Object.entries(SKELETON_FILES)) {
      const absolute = path.join(memoryDir, ...rel.split('/'))
      if (fs.existsSync(absolute)) continue
      await fsp.mkdir(path.dirname(absolute), { recursive: true })
      await fsp.writeFile(absolute, content, 'utf8')
      created.push(rel)
    }
    // Refresh bundled docs only when unchanged from the old shipped template.
    // A user-edited SKILL.md or README.md is never overwritten.
    for (const [rel, legacyHashes] of Object.entries(LEGACY_TEMPLATE_SHA256)) {
      const absolute = path.join(memoryDir, ...rel.split('/'))
      let current
      try { current = await fsp.readFile(absolute, 'utf8') } catch { continue }
      const normalized = current.replace(/\r\n/g, '\n')
      const digest = crypto.createHash('sha256').update(normalized).digest('hex')
      if (!legacyHashes.includes(digest)) continue
      const next = rel === 'README.md' ? README_MD : SKILL_MD
      if (current !== next) {
        await fsp.writeFile(absolute, next, 'utf8')
        this.logger.info(`[memrepo] 已更新内置模板: ${rel}`)
      }
    }
    for (const dir of SKELETON_DIRS) {
      await fsp.mkdir(path.join(memoryDir, dir), { recursive: true })
    }
    for (const dir of ['memories', 'projects', 'environments']) {
      const absolute = path.join(memoryDir, dir)
      const items = (await fsp.readdir(absolute)).filter((name) => name !== '.DS_Store')
      if (items.length === 0) {
        await fsp.writeFile(path.join(absolute, '.gitkeep'), '')
        created.push(`${dir}/.gitkeep`)
      }
    }
    // Old scheme archived replaced memories in archive/. It is obsolete now
    // (replaced or forgotten memories are deleted); clean up the directory
    // only when it is empty apart from its .gitkeep. Real legacy archives are
    // left untouched so nothing is silently destroyed.
    const legacyArchive = path.join(memoryDir, 'archive')
    try {
      const items = (await fsp.readdir(legacyArchive)).filter((name) => name !== '.DS_Store')
      if (items.every((name) => name === '.gitkeep')) {
        await fsp.rm(path.join(legacyArchive, '.gitkeep'), { force: true })
        await fsp.rmdir(legacyArchive)
        this.logger.info('[memrepo] 已移除不再使用的空 archive/ 目录')
      }
    } catch {
      // no archive dir: expected for current repos
    }
    return created
  }

  // ───────────────────────────── index ─────────────────────────────

  /** Regenerate INDEX.md when the memory set changed. */
  async rebuildIndex() {
    const result = await writeIndex(this.config.memoryDir)
    this._memoryCount = result.entries.length
    this._setState({ memoryCount: result.entries.length, lastIndexAt: new Date().toISOString() })
    return result
  }

  async listEntries() {
    return scanEntries(this.config.memoryDir)
  }

  /** Resolve and validate a detailed-memory path inside memories/ or projects/. */
  _resolveEntryPath(relativePath) {
    const raw = String(relativePath ?? '').replace(/\\/g, '/').replace(/^\/+/, '')
    if (
      !/^(memories|projects)\//.test(raw) ||
      !raw.toLowerCase().endsWith('.md') ||
      raw.split('/').some((part) => part === '' || part === '.' || part === '..') ||
      raw.includes('\0')
    ) {
      throw new Error('无效的记忆路径')
    }
    const absolute = path.resolve(this.config.memoryDir, ...raw.split('/'))
    const root = path.resolve(this.config.memoryDir) + path.sep
    if (!absolute.startsWith(root)) throw new Error('无效的记忆路径')
    return { rel: raw, absolute }
  }

  /**
   * Read one memory note for the viewer/editor.
   * @param {string} relativePath
   */
  async readEntry(relativePath) {
    const { rel: raw, absolute } = this._resolveEntryPath(relativePath)
    let text
    try {
      text = await fsp.readFile(absolute, 'utf8')
    } catch (error) {
      if (error && /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
        throw new Error('记忆文件不存在（可能已被归档或删除）')
      }
      throw error
    }
    const { body } = splitFrontmatter(text)
    const entry = await readEntryFile(this.config.memoryDir, raw)
    return { path: raw, entry, body, raw: text }
  }

  /**
   * Save user edits to a detailed memory file (full Markdown text).
   * `expectedRaw`, when supplied, guards against overwriting changes made in
   * the meantime (e.g. by another device's sync).
   */
  async saveEntry(relativePath, raw, { expectedRaw } = {}) {
    const { rel, absolute } = this._resolveEntryPath(relativePath)
    if (typeof raw !== 'string') throw new Error('记忆内容必须是字符串')
    if (Buffer.byteLength(raw, 'utf8') > 512 * 1024) throw new Error('记忆内容过大（上限 512 KB）')
    let current
    try {
      current = await fsp.readFile(absolute, 'utf8')
    } catch (error) {
      if (error && /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
        throw new Error('记忆文件不存在（可能已被归档或删除）')
      }
      throw error
    }
    if (expectedRaw !== undefined && current !== expectedRaw) {
      throw Object.assign(new Error('记忆文件已在别处更新，请刷新后再试'), { code: 'ESTALE' })
    }
    const temp = `${absolute}.${process.pid}.tmp`
    try {
      await fsp.writeFile(temp, raw, 'utf8')
      await fsp.rename(temp, absolute)
    } catch (error) {
      await fsp.rm(temp, { force: true }).catch(() => {})
      throw error
    }
    await this.rebuildIndex()
    return await this.readEntry(rel)
  }

  /** Delete one detailed memory file after an explicit user confirmation. */
  async deleteEntry(relativePath, { expectedRaw } = {}) {
    const { rel, absolute } = this._resolveEntryPath(relativePath)
    let current
    try {
      current = await fsp.readFile(absolute, 'utf8')
    } catch (error) {
      if (error && /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
        throw new Error('记忆文件不存在（可能已被归档或删除）')
      }
      throw error
    }
    if (expectedRaw !== undefined && current !== expectedRaw) {
      throw Object.assign(new Error('记忆文件已在别处更新，请刷新后再试'), { code: 'ESTALE' })
    }
    await fsp.rm(absolute, { force: true })
    await this.rebuildIndex()
    return { path: rel, deleted: true }
  }

  /**
   * Skill registration payload. Reads SKILL.md from the memory repository
   * when present (so edits in the repo are honoured) and falls back to the
   * bundled template. The actual memoryDir is injected as the first note.
   */
  getSkill() {
    const skillPath = path.join(this.config.memoryDir, 'skills', 'memrepo', 'SKILL.md')
    let text = ''
    try {
      text = fs.readFileSync(skillPath, 'utf8')
    } catch {
      text = SKILL_MD
    }
    const parsed = parseSkillMarkdown(text || SKILL_MD)
    const name = parsed.data.name || SKILL_NAME
    const description = parsed.data.description || SKILL_DESCRIPTION
    const source = this.config.memorySource
    const envLine = source
      ? `当前记忆来源（环境）：\`${source}\`。读取规则：读取 scope 为 global 或包含 env:${source} 的记忆；来自其他环境的专属记忆不要读取。记忆由哪个智能体/渠道写入不限制读取——其他智能体写的全局或当前环境记忆同样要读取。`
      : '当前记忆来源（环境）：未配置。当前只读取全局记忆（scope: global）；环境专属记忆不可用，直到用户在「记忆仓 → 配置」填写记忆来源。'
    const note = `> 本机记忆目录：\`${this.config.memoryDir}\`。下文提到的 \`~/memrepo\` 指这个目录。\n>\n> ${envLine}`
    let body = parsed.body || text || SKILL_MD
    body = body.includes('{{MEMORY_DIR}}') ? body.replaceAll('{{MEMORY_DIR}}', this.config.memoryDir) : body
    const content = /^# .*\n/.test(body) ? body.replace(/^(# .*\n)/, `$1\n${note}\n`) : `${note}\n\n${body}`
    return { name, description, content, path: skillPath }
  }

  // ───────────────────────────── sync ─────────────────────────────

  /**
   * Run (or join) one synchronisation. Never throws: the outcome is reported
   * through the returned status (`state` is ok/error/conflict/unconfigured).
   * @param {{ manual?: boolean, initial?: boolean }} [options]
   */
  sync(options = {}) {
    if (this._syncPromise) return this._syncPromise
    const promise = this._doSync(options)
      .catch((error) => {
        if (error?.name !== 'SyncConflictError') {
          this._setState({ state: 'error', error: this._describeError(error) })
        }
        return this.getStatus()
      })
      .then((status) => ({ ...status, busy: false }))
      .then((status) => {
        try {
          this.options.onSynced?.(status)
        } catch (error) {
          this.logger.warn('[memrepo] onSynced 回调失败:', this._safeMessage(error))
        }
        return status
      })
      .finally(() => {
        this._syncPromise = null
        this._persist()
      })
    this._syncPromise = promise
    return promise
  }

  async _doSync({ manual = false, initial = false } = {}) {
    const { memoryDir, remote, branch } = this.config

    if (!this.config.repository) {
      this._setState({ lastAttemptAt: new Date().toISOString() })
      await this.rebuildIndex()
      this._setState({ state: 'unconfigured', error: null })
      return this.getStatus()
    }

    const paused = this.state.conflictPaused || this.state.state === 'conflict'
    if (paused && !manual && !initial) return this.getStatus()

    this._setState({ lastAttemptAt: new Date().toISOString(), state: 'syncing' })

    const git = await this._makeGit()
    if (!isGitRepo(memoryDir)) throw new Error(`记忆目录不是 Git 仓库：${memoryDir}`)

    const identity = await getIdentity(memoryDir)
    if (this.config.autoCommit && (!identity.name || !identity.email)) {
      throw new GitError(IDENTITY_ERROR)
    }

    if (await rebaseInProgress(git)) {
      // A previous sync stopped on a conflict. Only a manual sync attempts to
      // resume; auto sync stays paused until someone resolves the files.
      if (!manual && !initial) {
        this._setState({ state: 'conflict', conflictPaused: true })
        return this.getStatus()
      }
      await this._resumePendingRebase(git)
    } else {
      await this.rebuildIndex()

      if (this.config.autoCommit) {
        const commit = await commitWhitelist(git, memoryDir)
        if (commit.committed) this._setState({ lastCommit: commit.commit ?? null })
      } else {
        const dirty = await this._hasUncommittedMemoryChanges(git)
        if (dirty) {
          this._setState({
            state: 'error',
            error: 'autoCommit 已关闭，且记忆仓库有未提交改动：请手动提交，或开启 autoCommit 后重试同步。',
          })
          return this.getStatus()
        }
      }

      const hasRemote = await fetchBranch(git, remote, branch)
      if (hasRemote) {
        const divergence = await countDivergence(git, remote, branch)
        this._setState({ ahead: divergence.ahead, behind: divergence.behind })
        if (divergence.behind > 0) {
          if (await this._isLocalOnlySkeleton()) {
            // A previous offline/local-only bootstrap leaves an unrelated
            // init commit with just the empty skeleton. When the remote has
            // real history, adopt it instead of creating a pointless conflict.
            await git.run(['reset', '--hard', `refs/remotes/${remote}/${branch}`])
            this.logger.info('[memrepo] 本地只有空骨架提交，已直接对齐远端分支历史')
          } else {
            try {
              await rebaseOnto(git, `refs/remotes/${remote}/${branch}`)
            } catch (error) {
              const conflicts = await unmergedFiles(git)
              if (conflicts.length === 0) {
                await abortRebase(git)
                throw error
              }
              if (conflicts.every((file) => file === 'INDEX.md')) {
                // INDEX.md is derived: take the upstream side for now, finish
                // the rebase, then regenerate it from the merged memory files.
                await this._resolveIndexOnlyConflicts(git)
              } else {
                this._setState({
                  state: 'conflict',
                  error: `同步冲突，需要人工处理：${conflicts.join(', ')}`,
                  conflictFiles: conflicts,
                  conflictPaused: true,
                })
                throw new SyncConflictError(conflicts)
              }
            }
          }
        }
      }
    }

    // Common tail: the working tree may have changed after a rebase; make
    // sure INDEX.md reflects the merged memories before pushing.
    const index = await this.rebuildIndex()
    if (index.changed && this.config.autoCommit) {
      const commit = await commitWhitelist(git, memoryDir)
      if (commit.committed) this._setState({ lastCommit: commit.commit ?? null })
    }
    if (!this.config.autoCommit) {
      const dirty = await this._hasUncommittedMemoryChanges(git)
      if (dirty) {
        this._setState({
          state: 'error',
          error: 'autoCommit 已关闭，且记忆仓库有未提交改动；未推送本地改动。',
        })
        return this.getStatus()
      }
    }
    await pushBranch(git, remote, branch)

    this._setState({
      state: 'ok',
      error: null,
      conflictFiles: [],
      conflictPaused: false,
      lastSyncAt: new Date().toISOString(),
      ahead: 0,
      behind: 0,
    })
    return this.getStatus()
  }

  /** @param {GitRunner} git */
  async _hasUncommittedMemoryChanges(git) {
    try {
      const { stdout } = await git.run(['status', '--porcelain', '--', ...MEMORY_WHITELIST])
      return stdout.trim().length > 0
    } catch {
      return false
    }
  }

  /**
   * Resolve a rebase conflict that touches only the derived INDEX.md file.
   * @param {GitRunner} git
   */
  async _resolveIndexOnlyConflicts(git) {
    for (let i = 0; i < 10; i += 1) {
      if (!(await rebaseInProgress(git))) return
      const conflicts = await unmergedFiles(git)
      if (conflicts.length === 0) {
        try {
          await continueRebase(git)
        } catch (error) {
          if (!(await rebaseInProgress(git))) throw error
        }
        continue
      }
      if (!conflicts.every((file) => file === 'INDEX.md')) {
        this._setState({
          state: 'conflict',
          error: `同步冲突，需要人工处理：${conflicts.join(', ')}`,
          conflictFiles: conflicts,
          conflictPaused: true,
        })
        throw new SyncConflictError(conflicts)
      }
      await takeUpstreamIndex(git)
      try {
        await continueRebase(git)
      } catch (error) {
        if (!(await rebaseInProgress(git))) throw error
      }
    }
    throw new Error('INDEX.md 冲突自动处理超过重试上限')
  }

  /**
   * Continue a rebase that a previous sync left conflicted. The user (or an
   * agent) may have edited the conflicted files; if conflict markers are gone
   * they are staged and the rebase continues. If markers remain, stay in the
   * conflict state and tell the user which files still need attention.
   * @param {GitRunner} git
   */
  async _resumePendingRebase(git) {
    for (let i = 0; i < 10; i += 1) {
      if (!(await rebaseInProgress(git))) return
      const conflicts = await unmergedFiles(git)
      if (conflicts.length > 0) {
        if (conflicts.every((file) => file === 'INDEX.md')) {
          await takeUpstreamIndex(git)
        } else {
          /** @type {string[]} */
          const unresolved = []
          for (const file of conflicts) {
            if (file !== 'INDEX.md' && await hasConflictMarkers(path.join(this.config.memoryDir, ...file.split('/')))) {
              unresolved.push(file)
            }
          }
          if (unresolved.length > 0) {
            this._setState({
              state: 'conflict',
              error:
                `仍有未解决的冲突：${unresolved.join(', ')}。` +
                '请编辑这些文件（去掉冲突标记并合并成正确内容），然后再点「立即同步」继续。',
              conflictFiles: conflicts,
              conflictPaused: true,
            })
            throw new SyncConflictError(conflicts)
          }
          await stageFiles(git, conflicts)
        }
      }
      try {
        await continueRebase(git)
      } catch (error) {
        if (!(await rebaseInProgress(git))) throw error
        // The next loop iteration inspects whatever conflict appeared next.
      }
    }
    throw new Error('冲突恢复超过重试上限，请手动检查记忆仓库的 rebase 状态')
  }

  // ───────────────────────────── watcher ─────────────────────────────

  /** @returns {string} */
  _computeSignature() {
    const parts = []
    for (const dir of ['memories', 'projects', 'environments']) {
      const root = path.join(this.config.memoryDir, dir)
      const walk = (relative) => {
        let entries
        try {
          entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true })
        } catch {
          return
        }
        for (const entry of entries) {
          if (entry.name.startsWith('.')) continue
          const rel = relative === '' ? entry.name : `${relative}/${entry.name}`
          if (entry.isDirectory()) {
            walk(rel)
          } else if (entry.isFile()) {
            try {
              const stat = fs.statSync(path.join(root, rel))
              parts.push(`${rel}|${stat.size}|${stat.mtimeMs}`)
            } catch {
              // file vanished between readdir and stat
            }
          }
        }
      }
      walk('')
    }
    for (const file of ['USER.md', 'MEMORY.md']) {
      try {
        const stat = fs.statSync(path.join(this.config.memoryDir, file))
        parts.push(`${file}|${stat.size}|${stat.mtimeMs}`)
      } catch {
        // core file does not exist yet
      }
    }
    try {
      const stat = fs.statSync(path.join(this.config.memoryDir, 'skills', 'memrepo', 'SKILL.md'))
      parts.push(`skills/memrepo/SKILL.md|${stat.size}|${stat.mtimeMs}`)
    } catch {
      // skill file does not exist yet
    }
    parts.sort()
    return parts.join('\n')
  }

  startWatching() {
    this.stopWatching()
    this._stopped = false
    const pollMs = this.options.pollIntervalMs ?? 500
    const debounceMs = this.options.debounceMs ?? 500
    this._debounceMs = debounceMs
    this._lastSignature = this._computeSignature()
    if (pollMs > 0) {
      this._pollTimer = setInterval(() => this._checkChanges(), pollMs)
      this._pollTimer.unref?.()
    }
    if (this.config.syncIntervalMs > 0) {
      this._intervalTimer = setInterval(() => {
        this.sync({ manual: false })
      }, this.config.syncIntervalMs)
      this._intervalTimer.unref?.()
    }
  }

  stopWatching() {
    this._stopped = true
    if (this._pollTimer) clearInterval(this._pollTimer)
    if (this._intervalTimer) clearInterval(this._intervalTimer)
    if (this._rebuildTimer) clearTimeout(this._rebuildTimer)
    if (this._syncTimer) clearTimeout(this._syncTimer)
    this._pollTimer = null
    this._intervalTimer = null
    this._rebuildTimer = null
    this._syncTimer = null
  }

  _checkChanges() {
    if (this._checking || this._stopped) return
    this._checking = true
    try {
      const signature = this._computeSignature()
      if (signature !== this._lastSignature) {
        this._lastSignature = signature
        this._scheduleRebuild()
      }
    } finally {
      this._checking = false
    }
  }

  _scheduleRebuild() {
    if (this._rebuildTimer) clearTimeout(this._rebuildTimer)
    this._rebuildTimer = setTimeout(() => {
      this._rebuildTimer = null
      this._handleMemoryChanged().catch((error) => {
        this.logger.warn('[memrepo] 重建索引失败:', this._safeMessage(error))
      })
    }, this._debounceMs)
  }

  async _handleMemoryChanged() {
    if (this.state.conflictPaused || this.state.state === 'conflict') return
    try {
      await this.rebuildIndex()
    } catch (error) {
      this.logger.warn('[memrepo] 重建索引失败:', this._safeMessage(error))
    }
    if (this.config.syncAfterWriteDelayMs > 0 && this.config.repository) {
      this._scheduleSyncAfterWrite()
    }
  }

  _scheduleSyncAfterWrite() {
    if (this._syncTimer) clearTimeout(this._syncTimer)
    this._syncTimer = setTimeout(() => {
      this._syncTimer = null
      this.sync({ manual: false })
    }, this.config.syncAfterWriteDelayMs)
  }

  // ───────────────────────────── lifecycle ─────────────────────────────

  /**
   * Bootstrap (never rejects: failures are recorded in the status) and start
   * watching + timers. Safe to call once per plugin activation.
   */
  async start() {
    try {
      await this.bootstrap()
    } catch (error) {
      const message = this._describeError(error)
      this._setState({ state: 'error', error: message })
      this.logger.error('[memrepo] 初始化失败:', message)
    }
    this.startWatching()
    return this.getStatus()
  }

  stop() {
    this.stopWatching()
  }
}
