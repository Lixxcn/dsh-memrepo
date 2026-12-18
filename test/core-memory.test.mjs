import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  CORE_LIMIT_DEFAULTS,
  coreCharCount,
  getCoreMemoryStatus,
  getCoreMemoryView,
  parseCoreEntries,
  readCoreEntries,
  readCoreMemoryView,
  renderCoreMemorySnapshot,
  runCoreMemoryTool,
} from '../lib/core-memory.js'

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sm-core-'))
}

test('memory tool adds, patches and removes bounded core entries with § delimiters', () => {
  const dir = tempDir()
  try {
    const limits = { ...CORE_LIMIT_DEFAULTS }
    let result = runCoreMemoryTool(dir, limits, {
      target: 'user',
      operations: [{ action: 'add', content: '用户偏好简洁回答。' }],
    })
    assert.equal(result.success, true)
    assert.equal(result.entry_count, 1)
    assert.match(result.usage, /1,375 chars/)
    assert.equal(fs.readFileSync(path.join(dir, 'USER.md'), 'utf8'), '用户偏好简洁回答。')

    result = runCoreMemoryTool(dir, limits, {
      target: 'user',
      operations: [{ action: 'add', content: '用户使用 macOS。' }],
    })
    assert.equal(result.success, true)
    assert.equal(readCoreEntries(dir, 'user').length, 2)
    assert.equal(
      fs.readFileSync(path.join(dir, 'USER.md'), 'utf8'),
      '用户偏好简洁回答。\n§\n用户使用 macOS。',
    )
    assert.deepEqual(parseCoreEntries('a\n§\nb'), ['a', 'b'])

    result = runCoreMemoryTool(dir, limits, {
      target: 'user',
      operations: [{ action: 'add', content: '用户偏好简洁回答。' }],
    })
    assert.equal(result.success, true)
    assert.equal(readCoreEntries(dir, 'user').length, 2, 'duplicate add changes nothing')

    result = runCoreMemoryTool(dir, limits, {
      target: 'user',
      operations: [{ action: 'patch', old_text: '简洁回答', content: '简短回答' }],
    })
    assert.equal(result.success, true)
    assert.match(fs.readFileSync(path.join(dir, 'USER.md'), 'utf8'), /用户偏好简短回答。/)
    assert.match(fs.readFileSync(path.join(dir, 'USER.md'), 'utf8'), /用户使用 macOS。/)

    result = runCoreMemoryTool(dir, limits, {
      target: 'user',
      operations: [{ action: 'remove', old_text: 'macOS' }],
    })
    assert.equal(result.success, true)
    assert.deepEqual(readCoreEntries(dir, 'user'), ['用户偏好简短回答。'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('over-budget writes are rejected atomically with a consolidation hint', () => {
  const dir = tempDir()
  try {
    const limits = { user: 1375, memory: 10 }
    let result = runCoreMemoryTool(dir, limits, {
      target: 'memory',
      operations: [{ action: 'add', content: '1234567890' }],
    })
    assert.equal(result.success, true)
    const before = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')

    result = runCoreMemoryTool(dir, limits, {
      target: 'memory',
      operations: [{ action: 'add', content: 'x' }],
    })
    assert.equal(result.success, false)
    assert.match(result.error, /4 chars over the limit/)
    assert.deepEqual(result.current_entries, ['1234567890'])
    assert.equal(fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8'), before, 'failed batch is not written')

    result = runCoreMemoryTool(dir, limits, {
      target: 'memory',
      operations: [
        { action: 'patch', old_text: '1234567890', content: 'ABC' },
        { action: 'add', content: 'XYZ' },
      ],
    })
    assert.equal(result.success, true, JSON.stringify(result))
    assert.equal(coreCharCount(readCoreEntries(dir, 'memory')), 9)
    assert.equal(fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8'), 'ABC\n§\nXYZ')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('memory tool rejects ambiguous or missing old_text and the prompt snapshot includes usage', () => {
  const dir = tempDir()
  try {
    const limits = { ...CORE_LIMIT_DEFAULTS }
    runCoreMemoryTool(dir, limits, { target: 'memory', operations: [
      { action: 'add', content: 'alpha apple' },
      { action: 'add', content: 'beta apple' },
    ] })
    const ambiguous = runCoreMemoryTool(dir, limits, {
      target: 'memory', operations: [{ action: 'patch', old_text: 'apple', content: 'pear' }],
    })
    assert.equal(ambiguous.success, false)
    assert.match(ambiguous.error, /matches multiple entries/)
    assert.equal(ambiguous.matches.length, 2)
    readCoreEntries(dir, 'memory')

    const missing = runCoreMemoryTool(dir, limits, { target: 'memory', operations: [{ action: 'remove', old_text: 'nonexistent' }] })
    assert.equal(missing.success, false)
    assert.match(missing.error, /matched no entry/)

    runCoreMemoryTool(dir, limits, { target: 'user', operations: [{ action: 'add', content: '用户偏好简洁回答。' }] })
    const snapshot = renderCoreMemorySnapshot({ memoryDir: dir, userCharLimit: limits.user, memoryCharLimit: limits.memory })
    assert.match(snapshot, /frozen snapshot/)
    assert.match(snapshot, /USER PROFILE \(who the user is\)/)
    assert.match(snapshot, /用户偏好简洁回答。/)
    assert.match(snapshot, /MEMORY \(your personal notes\)/)
    assert.match(snapshot, /— \d+\/2,200 chars/)
    assert.match(snapshot, /INDEX\.md/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('readCoreMemoryView returns raw text, parsed entries and live usage without modifying files', () => {
  const dir = tempDir()
  try {
    const empty = readCoreMemoryView(dir, 'memory', 2200)
    assert.equal(empty.file, 'MEMORY.md')
    assert.equal(empty.raw, '')
    assert.deepEqual(empty.entries, [])
    assert.equal(empty.usage.chars, 0)
    assert.equal(fs.existsSync(path.join(dir, 'MEMORY.md')), false, 'reading must not create the file')

    fs.writeFileSync(path.join(dir, 'USER.md'), '用户偏好简洁回答。\n§\n用户使用 macOS。', 'utf8')
    const view = readCoreMemoryView(dir, 'user', 1375)
    assert.equal(view.file, 'USER.md')
    assert.deepEqual(view.entries, ['用户偏好简洁回答。', '用户使用 macOS。'])
    assert.equal(view.raw, '用户偏好简洁回答。\n§\n用户使用 macOS。')
    assert.equal(view.usage.chars, view.raw.length)
    assert.equal(view.usage.limit, 1375)
    assert.equal(fs.readFileSync(path.join(dir, 'USER.md'), 'utf8'), view.raw)
    assert.throws(() => readCoreMemoryView(dir, 'other', 100), /unknown core memory target/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('environment target writes environments/<memorySource>/MEMORY.md and snapshot only includes the current environment', () => {
  const dir = tempDir()
  try {
    const limits = { ...CORE_LIMIT_DEFAULTS }
    const noSource = runCoreMemoryTool(dir, limits, {
      target: 'environment',
      operations: [{ action: 'add', content: '本机路径 /opt/mac-only' }],
    })
    assert.equal(noSource.success, false)
    assert.match(noSource.error, /memorySource/)

    const mac = runCoreMemoryTool(dir, limits, {
      target: 'environment',
      operations: [{ action: 'add', content: '本机路径 /opt/mac-only' }],
    }, { memorySource: 'mac-mini' })
    assert.equal(mac.success, true, JSON.stringify(mac))
    assert.equal(fs.readFileSync(path.join(dir, 'environments', 'mac-mini', 'MEMORY.md'), 'utf8'), '本机路径 /opt/mac-only')

    const tokyo = runCoreMemoryTool(dir, limits, {
      target: 'environment',
      operations: [{ action: 'add', content: '东京服务器 systemd 服务 dsh-web' }],
    }, { memorySource: 'tencent-cloud-tokyo' })
    assert.equal(tokyo.success, true, JSON.stringify(tokyo))
    runCoreMemoryTool(dir, limits, { target: 'memory', operations: [{ action: 'add', content: '全局约定：回答简洁。' }] })
    runCoreMemoryTool(dir, limits, { target: 'user', operations: [{ action: 'add', content: '用户是 Lixx。' }] })

    const snapMac = renderCoreMemorySnapshot({ memoryDir: dir, userCharLimit: 1375, memoryCharLimit: 2200, memorySource: 'mac-mini' })
    assert.match(snapMac, /Current memory source \(environment\): `mac-mini`/)
    assert.match(snapMac, /ENVIRONMENT MEMORY \(mac-mini\)/)
    assert.match(snapMac, /本机路径 \/opt\/mac-only/)
    assert.match(snapMac, /全局约定：回答简洁。/)
    assert.doesNotMatch(snapMac, /东京服务器 systemd/)
    assert.match(snapMac, /never on which agent\/author wrote it|never on which agent\/author|READ SCOPE RULES/)
    assert.match(snapMac, /scope `env:<id>`/)

    const snapNone = renderCoreMemorySnapshot({ memoryDir: dir, userCharLimit: 1375, memoryCharLimit: 2200, memorySource: '' })
    assert.match(snapNone, /memory source \(environment\): not configured/)
    assert.doesNotMatch(snapNone, /mac-only|东京服务器/)
    assert.match(snapNone, /全局约定：回答简洁。/)

    const status = getCoreMemoryStatus(dir, limits, 'mac-mini')
    assert.equal(status.environment.entryCount, 1)
    assert.equal(status.environment.chars, '本机路径 /opt/mac-only'.length)
    const view = getCoreMemoryView(dir, limits, 'mac-mini')
    assert.equal(view.environment.file, 'environments/mac-mini/MEMORY.md')
    assert.deepEqual(view.environment.entries, ['本机路径 /opt/mac-only'])
    assert.equal(getCoreMemoryView(dir, limits, '').environment, undefined)

    const patched = runCoreMemoryTool(dir, limits, {
      target: 'environment',
      operations: [{ action: 'patch', old_text: '/opt/mac-only', content: '/opt/mac' }],
    }, { memorySource: 'mac-mini' })
    assert.equal(patched.success, true, JSON.stringify(patched))
    assert.equal(fs.readFileSync(path.join(dir, 'environments', 'mac-mini', 'MEMORY.md'), 'utf8'), '本机路径 /opt/mac')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
