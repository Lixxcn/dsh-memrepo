import assert from 'node:assert/strict'
import test from 'node:test'
import { asTags, parseFrontmatter, splitFrontmatter } from '../lib/frontmatter.js'

test('splitFrontmatter parses quoted values, inline arrays and comments', () => {
  const text = [
    '---',
    'title: "咖啡: 偏好"',
    'summary: 用户喝咖啡偏美式，不加糖。 # 注释',
    'type: preference',
    'status: confirmed',
    'created: 2026-12-16',
    'tags: [生活, "咖啡, 茶"]',
    'confidence: high',
    '---',
    '',
    '正文第一行。',
    '',
  ].join('\n')
  const { data, body, hasFrontmatter } = splitFrontmatter(text)
  assert.equal(hasFrontmatter, true)
  assert.equal(data.title, '咖啡: 偏好')
  assert.equal(data.summary, '用户喝咖啡偏美式，不加糖。')
  assert.deepEqual(data.tags, ['生活', '咖啡, 茶'])
  assert.equal(data.confidence, 'high')
  assert.equal(body, '正文第一行。\n')
})

test('parseFrontmatter supports block lists and single quotes', () => {
  const data = parseFrontmatter([
    'title: 单引号',
    "note: 'it''s fine'",
    'tags:',
    '  - 生活',
    '  - 咖啡',
    'empty:',
  ].join('\n'))
  assert.equal(data.note, "it's fine")
  assert.deepEqual(data.tags, ['生活', '咖啡'])
  assert.deepEqual(data.empty, [])
})

test('splitFrontmatter returns the whole document when there is no valid frontmatter', () => {
  const plain = splitFrontmatter('# 普通标题\n\n正文')
  assert.equal(plain.hasFrontmatter, false)
  assert.equal(plain.body, '# 普通标题\n\n正文')
  assert.deepEqual(plain.data, {})

  const unclosed = splitFrontmatter('---\ntitle: x\n正文')
  assert.equal(unclosed.hasFrontmatter, false)
  assert.equal(unclosed.body, '---\ntitle: x\n正文')
})

test('splitFrontmatter tolerates BOM and CRLF', () => {
  const { data, body } = splitFrontmatter('\uFEFF---\r\ntitle: CRLF\r\n---\r\n\r\nhello\r\n')
  assert.equal(data.title, 'CRLF')
  assert.equal(body.trim(), 'hello')
})

test('asTags normalises arrays and comma strings; asString stringifies values', () => {
  assert.deepEqual(asTags(['a', ' b ']), ['a', 'b'])
  assert.deepEqual(asTags('[a, b, c]'), ['a', 'b', 'c'])
  assert.deepEqual(asTags(undefined), [])
  assert.equal(String(asTags('x, y')), 'x,y')
  assert.equal(String(asTags(['x', 'y'])), 'x,y')
})
