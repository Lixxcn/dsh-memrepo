/**
 * Bounded core memory, modelled on Hermes Agent's MEMORY.md / USER.md design.
 *
 * Core stores loaded into the model's system prompt as a frozen snapshot:
 *   - USER.md   (target 'user'): who the user is, preferences, style — global
 *   - MEMORY.md (target 'memory'): cross-environment conventions and lessons — global
 *   - environments/<memorySource>/MEMORY.md (target 'environment'):
 *     notes that apply only to one deployment/environment; loaded only when
 *     the plugin's configured memorySource matches that environment.
 * Entries are separated by a line containing only the section sign. The size
 * budget is a hard cap: writes are rejected instead of silently evicting text.
 * The agent edits them with the `memory` tool; ordinary long-tail notes stay
 * in memories/ and projects/ (searched through INDEX.md, scoped by frontmatter).
 */

import fs from 'node:fs'
import path from 'node:path'

export const CORE_DELIMITER = '\n§\n'
export const CORE_TARGETS = ['user', 'memory']
export const CORE_VIEW_TARGETS = ['user', 'memory', 'environment']
export const ENVIRONMENT_TARGET = 'environment'
export const CORE_FILES = { user: 'USER.md', memory: 'MEMORY.md' }
export const CORE_TITLES = {
  user: 'USER PROFILE (who the user is)',
  memory: 'MEMORY (your personal notes)',
  environment: 'ENVIRONMENT MEMORY (notes for the current environment)',
}
export const CORE_LIMIT_DEFAULTS = { user: 1375, memory: 2200, environment: 2200 }
export const MEMORY_SOURCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const BLOCK_RULE = '═'.repeat(46)

export function normalizeMemorySource(value) {
  return String(value ?? '').trim()
}

export function isValidMemorySource(value) {
  return MEMORY_SOURCE_PATTERN.test(normalizeMemorySource(value))
}

function validTarget(target) {
  return CORE_VIEW_TARGETS.includes(target)
}

export function coreFileFor(memoryDir, target, memorySource = '') {
  if (target === 'user' || target === 'memory') {
    const rel = CORE_FILES[target]
    return { rel, abs: path.join(memoryDir, rel) }
  }
  if (target === ENVIRONMENT_TARGET) {
    const source = normalizeMemorySource(memorySource)
    if (!isValidMemorySource(source)) {
      throw new Error('memorySource is not configured or invalid: set it in Shared memory → Configuration')
    }
    const rel = `environments/${source}/MEMORY.md`
    return { rel, abs: path.join(memoryDir, 'environments', source, 'MEMORY.md') }
  }
  throw new Error(`unknown core memory target: ${target}`)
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

export function readCoreEntries(memoryDir, target, memorySource = '') {
  if (!validTarget(target)) throw new Error(`unknown core memory target: ${target}`)
  if (target === ENVIRONMENT_TARGET && !isValidMemorySource(memorySource)) return []
  const { abs } = coreFileFor(memoryDir, target, memorySource)
  try {
    return parseCoreEntries(fs.readFileSync(abs, 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
}

export function getCoreMemoryStatus(memoryDir, limits = CORE_LIMIT_DEFAULTS, memorySource = '') {
  const out = {}
  for (const target of CORE_TARGETS) {
    const entries = readCoreEntries(memoryDir, target)
    out[target] = coreUsage(entries, limits[target])
  }
  if (isValidMemorySource(memorySource)) {
    const entries = readCoreEntries(memoryDir, ENVIRONMENT_TARGET, memorySource)
    const limit = Number.isFinite(Number(limits.environment)) && Number(limits.environment) > 0
      ? Number(limits.environment)
      : (Number.isFinite(Number(limits.memory)) ? Number(limits.memory) : CORE_LIMIT_DEFAULTS.environment)
    out.environment = coreUsage(entries, limit)
  }
  return out
}

/**
 * Read one core store for the viewer: usage, parsed entries and the raw file
 * text. Missing files read as empty; never writes anything.
 */
export function readCoreMemoryView(memoryDir, target, limit, memorySource = '') {
  if (!validTarget(target)) throw new Error(`unknown core memory target: ${target}`)
  if (target === ENVIRONMENT_TARGET && !isValidMemorySource(memorySource)) {
    throw new Error('memorySource is not configured or invalid')
  }
  const { rel, abs } = coreFileFor(memoryDir, target, memorySource)
  let raw = ''
  try {
    raw = fs.readFileSync(abs, 'utf8')
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error
  }
  const entries = parseCoreEntries(raw)
  const fallbackLimit = target === ENVIRONMENT_TARGET ? CORE_LIMIT_DEFAULTS.environment : CORE_LIMIT_DEFAULTS[target]
  const safeLimit = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : fallbackLimit
  return {
    target,
    file: rel,
    title: CORE_TITLES[target],
    usage: coreUsage(entries, safeLimit),
    entries,
    raw,
  }
}

/** Core stores for the viewer; includes the current environment store when configured. */
export function getCoreMemoryView(memoryDir, limits = CORE_LIMIT_DEFAULTS, memorySource = '') {
  const out = {}
  for (const target of CORE_TARGETS) {
    out[target] = readCoreMemoryView(memoryDir, target, limits[target])
  }
  if (isValidMemorySource(memorySource)) {
    const limit = Number.isFinite(Number(limits.environment)) && Number(limits.environment) > 0
      ? Number(limits.environment)
      : limits.memory
    out.environment = readCoreMemoryView(memoryDir, ENVIRONMENT_TARGET, limit, memorySource)
  }
  return out
}

function coreBlock(target, entries, limit, memorySource = '') {
  const usage = coreUsage(entries, limit)
  const body = entries.length > 0 ? entries.join(CORE_DELIMITER) : '(no entries yet)'
  const title = target === ENVIRONMENT_TARGET
    ? `ENVIRONMENT MEMORY (${memorySource})`
    : CORE_TITLES[target]
  return [
    BLOCK_RULE,
    `${title} [${usage.text}]`,
    BLOCK_RULE,
    body,
  ].join('\n')
}

/**
 * Text for the system-prompt section. Callers freeze this per Session so the
 * prompt-cache prefix is stable while a session is live (Hermes' snapshot rule).
 */
export function renderCoreMemorySnapshot({ memoryDir, userCharLimit, memoryCharLimit, memorySource = '' }) {
  const source = normalizeMemorySource(memorySource)
  const validSource = isValidMemorySource(source)
  const envLimit = Number.isFinite(Number(memoryCharLimit)) && Number(memoryCharLimit) > 0
    ? Number(memoryCharLimit)
    : CORE_LIMIT_DEFAULTS.environment
  const limits = { user: userCharLimit, memory: memoryCharLimit, environment: envLimit }
  const user = readCoreEntries(memoryDir, 'user')
  const memory = readCoreEntries(memoryDir, 'memory')
  const envNote = validSource
    ? `Current memory source (environment): \`${source}\`. Environment-specific memories scoped to \`env:${source}\` are yours to read/use; memories scoped only to other environments must not be used.`
    : 'Current memory source (environment): not configured. Only global memories are in scope; environment-specific memories cannot be selected until the user sets 记忆来源 in the shared-memory plugin settings.'
  const lines = [
    '## Shared memory core — frozen snapshot',
    'These are your compact, always-on core notes. Proactively save durable high-signal facts with the `memory` tool even when the user did not say "remember" — stable identity/preferences, standing rules, long-term decisions, and explicit corrections about how to work with the user. Do not wait for an explicit request. Never put inferred traits into core: put uncertain inferences only in detailed `candidate` memories. Use the `memory` tool (target `user` or `memory` for global notes' + (validSource ? ', `environment` for notes about this environment' : '') + ') to add, patch, or remove entries — do not edit these files directly. This snapshot is fixed for the current session; saved changes appear at the next new session.',
    envNote,
    'READ SCOPE RULES: memory readability depends ONLY on scope, never on which agent or channel wrote it. Always read global memories (USER.md, MEMORY.md, detailed memories with scope global). Read environment-specific memories only when their scope includes this environment (scope `env:<id>` matching the current memory source). Do NOT read or apply memories scoped only to other environments. Memories written by other agents are readable under the same rule — do not filter by agent or channel.',
    'DETAILED MEMORIES: read `' + path.join(memoryDir, 'INDEX.md') + '` first; each line shows its scope. Open only 1–3 relevant files whose scope is in scope. WRITING: global facts go to user/memory targets or detailed memories with `scope: global`; environment-specific facts (host, local paths, services on this machine, local tool setup) MUST go to the `environment` target or a detailed memory with `scope: [env:<current>]` — never into global USER.md/MEMORY.md.',
    '',
    coreBlock('user', user, limits.user),
    '',
    coreBlock('memory', memory, limits.memory),
  ]
  if (validSource) {
    const environment = readCoreEntries(memoryDir, ENVIRONMENT_TARGET, source)
    lines.push('', coreBlock(ENVIRONMENT_TARGET, environment, limits.environment, source))
  }
  return lines.join('\n')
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

function writeCoreEntries(memoryDir, target, entries, memorySource = '') {
  const { abs } = coreFileFor(memoryDir, target, memorySource)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const temp = `${abs}.${process.pid}.tmp`
  try {
    fs.writeFileSync(temp, serializeCoreEntries(entries), 'utf8')
    fs.renameSync(temp, abs)
  } catch (error) {
    try { fs.rmSync(temp, { force: true }) } catch {}
    throw error
  }
}

/**
 * Validate and apply one atomic batch of core-memory operations.
 * `limits` is { user, memory, environment? }. Returns a JSON-safe result.
 * `options.memorySource` enables the `environment` target.
 */
export function runCoreMemoryTool(memoryDir, limits, input, options = {}) {
  const args = input && typeof input === 'object' ? input : {}
  const target = args.target
  const memorySource = normalizeMemorySource(options.memorySource)
  if (target === ENVIRONMENT_TARGET) {
    if (!isValidMemorySource(memorySource)) {
      return failure('target "environment" requires the plugin\'s 记忆来源 (memorySource) to be configured first (共享记忆 → 配置).')
    }
  } else if (!CORE_TARGETS.includes(target)) {
    return failure('target must be "user", "memory", or "environment".')
  }
  const fallbackLimit = target === ENVIRONMENT_TARGET
    ? (limits && Number.isFinite(Number(limits.memory)) ? Number(limits.memory) : CORE_LIMIT_DEFAULTS.environment)
    : CORE_LIMIT_DEFAULTS[target]
  const limit = limits && Number.isFinite(Number(limits[target])) ? Number(limits[target]) : fallbackLimit
  let operations = args.operations
  if (!Array.isArray(operations) && typeof args.action === 'string') {
    operations = [{ action: args.action, content: args.content, old_text: args.old_text }]
  }
  if (!Array.isArray(operations) || operations.length === 0) {
    return failure('Missing required parameter: operations[] — a list of {action, content?, old_text?}; a single change is a one-item list.')
  }

  const before = readCoreEntries(memoryDir, target, memorySource)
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
      writeCoreEntries(memoryDir, target, entries, memorySource)
    } catch (error) {
      return failure(`Failed to write ${target === ENVIRONMENT_TARGET ? `environments/${memorySource}/MEMORY.md` : CORE_FILES[target]}: ${error?.message ?? error}`)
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
    message: summary,
    note: 'Saved. This update is complete — do not repeat it. The system-prompt snapshot refreshes at the next new session; this response shows the live state.',
  }
}
