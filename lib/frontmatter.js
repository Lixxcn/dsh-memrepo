/**
 * Minimal, dependency-free frontmatter reader for shared-memory notes.
 *
 * Memory notes are plain Markdown with a small YAML frontmatter block:
 *
 *   ---
 *   title: 咖啡偏好
 *   summary: 用户喝咖啡偏美式，不加糖。
 *   type: preference
 *   status: confirmed
 *   created: 2026-12-16
 *   updated: 2026-12-16
 *   source: qq
 *   tags: [生活, 咖啡]
 *   ---
 *
 * Only the subset documented by the shared-memory design is supported:
 * `key: scalar`, `key: [a, b]` and a block list (`key:` followed by `- item`
 * lines). Nested objects are not part of the memory format and are ignored.
 */

const FM_OPEN = /^---\s*$/
const FM_CLOSE = /^---\s*$/

/** @param {string} text */
export function stripBom(text) {
  return typeof text === 'string' && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/**
 * Split a Markdown document into its frontmatter data and body.
 * @param {string} text
 * @returns {{ data: Record<string, string | string[]>, body: string, hasFrontmatter: boolean }}
 */
export function splitFrontmatter(text) {
  const source = stripBom(typeof text === 'string' ? text : '')
  const lines = source.split(/\r?\n/)
  if (lines.length === 0 || !FM_OPEN.test(lines[0])) {
    return { data: {}, body: source, hasFrontmatter: false }
  }
  let end = -1
  for (let i = 1; i < lines.length; i += 1) {
    if (FM_CLOSE.test(lines[i])) {
      end = i
      break
    }
  }
  if (end === -1) return { data: {}, body: source, hasFrontmatter: false }
  const raw = lines.slice(1, end).join('\n')
  const body = lines.slice(end + 1).join('\n').replace(/^\n/, '')
  return { data: parseFrontmatter(raw), body, hasFrontmatter: true }
}

/**
 * Parse the YAML subset used by memory notes.
 * @param {string} source
 * @returns {Record<string, string | string[]>}
 */
export function parseFrontmatter(source) {
  /** @type {Record<string, string | string[]>} */
  const data = {}
  /** @type {string | null} */
  let pendingListKey = null
  for (const rawLine of String(source ?? '').split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, '')
    if (line.trim() === '' || line.trim().startsWith('#')) continue

    const item = /^\s*-\s*(.*)$/.exec(line)
    if (item && pendingListKey !== null) {
      const list = Array.isArray(data[pendingListKey]) ? data[pendingListKey] : []
      list.push(parseScalar(item[1]))
      data[pendingListKey] = list
      continue
    }

    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line)
    if (!pair) continue
    const [, key, rawValue] = pair
    pendingListKey = null
    const value = rawValue.trim()
    if (value === '') {
      data[key] = []
      pendingListKey = key
      continue
    }
    if (/^\[.*\]$/.test(value)) {
      data[key] = parseInlineArray(value)
      continue
    }
    data[key] = parseScalar(value)
  }
  return data
}

/** @param {string} raw */
function stripInlineComment(raw) {
  const quote = raw[0]
  if (quote === '"' || quote === "'") {
    // Find the closing quote of the same kind, respecting backslash escapes.
    for (let i = 1; i < raw.length; i += 1) {
      if (quote === '"' && raw[i] === '\\') {
        i += 1
        continue
      }
      if (raw[i] === quote) {
        if (quote === "'" && raw[i + 1] === "'") {
          i += 1
          continue
        }
        return raw.slice(0, i + 1)
      }
    }
    return raw
  }
  const hash = raw.search(/\s#/)
  return hash === -1 ? raw : raw.slice(0, hash)
}

/** @param {string} raw */
function parseScalar(raw) {
  const value = stripInlineComment(raw.trim()).trim()
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value)
    } catch {
      return value.slice(1, -1)
    }
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'")
  }
  return value
}

/** @param {string} value */
function parseInlineArray(value) {
  const inner = value.trim().slice(1, -1)
  /** @type {string[]} */
  const result = []
  let current = ''
  let quote = ''
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]
    if (quote !== '') {
      current += ch
      if (ch === '\\' && quote === '"' && i + 1 < inner.length) {
        current += inner[i + 1]
        i += 1
      } else if (ch === quote) {
        quote = ''
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === ',') {
      const parsed = parseScalar(current.trim())
      if (parsed !== '') result.push(parsed)
      current = ''
      continue
    }
    current += ch
  }
  const last = parseScalar(current.trim())
  if (last !== '') result.push(last)
  return result
}

/**
 * Normalise a metadata field that the index expects to be a list of tags.
 * @param {unknown} value
 * @returns {string[]}
 */
export function asTags(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean)
  if (typeof value === 'string' && value.trim() !== '') {
    return value
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map((v) => v.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean)
  }
  return []
}

/** @param {unknown} value */
export function asString(value, fallback = '') {
  if (value === undefined || value === null) return fallback
  if (Array.isArray(value)) return value.join(', ')
  return String(value)
}
