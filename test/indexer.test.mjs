import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { makeTemp, writeMemory } from './helpers.mjs'
import { isScopeReadable, parseScopes, scanEntries, writeIndex } from '../lib/indexer.js'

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
    /- \[咖啡偏好\]\(memories\/2026-12-16-coffee\.md\) — 用户喝咖啡偏美式，不加糖。 · `preference` · #生活 #咖啡 · 范围: global · confirmed · 2026-12-16/,
  )
  assert.match(text, /- \[可能喜欢茶\]\(memories\/2026-12-16-weak\.md\) — 推测用户也喜欢茶。 · \`fact\` · #生活 · 范围: global · candidate · 2026-12-16/)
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

test('scope parsing and readability: global + current env are readable, other envs are not; agent/source is irrelevant', async () => {
  assert.deepEqual(parseScopes(undefined), ['global'])
  assert.deepEqual(parseScopes('global'), ['global'])
  assert.deepEqual(parseScopes('*'), ['global'])
  assert.deepEqual(parseScopes('env:tencent-cloud-tokyo'), ['env:tencent-cloud-tokyo'])
  assert.deepEqual(parseScopes('[env:mac-mini, env:tencent-cloud-tokyo]'), ['env:mac-mini', 'env:tencent-cloud-tokyo'])
  assert.deepEqual(parseScopes('[global, env:mac-mini]'), ['global'])
  assert.deepEqual(parseScopes('mac-mini'), ['env:mac-mini'])

  assert.equal(isScopeReadable(['global'], ''), true)
  assert.equal(isScopeReadable(['global'], 'mac-mini'), true)
  assert.equal(isScopeReadable(['env:mac-mini'], 'mac-mini'), true)
  assert.equal(isScopeReadable(['env:mac-mini'], 'tencent-cloud-tokyo'), false)
  assert.equal(isScopeReadable(['env:mac-mini'], ''), false)
  assert.equal(isScopeReadable(['env:mac-mini', 'env:tencent-cloud-tokyo'], 'tencent-cloud-tokyo'), true)

  const root = makeTemp()
  writeMemory(root, 'memories/2026-12-18-global.md', { title: '全局', source: 'dsh@tencent-cloud-tokyo', scope: 'global' })
  writeMemory(root, 'memories/2026-12-18-tokyo.md', { title: '东京专属', source: 'dsh@tencent-cloud-tokyo', scope: 'env:tencent-cloud-tokyo' })
  writeMemory(root, 'memories/2026-12-18-mac.md', { title: 'Mac 专属', source: 'qq', scope: '[env:mac-mini]' })
  const entries = await scanEntries(root)
  const byTitle = Object.fromEntries(entries.map((entry) => [entry.title, entry]))
  assert.deepEqual(byTitle['东京专属'].scopes, ['env:tencent-cloud-tokyo'])
  assert.equal(byTitle['Mac 专属'].scope, 'env:mac-mini')
  assert.equal(isScopeReadable(byTitle['东京专属'].scopes, 'mac-mini'), false)
  assert.equal(isScopeReadable(byTitle['东京专属'].scopes, 'tencent-cloud-tokyo'), true)
  // Different writer agents do not change readability: a Tokyo memory written
  // by one agent is readable from another agent in the same environment.
  assert.equal(isScopeReadable(byTitle['全局'].scopes, 'mac-mini'), true)

  const result = await writeIndex(root)
  const text = fs.readFileSync(result.indexFile, 'utf8')
  assert.match(text, /范围: global/)
  assert.match(text, /范围: env:tencent-cloud-tokyo/)
  assert.match(text, /范围: env:mac-mini/)
  assert.match(text, /source 只是来源记录，不限制跨智能体读取/)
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
