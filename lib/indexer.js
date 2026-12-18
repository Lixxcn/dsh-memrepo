/**
 * INDEX.md generation for the shared memory repository.
 *
 * INDEX.md is a derived file: one line per active memory (title, relative
 * path, summary, type, tags, status, date). It is regenerated from the
 * frontmatter of `memories/` and `projects/`; files carry legacy statuses
 * (`superseded` / `archived`) are tolerated and skipped, though current memory
 * edits delete replaced or forgotten files instead of archiving them. The
 * agent reads INDEX.md first and then opens only the matched notes.
 */

import fsp from 'node:fs/promises'
import path from 'node:path'
import { asString, asTags, splitFrontmatter } from './frontmatter.js'

export const INDEX_FILE = 'INDEX.md'
export const INDEXED_DIRS = ['memories', 'projects']

/** File extensions included when scanning memory folders. */
const NOTE_EXT = '.md'

/**
 * @typedef {object} MemoryEntry
 * @property {string} path        relative to the memory repository root, POSIX separators
 * @property {string} title
 * @property {string} summary
 * @property {string} type
 * @property {string} status
 * @property {string} created
 * @property {string} updated
 * @property {string} source
 * @property {string} confidence
 * @property {string[]} tags
 * @property {string} dir
 * @property {string[]} scopes
 * @property {string} scope
 */

/**
 * Normalise a detailed memory's `scope` frontmatter. Missing scope means the
 * legacy default `global`. Accepts `global`, `env:<id>`, or a list of those.
 * @param {unknown} value
 * @returns {string[]}
 */
export function parseScopes(value) {
  const tokens = asTags(value)
  if (tokens.length === 0) return ['global']
  const out = []
  for (const token of tokens) {
    const text = token.trim()
    if (!text) continue
    if (text === '*' || text.toLowerCase() === 'global') out.push('global')
    else if (text.startsWith('env:')) out.push(text)
    else out.push(`env:${text}`)
  }
  if (out.length === 0) return ['global']
  if (out.includes('global')) return ['global']
  return [...new Set(out)]
}

/**
 * Whether a detailed memory with `scopes` may be read in the environment
 * identified by `memorySource`. Agent/source authorship is deliberately not
 * part of this check.
 * @param {string[]} scopes
 * @param {string} memorySource
 */
export function isScopeReadable(scopes, memorySource) {
  const source = String(memorySource ?? '').trim()
  return scopes.includes('global') || (source !== '' && scopes.includes(`env:${source}`))
}

/** @param {string} p */
const toPosix = (p) => p.split(path.sep).join('/')

/**
 * Collect Markdown files under a folder, recursively, ignoring dotfiles and
 * README.md (README files are documentation, not memories).
 * @param {string} root
 * @param {string} relative
 * @returns {Promise<string[]>} paths relative to the memory root, POSIX style
 */
async function collectMarkdown(root, relative) {
  const absolute = path.join(root, relative)
  /** @type {import('node:fs').Dirent[]} */
  let entries
  try {
    entries = await fsp.readdir(absolute, { withFileTypes: true })
  } catch (error) {
    if (error && /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return []
    throw error
  }
  /** @type {string[]} */
  const out = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const rel = `${relative}/${entry.name}`
    if (entry.isDirectory()) {
      out.push(...await collectMarkdown(root, rel))
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(NOTE_EXT) && entry.name.toLowerCase() !== 'readme.md') {
      out.push(toPosix(rel))
    }
  }
  return out
}

/**
 * Parse one note file into a MemoryEntry.
 * @param {string} root memory repository root
 * @param {string} relPosix relative path, POSIX separators
 * @returns {Promise<MemoryEntry>}
 */
export async function readEntryFile(root, relPosix) {
  const absolute = path.join(root, ...relPosix.split('/'))
  let text = ''
  let stat
  try {
    text = await fsp.readFile(absolute, 'utf8')
    stat = await fsp.stat(absolute)
  } catch (error) {
    if (error && /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
      text = ''
    } else {
      throw error
    }
  }
  const { data } = splitFrontmatter(text)
  const fallbackTitle = path.posix
    .basename(relPosix, path.posix.extname(relPosix))
    .replace(/^\d{4}-\d{2}-\d{2}[-_]?/, '')
    .replace(/[-_]+/g, ' ')
    .trim() || path.posix.basename(relPosix)
  const mtimeDate = stat ? stat.mtime.toISOString().slice(0, 10) : ''
  const created = asString(data.created) || mtimeDate
  const updated = asString(data.updated) || created
  const title = asString(data.title) || fallbackTitle
  const summary = (asString(data.summary) || title).replace(/\s+/g, ' ').trim()
  const dir = relPosix.split('/')[0]
  const scopes = parseScopes(data.scope)
  return {
    path: relPosix,
    title: title.replace(/\s+/g, ' ').trim(),
    summary,
    type: asString(data.type).trim(),
    status: asString(data.status, 'confirmed').trim() || 'confirmed',
    created,
    updated,
    source: asString(data.source).trim(),
    confidence: asString(data.confidence).trim(),
    tags: asTags(data.tags),
    dir,
    scopes,
    scope: scopes.join(', '),
  }
}

/**
 * Scan `memories/` and `projects/` and return active entries, newest first.
 * Entries with legacy statuses `superseded` / `archived` are skipped.
 * @param {string} memoryDir
 * @returns {Promise<MemoryEntry[]>}
 */
export async function scanEntries(memoryDir) {
  /** @type {MemoryEntry[]} */
  const entries = []
  for (const dir of INDEXED_DIRS) {
    const files = await collectMarkdown(memoryDir, dir)
    for (const rel of files) {
      try {
        const entry = await readEntryFile(memoryDir, rel)
        if (entry.status === 'superseded' || entry.status === 'archived') continue
        entries.push(entry)
      } catch {
        // A malformed or unreadable note must not break the whole index.
      }
    }
  }
  entries.sort((a, b) => {
    const da = a.updated || a.created || ''
    const db = b.updated || b.created || ''
    if (da !== db) return da < db ? 1 : -1
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0
  })
  return entries
}

/** @param {string} value */
function escapeLinkText(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]').replace(/\r?\n/g, ' ')
}

/** @param {string} value */
function escapeCell(value) {
  return String(value).replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Render INDEX.md from the scanned entries.
 * Format of one line (see design §4.2):
 *   - [标题](path) — 摘要 · `type` · #tag #tag · status · 日期
 * @param {MemoryEntry[]} entries
 * @param {Date} [now]
 * @returns {string}
 */
export function renderIndex(entries, now = new Date()) {
  const lines = []
  lines.push('# 共享记忆索引')
  lines.push('')
  lines.push('> 自动生成，请勿手动编辑（由 shared-memory 插件维护）。')
  lines.push(`> 共 ${entries.length} 条记忆`)
  lines.push('> 核心记忆 USER.md / MEMORY.md 会随会话自动加载；本索引只列详细记忆。')
  lines.push('> 读取规则：只读 scope 为 global 或包含当前环境 env:<当前环境> 的条目；其他环境的专属记忆不要读取。source 只是来源记录，不限制跨智能体读取。')
  lines.push('')
  lines.push('使用方式：先读本索引，只打开命中的 1–3 个文件；索引没有命中时，再在 `memories/` 和 `projects/` 中按关键词搜索。')
  lines.push('')
  for (const dir of INDEXED_DIRS) {
    const list = entries.filter((entry) => entry.dir === dir)
    lines.push(`## ${dir === 'memories' ? '记忆（memories）' : '项目（projects）'}`)
    lines.push('')
    if (list.length === 0) {
      lines.push('_（暂无）_')
      lines.push('')
      continue
    }
    for (const entry of list) {
      const parts = []
      if (entry.summary) parts.push(escapeCell(entry.summary))
      if (entry.type) parts.push(`\`${entry.type}\``)
      if (entry.tags.length > 0) parts.push(entry.tags.map((tag) => `#${tag}`).join(' '))
      parts.push(`范围: ${entry.scope}`)
      parts.push(entry.status)
      if (entry.updated) parts.push(entry.updated)
      lines.push(`- [${escapeLinkText(entry.title)}](${entry.path}) — ${parts.join(' · ')}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

/**
 * Regenerate INDEX.md for a memory repository.
 * The file is only written when its content actually changes, so the watcher
 * and git status stay quiet.
 * @param {string} memoryDir
 * @param {{ now?: Date }} [options]
 * @returns {Promise<{ changed: boolean, entries: MemoryEntry[], content: string, indexFile: string }>}
 */
export async function writeIndex(memoryDir, options = {}) {
  const entries = await scanEntries(memoryDir)
  const content = renderIndex(entries, options.now ?? new Date())
  const indexFile = path.join(memoryDir, INDEX_FILE)
  let previous = null
  try {
    previous = await fsp.readFile(indexFile, 'utf8')
  } catch (error) {
    if (!error || /** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error
  }
  let changed = false
  if (previous !== content) {
    await fsp.mkdir(memoryDir, { recursive: true })
    await fsp.writeFile(indexFile, content, 'utf8')
    changed = true
  }
  return { changed, entries, content, indexFile }
}
