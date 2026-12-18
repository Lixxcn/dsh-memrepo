import assert from 'node:assert/strict'
import test from 'node:test'
import { COMMAND_HELP, formatSharedMemoryStatus, handleSharedMemoryCommand } from '../lib/command.js'

const baseStatus = {
  state: 'ok',
  repository: 'Lixxcn/shared-memory',
  branch: 'main',
  memoryDir: '/Users/x/shared-memory',
  lastSyncAt: '2026-12-16T23:00:00.000Z',
  memoryCount: 3,
  ahead: 0,
  behind: 0,
  conflictPaused: false,
  conflictFiles: [],
  error: null,
  memorySource: 'mac-mini',
  coreMemory: {
    user: { chars: 65, limit: 1375, entryCount: 1, percent: 4 },
    memory: { chars: 0, limit: 2200, entryCount: 0, percent: 0 },
    environment: { chars: 12, limit: 2200, entryCount: 2, percent: 0 },
  },
}

test('formatSharedMemoryStatus reports the essential fields', () => {
  const text = formatSharedMemoryStatus(baseStatus)
  assert.match(text, /共享记忆：已同步/)
  assert.match(text, /仓库：Lixxcn\/shared-memory（分支 main）/)
  assert.match(text, /本地目录：\/Users\/x\/shared-memory/)
  assert.match(text, /详细记忆条数：3/)
  assert.match(text, /核心记忆：USER\.md 65\/1375 字符（1 条）· MEMORY\.md 0\/2200 字符（0 条）/)
  assert.match(text, /记忆来源（环境）：mac-mini/)
  assert.match(text, /环境记忆（mac-mini）：12\/2200 字符（2 条）/)
  assert.match(text, /最后同步：/)
})

test('formatSharedMemoryStatus handles unconfigured, conflict and divergent states', () => {
  const unconfigured = formatSharedMemoryStatus({ ...baseStatus, state: 'unconfigured', repository: '', lastSyncAt: null, memoryCount: 0 })
  assert.match(unconfigured, /未配置仓库（仅本地）/)
  assert.match(unconfigured, /仓库：（未配置，仅本地）/)
  assert.match(unconfigured, /最后同步：从未/)

  const conflict = formatSharedMemoryStatus({
    ...baseStatus,
    state: 'conflict',
    error: '同步冲突，需要人工处理：memories/a.md',
    conflictPaused: true,
    conflictFiles: ['memories/a.md'],
    ahead: 2,
    behind: 1,
  })
  assert.match(conflict, /存在冲突/)
  assert.match(conflict, /冲突文件：memories\/a\.md/)
  assert.match(conflict, /领先 2 个提交 \/ 落后 1 个提交/)
  assert.match(conflict, /\/shared-memory sync/)
})

function fakeCore(status) {
  const calls = []
  return {
    calls,
    getStatus: () => status,
    sync: async (options) => {
      calls.push(options)
      return status
    },
  }
}

test('the command handler dispatches status / sync / help / unknown', async () => {
  const core = fakeCore(baseStatus)

  const help = await handleSharedMemoryCommand(core, { rawInput: '' })
  assert.equal(help.kind, 'success')
  assert.equal(help.text, COMMAND_HELP)

  const status = await handleSharedMemoryCommand(core, { rawInput: 'status' })
  assert.equal(status.kind, 'success')
  assert.match(status.text, /共享记忆：已同步/)
  assert.equal(core.calls.length, 0)

  const sync = await handleSharedMemoryCommand(core, { rawInput: ' sync ' })
  assert.equal(sync.kind, 'success')
  assert.match(sync.text, /同步完成/)
  assert.deepEqual(core.calls, [{ manual: true }])

  const unknown = await handleSharedMemoryCommand(core, { rawInput: 'frobnicate' })
  assert.equal(unknown.kind, 'error')
  assert.match(unknown.text, /未知子命令/)
})

test('the command handler reports sync errors and unconfigured status in words', async () => {
  const errorCore = fakeCore({ ...baseStatus, state: 'error', error: '网络不可用' })
  const failed = await handleSharedMemoryCommand(errorCore, { rawInput: 'sync' })
  assert.equal(failed.kind, 'error')
  assert.match(failed.text, /同步未完成/)
  assert.match(failed.text, /网络不可用/)

  const localCore = fakeCore({ ...baseStatus, state: 'unconfigured', repository: '', memoryCount: 0 })
  const local = await handleSharedMemoryCommand(localCore, { rawInput: 'sync' })
  assert.equal(local.kind, 'success')
  assert.match(local.text, /仅本地|只保存在本地|未配置/)
})
