import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { makeTemp, writeMemory } from './helpers.mjs'
import { scanEntries, writeIndex } from '../lib/indexer.js'

test('scanEntries lists memories and projects, newest first, excluding superseded and README', async () => {
  const root = makeTemp()
  writeMemory(root, 'memories/2026-12-16-coffee.md', {
    title: '咖啡偏好',
    summary: '用户喝咖啡偏美式，不加糖。',
    type: 'preference',
    tags: ['生活', '咖啡'],
  })
  writeMemory(root, 'memories/2026-12-10-job.md', {
    title: '新工作',
    summary: '用户 12 月入职新公司。',
    updated: '2026-12-10',
  })
  writeMemory(root, 'memories/2026-01-01-old.md', {
    title: '旧记忆',
    status: 'superseded',
    updated: '2026-01-01',
  })
  writeMemory(root, 'projects/project-x.md', {
    title: '项目 X',
    summary: '项目 X 的背景。',
    type: 'project',
    updated: '2026-12-15',
  })
  fs.writeFileSync(`${root}/memories/README.md`, '# readme\n')
  fs.writeFileSync(`${root}/memories/.gitkeep`, '')

  const entries = await scanEntries(root)
  assert.deepEqual(entries.map((e) => e.path), [
    'memories/2026-12-16-coffee.md',
    'projects/project-x.md',
    'memories/2026-12-10-job.md',
  ])
  const coffee = entries[0]
  assert.equal(coffee.title, '咖啡偏好')
  assert.equal(coffee.summary, '用户喝咖啡偏美式，不加糖。')
  assert.equal(coffee.type, 'preference')
  assert.equal(coffee.status, 'confirmed')
  assert.deepEqual(coffee.tags, ['生活', '咖啡'])
  assert.equal(coffee.dir, 'memories')
})

test('a note without frontmatter still lists with its filename as fallback title', async () => {
  const root = makeTemp()
  fs.mkdirSync(`${root}/memories`, { recursive: true })
  fs.writeFileSync(`${root}/memories/2026-12-01-plain-note.md`, 'just a plain note\n')
  const entries = await scanEntries(root)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].title, 'plain note')
  assert.equal(entries[0].status, 'confirmed')
})

test('writeIndex renders the documented line format and is stable across calls', async () => {
  const root = makeTemp()
  writeMemory(root, 'memories/2026-12-16-coffee.md', {
    title: '咖啡偏好',
    summary: '用户喝咖啡偏美式，不加糖。',
    type: 'preference',
    tags: ['生活', '咖啡'],
    updated: '2026-12-16',
  })
  writeMemory(root, 'memories/2026-12-16-weak.md', {
    title: '可能喜欢茶',
    summary: '推测用户也喜欢茶。',
    status: 'candidate',
    tags: ['生活'],
    updated: '2026-12-16',
  })

  const first = await writeIndex(root, { now: new Date('2026-12-17T00:00:00Z') })
  assert.equal(first.changed, true)
  assert.equal(first.entries.length, 2)
  const text = fs.readFileSync(`${root}/INDEX.md`, 'utf8')
  assert.match(text, /# 共享记忆索引/)
  assert.match(text, /共 2 条记忆/)
  assert.match(
    text,
    /- \[咖啡偏好\]\(memories\/2026-12-16-coffee\.md\) — 用户喝咖啡偏美式，不加糖。 · `preference` · #生活 #咖啡 · confirmed · 2026-12-16/,
  )
  assert.match(text, /- \[可能喜欢茶\]\(memories\/2026-12-16-weak\.md\) — 推测用户也喜欢茶。 · \`fact\` · #生活 · candidate · 2026-12-16/)
  assert.doesNotMatch(text, /生成于/)

  const second = await writeIndex(root, { now: new Date('2026-12-18T00:00:00Z') })
  assert.equal(second.changed, false, 'content must not churn just because time passed')
})

test('writeIndex drops missing folders gracefully and reports zero entries', async () => {
  const root = makeTemp()
  fs.mkdirSync(`${root}/memories`, { recursive: true })
  const result = await writeIndex(root)
  assert.equal(result.entries.length, 0)
  const text = fs.readFileSync(`${root}/INDEX.md`, 'utf8')
  assert.match(text, /_（暂无）_/)
})

test('summary falls back to title when missing', async () => {
  const root = makeTemp()
  fs.mkdirSync(`${root}/memories`, { recursive: true })
  fs.writeFileSync(
    `${root}/memories/2026-12-16-title-only.md`,
    '---\ntitle: 只有标题\ntype: fact\nupdated: 2026-12-16\n---\n\n正文\n',
  )
  const entries = await scanEntries(root)
  assert.equal(entries[0].summary, '只有标题')
})
