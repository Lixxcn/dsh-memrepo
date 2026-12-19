/**
 * Git plumbing for the memrepo sync plugin.
 *
 * Everything goes through the system `git` binary (the plugin never imports a
 * git library). Authentication uses either the user's normal git credentials
 * (ssh key, credential helper) or a token resolved from DSH's credentials
 * service. A token is handed to git through a temporary credential helper that
 * reads it from an environment variable, so it never appears in argv, remote
 * URLs, or error messages.
 */

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * Files and folders the plugin is allowed to commit (design §8.2).
 * `profile.md` and `archive` are legacy paths kept here so their one-time
 * migration cleanup (deleting the replaced old files) can be committed.
 */
export const MEMORY_WHITELIST = ['README.md', 'USER.md', 'MEMORY.md', 'profile.md', 'INDEX.md', 'memories', 'projects', 'environments', 'archive', 'skills']

/** @typedef {{ stdout: string, stderr: string }} GitOutput */

export class GitError extends Error {
  /**
   * @param {string} message
   * @param {Partial<{ code: number | string | null, killed: boolean, signal: NodeJS.Signals | null, stdout: string, stderr: string }>} [info]
   */
  constructor(message, info = {}) {
    super(message)
    this.name = 'GitError'
    this.code = info.code ?? null
    this.killed = info.killed ?? false
    this.signal = info.signal ?? null
    this.stdout = info.stdout ?? ''
    this.stderr = info.stderr ?? ''
  }
}

/** @param {string} value */
export function expandHome(value) {
  const raw = String(value ?? '')
  if (raw === '~') return os.homedir()
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(os.homedir(), raw.slice(2))
  return raw
}

/**
 * Turn the configured repository value into a URL/path git understands.
 * `owner/repo` is shorthand for a GitHub HTTPS URL. Anything that already
 * looks like a URL or a local path is passed through unchanged.
 * @param {unknown} input
 * @returns {string | null}
 */
export function repositoryUrl(input) {
  const raw = String(input ?? '').trim()
  if (raw === '') return null
  if (/^[\w.-]+\/[\w.-]+$/.test(raw)) return `https://github.com/${raw}.git`
  return raw
}

/**
 * A canonical, lowercase form used only to compare the configured repository
 * with the existing `remote` URL. It never rewrites a remote.
 * @param {unknown} input
 * @returns {string}
 */
export function comparableRemote(input) {
  let value = String(input ?? '').trim()
  if (value === '') return ''
  // scp-like syntax: git@github.com:owner/repo.git
  if (!/^[A-Za-z][\w+.-]*:\/\//.test(value) && !/^[A-Za-z]:[\\/]/.test(value)) {
    const scp = /^(?:[\w.-]+@)?([\w.-]+):(.+)$/.exec(value)
    if (scp) {
      const host = scp[1].toLowerCase()
      const repoPath = scp[2].replace(/^\/+/, '').replace(/\.git$/i, '').replace(/\/+$/, '').toLowerCase()
      return `${host}/${repoPath}`
    }
  }
  if (/^(?:https?|ssh|git):\/\//i.test(value)) {
    try {
      const url = new URL(value)
      return `${url.hostname.toLowerCase()}${url.pathname}`.replace(/\.git$/i, '').replace(/\/+$/, '').toLowerCase()
    } catch {
      return value.toLowerCase()
    }
  }
  if (value.startsWith('file://')) {
    try {
      value = decodeURIComponent(new URL(value).pathname)
    } catch {
      // keep the original string
    }
  }
  return path
    .resolve(expandHome(value))
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .toLowerCase()
}

/**
 * Run a git command (no shell). Rejects with GitError on a non-zero exit.
 * @param {string[]} args
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, timeoutMs?: number }} [options]
 * @returns {Promise<GitOutput>}
 */
export function runGit(args, options = {}) {
  const { cwd = process.cwd(), env = process.env, timeoutMs = 60000 } = options
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, env, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true, encoding: 'utf8' },
      (error, stdout, stderr) => {
        const out = String(stdout ?? '')
        const err = String(stderr ?? '')
        if (error) {
          const detail = (err.trim() || out.trim() || error.message || 'git failed')
            .split('\n')
            .slice(0, 8)
            .join('\n')
          const display = args
            .slice(0, 4)
            .map((arg) => (String(arg).length > 80 ? `${String(arg).slice(0, 77)}…` : String(arg)))
            .join(' ')
          reject(new GitError(`git ${display} 失败：${detail}`, {
            code: /** @type {any} */ (error).code ?? null,
            killed: Boolean(/** @type {any} */ (error).killed),
            signal: /** @type {any} */ (error).signal ?? null,
            stdout: out,
            stderr: err,
          }))
          return
        }
        resolve({ stdout: out.trim(), stderr: err.trim() })
      },
    )
  })
}

/**
 * A git runner bound to one working directory and optional token.
 * The token is passed to git via an env var read by a credential helper.
 */
export class GitRunner {
  /**
   * @param {{ cwd: string, token?: string | undefined, timeoutMs?: number, env?: NodeJS.ProcessEnv }} options
   */
  constructor(options) {
    this.cwd = options.cwd
    this.token = options.token || undefined
    this.timeoutMs = options.timeoutMs ?? 60000
    this.baseEnv = options.env ?? process.env
  }

  /**
   * @param {string[]} args
   * @param {{ cwd?: string, env?: NodeJS.ProcessEnv }} [options]
   */
  async run(args, options = {}) {
    /** @type {string[]} */
    let fullArgs = args
    const env = {
      ...this.baseEnv,
      ...(options.env ?? {}),
      GIT_TERMINAL_PROMPT: '0',
      GIT_EDITOR: 'true',
      GIT_SEQUENCE_EDITOR: 'true',
    }
    if (this.token) {
      // `credential.helper=` (empty) clears the configured helpers for this
      // one invocation; the second entry is a shell-function helper that reads
      // the token from the environment. Token never appears in argv.
      fullArgs = [
        '-c', 'credential.helper=',
        '-c', 'credential.helper=!f() { echo username=x-access-token; echo "password=$MEMREPO_GIT_TOKEN"; }; f',
        ...args,
      ]
      env.MEMREPO_GIT_TOKEN = this.token
    }
    return runGit(fullArgs, { cwd: options.cwd ?? this.cwd, env, timeoutMs: this.timeoutMs })
  }

  /** @param {string} dir */
  withCwd(dir) {
    return new GitRunner({ cwd: dir, token: this.token, timeoutMs: this.timeoutMs, env: this.baseEnv })
  }
}

/** @param {string} dir */
export function isGitRepo(dir) {
  try {
    return fs.existsSync(path.join(dir, '.git'))
  } catch {
    return false
  }
}

/** @returns {Promise<string>} */
export async function gitVersion() {
  const { stdout } = await runGit(['--version'], { timeoutMs: 10000 })
  return stdout
}

/**
 * Clone a repository into `dir` (which must not exist).
 * @param {string} url
 * @param {string} dir
 * @param {{ token?: string, timeoutMs?: number }} [options]
 */
export async function cloneRepository(url, dir, options = {}) {
  const parent = path.dirname(dir)
  await fsp.mkdir(parent, { recursive: true })
  const git = new GitRunner({ cwd: parent, token: options.token, timeoutMs: options.timeoutMs })
  await git.run(['clone', '--quiet', url, dir])
}

/**
 * Initialise a new git repository at `dir`.
 * @param {string} dir
 * @param {string} branch
 * @param {{ token?: string, timeoutMs?: number }} [options]
 */
export async function initRepository(dir, branch, options = {}) {
  await fsp.mkdir(dir, { recursive: true })
  const git = new GitRunner({ cwd: dir, token: options.token, timeoutMs: options.timeoutMs })
  try {
    await git.run(['init', '--quiet', '-b', branch])
  } catch {
    await git.run(['init', '--quiet'])
    await git.run(['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
  }
}

/**
 * @param {string} dir
 * @param {string} remote
 * @returns {Promise<string | null>}
 */
export async function getRemoteUrl(dir, remote) {
  try {
    const { stdout } = await runGit(['remote', 'get-url', remote], { cwd: dir })
    return stdout.trim() || null
  } catch {
    return null
  }
}

/**
 * @param {string} dir
 * @param {string} remote
 * @param {string} url
 */
export async function addRemote(dir, remote, url) {
  await runGit(['remote', 'add', remote, url], { cwd: dir })
}

/**
 * Point an existing remote at a new URL (same repository, different spelling
 * or transport such as HTTPS → SSH).
 * @param {string} dir
 * @param {string} remote
 * @param {string} url
 */
export async function setRemoteUrl(dir, remote, url) {
  await runGit(['remote', 'set-url', remote, url], { cwd: dir })
}

/**
 * Short name of the currently checked-out branch, or '' for a detached HEAD.
 * @param {string} dir
 */
export async function currentBranch(dir) {
  try {
    const { stdout } = await runGit(['symbolic-ref', '--short', '-q', 'HEAD'], { cwd: dir })
    return stdout.trim()
  } catch {
    return ''
  }
}

/**
 * @param {string} dir
 * @param {string} ref
 */
export async function refExists(dir, ref) {
  try {
    await runGit(['rev-parse', '--verify', '--quiet', ref], { cwd: dir })
    return true
  } catch {
    return false
  }
}

/**
 * Make sure `branch` is checked out. When the repository has commits and the
 * branch exists neither locally nor on `origin`, fail with a clear error
 * instead of silently inventing a branch. An empty repository gets the branch
 * created.
 * @param {string} dir
 * @param {string} branch
 */
export async function ensureBranch(dir, branch) {
  const current = await currentBranch(dir)
  if (current === branch) return
  const local = await refExists(dir, `refs/heads/${branch}`)
  const remote = await refExists(dir, `refs/remotes/origin/${branch}`)
  if (local || remote) {
    await runGit(['checkout', '--quiet', branch], { cwd: dir })
    return
  }
  const hasHead = await refExists(dir, 'HEAD')
  if (hasHead) {
    throw new GitError(`分支「${branch}」在本地和远端都不存在，请检查插件配置的 branch。`)
  }
  await runGit(['checkout', '--quiet', '-b', branch], { cwd: dir })
}

/**
 * @param {string} dir
 * @returns {Promise<{ name: string, email: string }>}
 */
export async function getIdentity(dir) {
  const name = await runGit(['config', 'user.name'], { cwd: dir }).then((r) => r.stdout.trim()).catch(() => '')
  const email = await runGit(['config', 'user.email'], { cwd: dir }).then((r) => r.stdout.trim()).catch(() => '')
  return { name, email }
}

export const IDENTITY_ERROR =
  '未配置 git 身份：请先运行 `git config --global user.name "你的名字"` 和 ' +
  '`git config --global user.email "you@example.com"`，然后重试同步。'

/**
 * Stage only whitelisted memory paths and commit them when something changed.
 * @param {GitRunner} git
 * @param {string} dir
 * @returns {Promise<{ committed: boolean, commit?: string, files?: string[] }>}
 */
export async function commitWhitelist(git, dir) {
  const existing = MEMORY_WHITELIST.filter((rel) => fs.existsSync(path.join(dir, rel)))
  // Also include whitelisted files that are tracked but deleted from the
  // working tree (e.g. the old profile.md after migration), so `git add -A`
  // stages their removal instead of silently leaving the deletion behind.
  const tracked = (await git.run(['ls-files', '-z', '--', ...MEMORY_WHITELIST])).stdout
    .split('\0')
    .filter(Boolean)
  const pathspec = [...new Set([...existing, ...tracked])]
  if (pathspec.length === 0) return { committed: false }
  await git.run(['add', '-A', '--', ...pathspec])
  const { stdout } = await git.run(['diff', '--cached', '--name-only'])
  const files = stdout.split('\n').map((line) => line.trim()).filter(Boolean)
  if (files.length === 0) return { committed: false }
  const identity = await getIdentity(dir)
  if (!identity.name || !identity.email) throw new GitError(IDENTITY_ERROR)
  await git.run(['commit', '--quiet', '-m', `memory: sync ${new Date().toISOString()}`])
  const sha = await git.run(['rev-parse', '--short', 'HEAD']).then((r) => r.stdout.trim()).catch(() => '')
  return { committed: true, commit: sha, files }
}

/**
 * Fetch the configured branch into the remote-tracking ref.
 * @param {GitRunner} git
 * @param {string} remote
 * @param {string} branch
 * @returns {Promise<boolean>} false when the remote branch does not exist (e.g. empty repo)
 */
export async function fetchBranch(git, remote, branch) {
  const refspec = `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`
  try {
    await git.run(['fetch', '--quiet', remote, refspec])
  } catch (error) {
    if (error instanceof GitError && /could(?:n't| not) find remote ref|no such remote ref|unable to find remote ref/i.test(`${error.stderr}\n${error.message}`)) {
      return false
    }
    throw error
  }
  const dir = git.cwd
  return refExists(dir, `refs/remotes/${remote}/${branch}`)
}

/**
 * @param {GitRunner} git
 * @param {string} remote
 * @param {string} branch
 * @returns {Promise<{ ahead: number, behind: number }>}
 */
export async function countDivergence(git, remote, branch) {
  const { stdout } = await git.run(['rev-list', '--left-right', '--count', `refs/remotes/${remote}/${branch}...HEAD`])
  const [behind = '0', ahead = '0'] = stdout.split(/\s+/)
  return { ahead: Number(ahead) || 0, behind: Number(behind) || 0 }
}

/** @param {GitRunner} git @param {string} upstream */
export async function rebaseOnto(git, upstream) {
  await git.run(['rebase', '--quiet', upstream])
}

/** @param {GitRunner} git */
export async function abortRebase(git) {
  try {
    await git.run(['rebase', '--abort'])
  } catch {
    // nothing to abort
  }
}

/** @param {GitRunner} git @returns {Promise<string[]>} paths relative to work tree */
export async function unmergedFiles(git) {
  try {
    const { stdout } = await git.run(['diff', '--name-only', '--diff-filter=U'])
    return stdout.split('\n').map((line) => line.trim()).filter(Boolean)
  } catch {
    return []
  }
}

/** @param {GitRunner} git */
export async function rebaseInProgress(git) {
  try {
    const { stdout } = await git.run(['rev-parse', '--git-path', 'rebase-merge'])
    const rebaseMerge = path.resolve(git.cwd, stdout.trim())
    if (fs.existsSync(rebaseMerge)) return true
    const { stdout: s2 } = await git.run(['rev-parse', '--git-path', 'rebase-apply'])
    return fs.existsSync(path.resolve(git.cwd, s2.trim()))
  } catch {
    return false
  }
}

/** @param {GitRunner} git @param {string[]} files */
export async function stageFiles(git, files) {
  if (files.length === 0) return
  await git.run(['add', '--', ...files])
}

/** @param {GitRunner} git */
export async function continueRebase(git) {
  try {
    await git.run(['rebase', '--continue'])
  } catch (error) {
    const text = `${error?.stderr ?? ''}\n${error?.message ?? ''}`
    // A commit that became empty after conflict resolution must be skipped,
    // otherwise `rebase --continue` stops with "No changes".
    if (/No changes|did you forget to use .?git add|nothing to commit/i.test(text)) {
      await git.run(['rebase', '--skip'])
      return
    }
    throw error
  }
}

/** @param {GitRunner} git @param {string} remote @param {string} branch */
export async function pushBranch(git, remote, branch) {
  await git.run(['push', '--quiet', remote, `HEAD:refs/heads/${branch}`])
}

/**
 * Restore INDEX.md to the upstream side while a rebase is conflicted.
 * Used only for the derived INDEX.md file; content notes are never overwritten.
 * @param {GitRunner} git
 */
export async function takeUpstreamIndex(git) {
  await git.run(['checkout', '--ours', '--', 'INDEX.md'])
  await git.run(['add', '--', 'INDEX.md'])
}

/**
 * Whether a file still contains classic merge-conflict markers.
 * @param {string} file
 */
export async function hasConflictMarkers(file) {
  try {
    const text = await fsp.readFile(file, 'utf8')
    return /^(<{7}|={7}|>{7})( |\r?$)/m.test(text)
  } catch {
    return false
  }
}
