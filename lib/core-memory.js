/**
 * Bounded core memory, modelled on Hermes Agent's MEMORY.md / USER.md design.
 *
 * Two small stores are loaded into the model's system prompt at session start:
 *   - USER.md   (target 'user'): who the user is, preferences, style
 *   - MEMORY.md (target 'memory'): environment facts, conventions, lessons
 * Entries are separated by a line containing only the section sign. The size
 * budget is a hard cap: writes are rejected instead of silently evicting text.
 * The agent edits them with the `memory` tool; ordinary long-tail notes stay
 * in memories/ and projects/ (searched through INDEX.md).
 */

import fs from 'node:fs'
import path from 'node:path'

export const CORE_DELIMITER = '\n§\n'
export const CORE_TARGETS = ['user', 'memory']
export const CORE_FILES = { user: 'USER.md', memory: 'MEMORY.md' }
export const CORE_TITLES = {
  user: 'USER PROFILE (who the user is)',
  memory: 'MEMORY (your personal notes)',
}
export const CORE_LIMIT_DEFAULTS = { user: 1375, memory: 2200 }
const BLOCK_RULE = '═'.repeat(46)

function validTarget(target) {
  return CORE_TARGETS.includes(target)
}

export function parseCoreEntries(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '')
  if (raw.trim() === '') return []
  return raw
    .split(/\r?\n\s*§\s*\r?\n/)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

export function serializeCoreEntries(entries) {
  return entries.join(CORE_DELIMITER)
}

export function coreCharCount(entries) {
  return serializeCoreEntries(entries).length
}

export function coreUsage(entries, limit) {
  const chars = coreCharCount(entries)
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0
  const percent = safeLimit > 0 ? Math.min(100, Math.floor((chars / safeLimit) * 100)) : 0
  return {
    chars,
    limit: safeLimit,
    entryCount: entries.length,
    percent,
    text: `${percent}% — ${chars.toLocaleString('en-US')}/${safeLimit.toLocaleString('en-US')} chars`,
  }
}

export function readCoreEntries(memoryDir, target) {
  if (!validTarget(target)) throw new Error(`unknown core memory target: ${target}`)
  const absolute = path.join(memoryDir, CORE_FILES[target])
  try {
    return parseCoreEntries(fs.readFileSync(absolute, 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
}

export function getCoreMemoryStatus(memoryDir, limits = CORE_LIMIT_DEFAULTS) {
  const out = {}
  for (const target of CORE_TARGETS) {
    const entries = readCoreEntries(memoryDir, target)
    out[target] = coreUsage(entries, limits[target])
  }
  return out
}

/**
 * Read one core store for the read-only viewer: usage, parsed entries and
 * the raw file text. Missing files read as empty; never writes anything.
 */
export function readCoreMemoryView(memoryDir, target, limit) {
  if (!validTarget(target)) throw new Error(`unknown core memory target: ${target}`)
  const file = CORE_FILES[target]
  const absolute = path.join(memoryDir, file)
  let raw = ''
  try {
    raw = fs.readFileSync(absolute, 'utf8')
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error
  }
  const entries = parseCoreEntries(raw)
  const safeLimit = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : CORE_LIMIT_DEFAULTS[target]
  return {
    target,
    file,
    title: CORE_TITLES[target],
    usage: coreUsage(entries, safeLimit),
    entries,
    raw,
  }
}

/** Both core stores for the read-only viewer. */
export function getCoreMemoryView(memoryDir, limits = CORE_LIMIT_DEFAULTS) {
  const out = {}
  for (const target of CORE_TARGETS) {
    out[target] = readCoreMemoryView(memoryDir, target, limits[target])
  }
  return out
}

function coreBlock(target, entries, limit) {
  const usage = coreUsage(entries, limit)
  const body = entries.length > 0 ? entries.join(CORE_DELIMITER) : '(no entries yet)'
  return [
    BLOCK_RULE,
    `${CORE_TITLES[target]} [${usage.text}]`,
    BLOCK_RULE,
    body,
  ].join('\n')
}

/**
 * Text for the system-prompt section. Callers freeze this per Session so the
 * prompt-cache prefix is stable while a session is live (Hermes' snapshot rule).
 */
export function renderCoreMemorySnapshot({ memoryDir, userCharLimit, memoryCharLimit }) {
  const limits = { user: userCharLimit, memory: memoryCharLimit }
  const user = readCoreEntries(memoryDir, 'user')
  const memory = readCoreEntries(memoryDir, 'memory')
  return [
    '## Shared memory core — frozen snapshot',
    'These are your compact, always-on core notes. Use the `memory` tool (target `user` or `memory`) to add, patch, or remove entries — do not edit USER.md or MEMORY.md directly. This snapshot is fixed for the current session; saved changes appear at the next new session. For detailed notes, read ' + '`' + path.join(memoryDir, 'INDEX.md') + '`' + ' first and open only the relevant 1–3 files.',
    '',
    coreBlock('user', user, limits.user),
    '',
    coreBlock('memory', memory, limits.memory),
  ].join('\n')
}

function normalizeForMatch(text) {
  return String(text)
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u201F]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function matchEntries(entries, oldText) {
  const exact = entries.findIndex((entry) => entry === oldText)
  if (exact !== -1) return { index: exact }
  const direct = entries.map((entry, i) => (entry.includes(oldText) ? i : -1)).filter((i) => i !== -1)
  if (direct.length === 1) return { index: direct[0] }
  if (direct.length > 1) return { ambiguous: direct.map((i) => entries[i]) }
  const needle = normalizeForMatch(oldText)
  if (needle === '') return { index: -1 }
  const folded = entries.map((entry, i) => (normalizeForMatch(entry).includes(needle) ? i : -1)).filter((i) => i !== -1)
  if (folded.length === 1) return { index: folded[0] }
  if (folded.length > 1) return { ambiguous: folded.map((i) => entries[i]) }
  return { index: -1 }
}

function hasDelimiter(content) {
  return content.split(/\r?\n/).some((line) => line.trim() === '§')
}

function failure(message, extra = {}) {
  return { success: false, error: message, ...extra }
}

function writeCoreEntries(memoryDir, target, entries) {
  const absolute = path.join(memoryDir, CORE_FILES[target])
  fs.mkdirSync(path.dirname(absolute), { recursive: true })
  const temp = `${absolute}.${process.pid}.tmp`
  try {
    fs.writeFileSync(temp, serializeCoreEntries(entries), 'utf8')
    fs.renameSync(temp, absolute)
  } catch (error) {
    try { fs.rmSync(temp, { force: true }) } catch {}
    throw error
  }
}

/**
 * Validate and apply one atomic batch of core-memory operations.
 * `limits` is { user, memory }. Returns a JSON-safe result for the model.
 */
export function runCoreMemoryTool(memoryDir, limits, input) {
  const args = input && typeof input === 'object' ? input : {}
  const target = args.target
  if (!validTarget(target)) return failure('target must be "user" or "memory".')
  const limit = limits && Number.isFinite(Number(limits[target])) ? Number(limits[target]) : CORE_LIMIT_DEFAULTS[target]
  let operations = args.operations
  if (!Array.isArray(operations) && typeof args.action === 'string') {
    operations = [{ action: args.action, content: args.content, old_text: args.old_text }]
  }
  if (!Array.isArray(operations) || operations.length === 0) {
    return failure('Missing required parameter: operations[] — a list of {action, content?, old_text?}; a single change is a one-item list.')
  }

  const before = readCoreEntries(memoryDir, target)
  const entries = before.slice()
  const messages = []
  let added = 0, patched = 0, removed = 0, duplicates = 0

  for (let index = 0; index < operations.length; index += 1) {
    const op = operations[index]
    const prefix = `Operation ${index + 1}: `
    if (!op || typeof op !== 'object') return failure(prefix + 'must be an object with action add/patch/remove.')
    const action = op.action
    if (action === 'add') {
      const content = typeof op.content === 'string' ? op.content.trim() : ''
      if (!content) return failure(prefix + 'add requires non-empty content.')
      if (hasDelimiter(content)) return failure(prefix + 'content must not contain a line with only §.')
      if (entries.some((entry) => normalizeForMatch(entry) === normalizeForMatch(content))) {
        duplicates += 1
        messages.push('duplicate entry ignored')
        continue
      }
      entries.push(content)
      added += 1
      messages.push('added')
    } else if (action === 'patch' || action === 'remove') {
      const oldText = typeof op.old_text === 'string' ? op.old_text : ''
      if (!oldText.trim()) return failure(prefix + `${action} needs old_text: a short unique substring of one entry.`)
      const matched = matchEntries(entries, oldText)
      if (matched.ambiguous) {
        return failure(prefix + 'old_text matches multiple entries. Use a longer substring from ONE entry.', { matches: matched.ambiguous })
      }
      if (matched.index === -1) {
        return failure(prefix + 'old_text matched no entry. Read the current entries and use a verbatim substring.', { current_entries: before })
      }
      const position = matched.index
      if (action === 'remove') {
        entries.splice(position, 1)
        removed += 1
        messages.push('removed')
        continue
      }
      const content = typeof op.content === 'string' ? op.content.trim() : ''
      if (!content) return failure(prefix + 'patch requires non-empty content (use remove to delete an entry).')
      if (hasDelimiter(content)) return failure(prefix + 'content must not contain a line with only §.')
      const entry = entries[position]
      const occurrences = entry.split(oldText).length - 1
      if (occurrences === 0) return failure(prefix + 'old_text is not an exact span of the matched entry. Copy old_text verbatim from current_entries.', { current_entries: before })
      if (occurrences > 1) return failure(prefix + 'old_text occurs more than once in that entry; include more surrounding text.')
      const next = entry.replace(oldText, content).trim()
      if (!next) return failure(prefix + 'patch would make the entry empty; use remove instead.')
      entries[position] = next
      patched += 1
      messages.push('patched')
    } else if (action === 'replace') {
      return failure(prefix + 'replace is not available; use patch (old_text is the exact span to change).')
    } else {
      return failure(prefix + 'unknown action. Use add, patch or remove.')
    }
  }

  const beforeUsage = coreUsage(before, limit)
  const afterChars = coreCharCount(entries)
  if (afterChars > limit) {
    const over = afterChars - limit
    return failure(
      `Memory (${target}) would be ${afterChars}/${limit} chars — ${over} chars over the limit. No changes were written. ` +
      'Retry as ONE operations batch that removes or shortens stale entries from current_entries and adds the new content together; the limit is checked on the final result.',
      { usage: beforeUsage.text, current_entries: before },
    )
  }

  if (serializeCoreEntries(entries) !== serializeCoreEntries(before)) {
    try {
      writeCoreEntries(memoryDir, target, entries)
    } catch (error) {
      return failure(`Failed to write ${CORE_FILES[target]}: ${error?.message ?? error}`)
    }
  }

  const after = coreUsage(entries, limit)
  const summary = [
    added ? `added ${added}` : '',
    patched ? `patched ${patched}` : '',
    removed ? `removed ${removed}` : '',
    duplicates ? `${duplicates} duplicate ignored` : '',
  ].filter(Boolean).join(', ') || 'no changes'
  return {
    success: true,
    done: true,
    target,
    usage: after.text,
    entry_count: entries.length,
    message: `${summary}${messages.length ? '' : ''}`,
    note: 'Saved. This update is complete — do not repeat it. The system-prompt snapshot refreshes at the next new session; this response shows the live state.',
  }
}
