import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { authFailureHint, SharedMemoryCore } from '../lib/core.js'
import { initBareRemote, initGitEnv, git, makeTemp, silentLogger, sleep, waitFor, writeMemory } from './helpers.mjs'

initGitEnv()

function setup() {
  const tmp = makeTemp('sm-sync-')
  const remote = path.join(tmp, 'remote.git')
  initBareRemote(remote)
  const dirA = path.join(tmp, 'machine-a', 'memrepo')
  const dirB = path.join(tmp, 'machine-b', 'memrepo')
  const make = (name, dir) => new SharedMemoryCore(
    {
      repository: remote,
      branch: 'main',
      memoryDir: dir,
      stateDir: path.join(tmp, `state-${name}`),
      syncIntervalMs: 0,
      syncAfterWriteDelayMs: 0,
    },
    { logger: silentLogger(), pollIntervalMs: 5000, debounceMs: 10 },
  )
  return { tmp, remote, dirA, dirB, coreA: make('a', dirA), coreB: make('b', dirB) }
}

async function cleanup(tmp) {
  fs.rmSync(tmp, { recursive: true, force: true })
}

test('bootstrap clones/initialises an empty remote, pushes skeleton, and a second machine receives memories', async () => {
  const { tmp, remote, dirA, dirB, coreA, coreB } = setup()
  try {
    const statusA = await coreA.bootstrap()
    assert.equal(statusA.state, 'ok', `unexpected A status: ${JSON.stringify(statusA)}`)
    assert.equal(statusA.configured, true)
    assert.ok(fs.existsSync(path.join(dirA, 'INDEX.md')))
    assert.ok(fs.existsSync(path.join(dirA, 'USER.md')))
    assert.ok(fs.existsSync(path.join(dirA, 'MEMORY.md')))
    assert.ok(fs.existsSync(path.join(dirA, 'skills/memrepo/SKILL.md')))
    assert.ok(fs.existsSync(path.join(dirA, 'README.md')))
    assert.match(git(remote, ['branch', '--list']), /main/)
    assert.match(git(remote, ['log', '--oneline', 'main']), /memory: sync/)

    const statusB = await coreB.bootstrap()
    assert.equal(statusB.state, 'ok', `unexpected B status: ${JSON.stringify(statusB)}`)
    assert.ok(fs.existsSync(path.join(dirB, 'INDEX.md')))
    assert.ok(fs.existsSync(path.join(dirB, 'skills/memrepo/SKILL.md')))

    writeMemory(dirA, 'memories/2026-12-16-coffee.md', {
      title: '咖啡偏好',
      summary: '用户喝咖啡偏美式，不加糖。',
      type: 'preference',
      tags: ['生活', '咖啡'],
    })
    const syncA = await coreA.sync({ manual: true })
    assert.equal(syncA.state, 'ok', JSON.stringify(syncA))
    assert.equal(syncA.memoryCount, 1)

    const syncB = await coreB.sync({ manual: true })
    assert.equal(syncB.state, 'ok', JSON.stringify(syncB))
    assert.ok(fs.existsSync(path.join(dirB, 'memories/2026-12-16-coffee.md')))
    const indexB = fs.readFileSync(path.join(dirB, 'INDEX.md'), 'utf8')
    assert.match(indexB, /咖啡偏好/)
    assert.match(indexB, /memories\/2026-12-16-coffee\.md/)
    assert.equal(syncB.memoryCount, 1)
  } finally {
    await cleanup(tmp)
  }
})

test('conflicting edits stop auto sync without force pushing, and a manual sync resumes after resolution', async () => {
  const { tmp, remote, dirA, dirB, coreA, coreB } = setup()
  try {
    await coreA.bootstrap()
    await coreB.bootstrap()

    writeMemory(dirA, 'memories/2026-12-16-same.md', {
      title: 'A 的版本',
      summary: '来自 A 的记忆。',
      body: 'A 写的正文。',
    })
    assert.equal((await coreA.sync({ manual: true })).state, 'ok')

    writeMemory(dirB, 'memories/2026-12-16-same.md', {
      title: 'B 的版本',
      summary: '来自 B 的记忆。',
      body: 'B 写的正文。',
    })
    const conflicted = await coreB.sync({ manual: true })
    assert.equal(conflicted.state, 'conflict', JSON.stringify(conflicted))
    assert.equal(conflicted.conflictPaused, true)
    assert.ok(conflicted.conflictFiles.includes('memories/2026-12-16-same.md'))

    // The remote still carries A's version: nothing was overwritten or force pushed.
    assert.match(git(remote, ['show', 'main:memories/2026-12-16-same.md']), /A 写的正文/)

    // Auto sync stays paused while the conflict is unresolved.
    const paused = await coreB.sync({ manual: false })
    assert.equal(paused.state, 'conflict')

    // The working tree carries conflict markers for the human / agent to resolve.
    const conflictFile = path.join(dirB, 'memories/2026-12-16-same.md')
    assert.match(fs.readFileSync(conflictFile, 'utf8'), /<<<<<<</)

    // An unresolved manual sync leaves the conflict state in place.
    const stillConflicted = await coreB.sync({ manual: true })
    assert.equal(stillConflicted.state, 'conflict')

    // Resolve by writing the merged note (no markers), then sync manually.
    writeMemory(dirB, 'memories/2026-12-16-same.md', {
      title: '合并后的记忆',
      summary: 'A 和 B 的合并结果。',
      body: '合并后的正文内容。',
    })
    const resolved = await coreB.sync({ manual: true })
    assert.equal(resolved.state, 'ok', JSON.stringify(resolved))
    assert.equal(resolved.conflictPaused, false)
    assert.deepEqual(resolved.conflictFiles, [])
    assert.match(git(remote, ['show', 'main:memories/2026-12-16-same.md']), /合并后的正文内容/)

    const syncA = await coreA.sync({ manual: true })
    assert.equal(syncA.state, 'ok')
    assert.match(fs.readFileSync(path.join(dirA, 'memories/2026-12-16-same.md'), 'utf8'), /合并后的正文内容/)
    assert.match(fs.readFileSync(path.join(dirA, 'INDEX.md'), 'utf8'), /合并后的记忆/)
  } finally {
    await cleanup(tmp)
  }
})

test('a conflict confined to INDEX.md is resolved automatically from the merged memory files', async () => {
  const { tmp, remote, dirA, dirB, coreA, coreB } = setup()
  try {
    await coreA.bootstrap()
    await coreB.bootstrap()

    writeMemory(dirA, 'memories/2026-12-16-a.md', { title: 'A 新增', summary: 'A 的记忆。' })
    assert.equal((await coreA.sync({ manual: true })).state, 'ok')

    writeMemory(dirB, 'memories/2026-12-16-b.md', { title: 'B 新增', summary: 'B 的记忆。' })
    const result = await coreB.sync({ manual: true })
    assert.equal(result.state, 'ok', JSON.stringify(result))
    assert.equal(result.conflictPaused, false)

    const indexB = fs.readFileSync(path.join(dirB, 'INDEX.md'), 'utf8')
    assert.match(indexB, /A 新增/)
    assert.match(indexB, /B 新增/)
    const remoteIndex = git(remote, ['show', 'main:INDEX.md'])
    assert.match(remoteIndex, /A 新增/)
    assert.match(remoteIndex, /B 新增/)
    assert.doesNotMatch(remoteIndex, /<<<<<<</)
    assert.match(git(remote, ['ls-tree', '--name-only', 'main', 'memories/']), /2026-12-16-a\.md/)
    assert.match(git(remote, ['ls-tree', '--name-only', 'main', 'memories/']), /2026-12-16-b\.md/)
  } finally {
    await cleanup(tmp)
  }
})

test('non-empty non-git memoryDir fails loudly and is left untouched', async () => {
  const tmp = makeTemp('sm-nongit-')
  try {
    const dir = path.join(tmp, 'memrepo')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'precious.txt'), 'do not touch')
    const core = new SharedMemoryCore(
      { repository: path.join(tmp, 'unused.git'), memoryDir: dir, stateDir: path.join(tmp, 'state') },
      { logger: silentLogger() },
    )
    await assert.rejects(() => core.bootstrap(), /不是一个 Git 仓库|非空/)
    assert.equal(fs.readFileSync(path.join(dir, 'precious.txt'), 'utf8'), 'do not touch')
    assert.equal(fs.existsSync(path.join(dir, '.git')), false)
    assert.equal(fs.existsSync(path.join(dir, 'INDEX.md')), false)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('an existing remote that disagrees with the configured repository is not rewritten', async () => {
  const { tmp, dirA, coreA } = setup()
  try {
    await coreA.bootstrap()
    const other = path.join(tmp, 'other.git')
    initBareRemote(other)
    const before = git(dirA, ['remote', 'get-url', 'origin'])
    const core = new SharedMemoryCore(
      { repository: other, branch: 'main', memoryDir: dirA, stateDir: path.join(tmp, 'state-x') },
      { logger: silentLogger() },
    )
    await assert.rejects(() => core.bootstrap(), /remote.*不一致|不一致/)
    assert.equal(git(dirA, ['remote', 'get-url', 'origin']), before)
  } finally {
    await cleanup(tmp)
  }
})

test('an existing remote for the same repository is updated to the configured transport', async () => {
  const { tmp, remote, dirA, coreA } = setup()
  try {
    await coreA.bootstrap()
    git(dirA, ['remote', 'set-url', 'origin', `file://${remote}`])
    assert.equal(git(dirA, ['remote', 'get-url', 'origin']).trim(), `file://${remote}`)

    const core = new SharedMemoryCore(
      { repository: remote, branch: 'main', memoryDir: dirA, stateDir: path.join(tmp, 'state-transport'), syncIntervalMs: 0, syncAfterWriteDelayMs: 0 },
      { logger: silentLogger() },
    )
    const status = await core.bootstrap()
    assert.equal(status.state, 'ok', JSON.stringify(status))
    assert.equal(git(dirA, ['remote', 'get-url', 'origin']).trim(), remote)
  } finally {
    await cleanup(tmp)
  }
})

test('an existing empty directory is initialised; missing skeleton files are filled without overwriting', async () => {
  const tmp = makeTemp('sm-empty-')
  try {
    const remote = path.join(tmp, 'remote.git')
    initBareRemote(remote)
    const dir = path.join(tmp, 'memrepo')
    fs.mkdirSync(dir, { recursive: true })
    const core = new SharedMemoryCore(
      { repository: remote, memoryDir: dir, stateDir: path.join(tmp, 'state'), syncIntervalMs: 0, syncAfterWriteDelayMs: 0 },
      { logger: silentLogger() },
    )
    const status = await core.bootstrap()
    assert.equal(status.state, 'ok', JSON.stringify(status))
    assert.ok(fs.existsSync(path.join(dir, '.git')))
    assert.ok(fs.existsSync(path.join(dir, 'INDEX.md')))

    // Customised README must survive a second bootstrap; missing files are re-added.
    fs.writeFileSync(path.join(dir, 'README.md'), 'my own readme')
    fs.rmSync(path.join(dir, 'USER.md'))
    const core2 = new SharedMemoryCore(
      { repository: remote, memoryDir: dir, stateDir: path.join(tmp, 'state'), syncIntervalMs: 0, syncAfterWriteDelayMs: 0 },
      { logger: silentLogger() },
    )
    await core2.bootstrap()
    assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), 'my own readme')
    assert.ok(fs.existsSync(path.join(dir, 'USER.md')))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('local-only mode (empty repository) creates the skeleton without a remote and reports unconfigured', async () => {
  const tmp = makeTemp('sm-local-')
  try {
    const dir = path.join(tmp, 'memrepo')
    const core = new SharedMemoryCore(
      { repository: '', memoryDir: dir, stateDir: path.join(tmp, 'state'), syncIntervalMs: 0, syncAfterWriteDelayMs: 0 },
      { logger: silentLogger() },
    )
    const status = await core.bootstrap()
    assert.equal(status.state, 'unconfigured')
    assert.equal(status.configured, false)
    assert.ok(fs.existsSync(path.join(dir, 'README.md')))
    assert.ok(fs.existsSync(path.join(dir, '.git')))
    assert.ok(fs.existsSync(path.join(dir, 'INDEX.md')))

    writeMemory(dir, 'memories/2026-12-16-local.md', { title: '本地记忆' })
    const rebuilt = await core.rebuildIndex()
    assert.equal(rebuilt.changed, true)
    assert.match(fs.readFileSync(path.join(dir, 'INDEX.md'), 'utf8'), /本地记忆/)

    const skill = core.getSkill()
    assert.equal(skill.name, 'memrepo')
    assert.match(skill.description, /共享长期记忆/)
    assert.match(skill.content, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))

    const entry = await core.readEntry('memories/2026-12-16-local.md')
    assert.equal(entry.entry.title, '本地记忆')
    assert.doesNotMatch(entry.body, /title:/)
    await assert.rejects(() => core.readEntry('../../etc/passwd'))
    await assert.rejects(() => core.readEntry('README.md'))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('the watcher rebuilds INDEX.md about a second after a memory file is written', async () => {
  const tmp = makeTemp('sm-watch-')
  try {
    const remote = path.join(tmp, 'remote.git')
    initBareRemote(remote)
    const dir = path.join(tmp, 'memrepo')
    const core = new SharedMemoryCore(
      {
        repository: remote,
        memoryDir: dir,
        stateDir: path.join(tmp, 'state'),
        syncIntervalMs: 0,
        syncAfterWriteDelayMs: 0,
      },
      { logger: silentLogger(), pollIntervalMs: 20, debounceMs: 20 },
    )
    await core.start()
    try {
      assert.equal(core.getStatus().state, 'ok')
      const indexFile = path.join(dir, 'INDEX.md')
      assert.doesNotMatch(fs.readFileSync(indexFile, 'utf8'), /新写入的记忆/)
      writeMemory(dir, 'memories/2026-12-16-new.md', { title: '新写入的记忆', summary: '由 watcher 重建索引。' })
      await waitFor(() => fs.readFileSync(indexFile, 'utf8').includes('新写入的记忆'), 3000)
      assert.equal(core.getStatus().memoryCount, 1)
    } finally {
      core.stop()
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('the after-write sync is scheduled and pushes without a manual command', async () => {
  const tmp = makeTemp('sm-autosync-')
  try {
    const remote = path.join(tmp, 'remote.git')
    initBareRemote(remote)
    const dir = path.join(tmp, 'memrepo')
    const core = new SharedMemoryCore(
      {
        repository: remote,
        memoryDir: dir,
        stateDir: path.join(tmp, 'state'),
        syncIntervalMs: 0,
        syncAfterWriteDelayMs: 120,
      },
      { logger: silentLogger(), pollIntervalMs: 20, debounceMs: 20 },
    )
    await core.start()
    try {
      assert.equal(core.getStatus().state, 'ok')
      writeMemory(dir, 'memories/2026-12-16-auto.md', { title: '自动同步' })
      await waitFor(() => {
        try {
          return core.getStatus().state === 'ok' && /自动同步/.test(git(remote, ['show', 'main:memories/2026-12-16-auto.md']))
        } catch {
          return false
        }
      }, 5000)
      const remoteIndex = git(remote, ['show', 'main:INDEX.md'])
      assert.match(remoteIndex, /自动同步/)
      assert.equal(core.getStatus().state, 'ok')
    } finally {
      core.stop()
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('watcher auto-syncs USER.md edits made by the memory tool', async () => {
  const tmp = makeTemp('sm-core-watch-')
  try {
    const remote = path.join(tmp, 'remote.git')
    initBareRemote(remote)
    const dir = path.join(tmp, 'memrepo')
    const core = new SharedMemoryCore(
      { repository: remote, memoryDir: dir, stateDir: path.join(tmp, 'state'), syncIntervalMs: 0, syncAfterWriteDelayMs: 120 },
      { logger: silentLogger(), pollIntervalMs: 20, debounceMs: 20 },
    )
    await core.start()
    try {
      const result = core.runMemoryTool({
        target: 'user',
        operations: [{ action: 'add', content: '用户偏好中文回答。' }],
      })
      assert.equal(result.success, true, JSON.stringify(result))
      await waitFor(() => {
        try {
          return core.getStatus().state === 'ok' && git(remote, ['show', 'main:USER.md']).includes('用户偏好中文回答。')
        } catch {
          return false
        }
      }, 5000)
      assert.equal(core.getStatus().state, 'ok')
    } finally {
      core.stop()
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('a missing git identity produces a clear error instead of inventing one', async () => {
  const tmp = makeTemp('sm-noident-')
  const savedGlobal = process.env.GIT_CONFIG_GLOBAL
  try {
    const cfg = path.join(tmp, 'empty-gitconfig')
    fs.writeFileSync(cfg, '')
    process.env.GIT_CONFIG_GLOBAL = cfg
    const remote = path.join(tmp, 'remote.git')
    initBareRemote(remote)
    const dir = path.join(tmp, 'memrepo')
    const core = new SharedMemoryCore(
      { repository: remote, memoryDir: dir, stateDir: path.join(tmp, 'state'), syncIntervalMs: 0, syncAfterWriteDelayMs: 0 },
      { logger: silentLogger() },
    )
    const status = await core.bootstrap()
    assert.equal(status.state, 'error', JSON.stringify(status))
    assert.match(status.error, /git 身份|user\.name|user\.email/)
    assert.ok(!fs.existsSync(path.join(dir, '.git/config')) || !/identity/i.test(fs.readFileSync(path.join(dir, '.git/config'), 'utf8')))
  } finally {
    if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL
    else process.env.GIT_CONFIG_GLOBAL = savedGlobal
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('legacy profile.md migrates into USER.md and the replaced file (and empty archive) is deleted and pushed', async () => {
  const tmp = makeTemp('sm-legacy-')
  const dirA = path.join(tmp, 'machine-a', 'memrepo')
  const dirB = path.join(tmp, 'machine-b', 'memrepo')
  const remote = path.join(tmp, 'remote.git')
  initBareRemote(remote)
  const make = (dir) => new SharedMemoryCore(
    { repository: remote, memoryDir: dir, stateDir: path.join(tmp, `state-${path.basename(path.dirname(dir))}`), syncIntervalMs: 0, syncAfterWriteDelayMs: 0 },
    { logger: silentLogger() },
  )
  try {
    const coreA = make(dirA)
    await coreA.bootstrap()
    // Recreate a pre-0.2.0 repository: old profile.md plus an empty archive/.
    fs.rmSync(path.join(dirA, 'USER.md'))
    fs.writeFileSync(path.join(dirA, 'profile.md'), '# 用户画像\n\n- 称呼：Lixx\n- 语言：中文\n', 'utf8')
    fs.mkdirSync(path.join(dirA, 'archive'), { recursive: true })
    fs.writeFileSync(path.join(dirA, 'archive', '.gitkeep'), '')
    git(dirA, ['add', '-A'])
    git(dirA, ['commit', '-q', '-m', 'legacy layout'])
    git(dirA, ['push', '-q', 'origin', 'main'])

    const coreB = make(dirB)
    const statusB = await coreB.bootstrap()
    assert.equal(statusB.state, 'ok', JSON.stringify(statusB))

    assert.equal(fs.existsSync(path.join(dirB, 'USER.md')), true)
    assert.equal(fs.readFileSync(path.join(dirB, 'USER.md'), 'utf8'), '# 用户画像\n\n- 称呼：Lixx\n- 语言：中文')
    assert.equal(fs.existsSync(path.join(dirB, 'profile.md')), false, 'replaced profile.md must be deleted locally')
    assert.equal(fs.existsSync(path.join(dirB, 'archive')), false, 'empty legacy archive directory must be removed')

    const tree = git(remote, ['ls-tree', '-r', '--name-only', 'main']).split('\n')
    assert.ok(!tree.includes('profile.md'), 'profile.md deletion must be pushed')
    assert.ok(!tree.some((name) => name.startsWith('archive/')), 'archive cleanup must be pushed')
    assert.ok(tree.includes('USER.md'))
    assert.match(git(remote, ['show', 'main:USER.md']), /称呼：Lixx/)
    assert.equal(git(dirB, ['status', '--porcelain']).trim(), '', 'working tree is clean after sync')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('profile.md is removed when USER.md already exists; non-empty legacy archive is left alone', async () => {
  const tmp = makeTemp('sm-legacy-local-')
  try {
    const dir = path.join(tmp, 'memrepo')
    const core = new SharedMemoryCore(
      { repository: '', memoryDir: dir, stateDir: path.join(tmp, 'state'), syncIntervalMs: 0, syncAfterWriteDelayMs: 0 },
      { logger: silentLogger() },
    )
    await core.bootstrap()
    fs.writeFileSync(path.join(dir, 'USER.md'), '用户是 Lixx。', 'utf8')
    fs.writeFileSync(path.join(dir, 'profile.md'), '旧画像', 'utf8')
    fs.mkdirSync(path.join(dir, 'archive'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'archive', 'old-memory.md'), '旧的归档记忆', 'utf8')
    await core.bootstrap()

    assert.equal(fs.existsSync(path.join(dir, 'profile.md')), false)
    assert.equal(fs.readFileSync(path.join(dir, 'USER.md'), 'utf8'), '用户是 Lixx。')
    assert.equal(fs.readFileSync(path.join(dir, 'archive', 'old-memory.md'), 'utf8'), '旧的归档记忆')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('onSynced receives the final status and lastCommit follows the latest successful commit', async () => {
  const tmp = makeTemp('sm-onsynced-')
  const remote = path.join(tmp, 'remote.git')
  initBareRemote(remote)
  const dir = path.join(tmp, 'memrepo')
  const seen = []
  const core = new SharedMemoryCore(
    { repository: remote, memoryDir: dir, stateDir: path.join(tmp, 'state'), syncIntervalMs: 0, syncAfterWriteDelayMs: 0 },
    { logger: silentLogger(), pollIntervalMs: 5000, onSynced: (status) => seen.push(status.state) },
  )
  try {
    const boot = await core.bootstrap()
    assert.equal(boot.state, 'ok', JSON.stringify(boot))
    assert.ok(seen.length >= 1)
    assert.ok(seen.every((state) => state === 'ok' || state === 'unconfigured'))
    assert.equal(boot.lastCommit, git(dir, ['rev-parse', '--short', 'HEAD']).trim())

    writeMemory(dir, 'memories/2026-12-17-callback.md', { title: '回调测试' })
    const synced = await core.sync({ manual: true })
    assert.equal(synced.state, 'ok', JSON.stringify(synced))
    assert.equal(synced.lastCommit, git(dir, ['rev-parse', '--short', 'HEAD']).trim())
    assert.equal(seen[seen.length - 1], 'ok')
    assert.equal(core.getStatus().lastCommit, synced.lastCommit)
  } finally {
    core.stop()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('auth failures include actionable HTTPS and SSH guidance', () => {
  const httpsMessage = "git fetch --quiet origin +refs/heads/main:refs/remotes/origin/main 失败：fatal: could not read Username for 'https://github.com': terminal prompts disabled"
  const httpsHint = authFailureHint(httpsMessage)
  assert.match(httpsHint, /git@github\.com:<owner>\/<repo>\.git/)
  assert.match(httpsHint, /git remote set-url origin/)
  assert.match(httpsHint, /凭据名称/)
  assert.match(httpsHint, /gh auth login/)
  assert.equal(authFailureHint('fatal: unable to access: Could not resolve host'), '')

  const sshHint = authFailureHint('git@github.com: Permission denied (publickey). fatal: Could not read from remote repository.')
  assert.match(sshHint, /SSH key/)
  assert.match(sshHint, /ssh -T git@github\.com/)

  const tmp = makeTemp('sm-hint-')
  try {
    const core = new SharedMemoryCore(
      { repository: '', memoryDir: path.join(tmp, 'memrepo'), stateDir: path.join(tmp, 'state') },
      { logger: silentLogger() },
    )
    assert.match(core._describeError(new Error(httpsMessage)), /提示：GitHub HTTPS 认证失败[\s\S]*SSH/)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('a local-only skeleton repo adopts existing remote history instead of conflicting', async () => {
  const { tmp, remote, dirA, dirB, coreA } = setup()
  try {
    await coreA.bootstrap()
    writeMemory(dirA, 'memories/2026-12-17-remote-only.md', {
      title: '远端已有的记忆',
      summary: '在另一台设备上写入。',
      type: 'fact',
    })
    const pushed = await coreA.sync({ manual: true })
    assert.equal(pushed.state, 'ok', JSON.stringify(pushed))

    // This machine was previously local-only: plugin initialised a git repo
    // with the empty skeleton, but never fetched the existing remote history.
    const local = new SharedMemoryCore(
      { repository: '', memoryDir: dirB, stateDir: path.join(tmp, 'state-local'), syncIntervalMs: 0, syncAfterWriteDelayMs: 0 },
      { logger: silentLogger() },
    )
    await local.bootstrap()
    assert.equal(fs.existsSync(path.join(dirB, '.git')), true)
    assert.equal(fs.existsSync(path.join(dirB, 'USER.md')), true)

    const configured = new SharedMemoryCore(
      { repository: remote, memoryDir: dirB, stateDir: path.join(tmp, 'state-b'), syncIntervalMs: 0, syncAfterWriteDelayMs: 0 },
      { logger: silentLogger() },
    )
    const status = await configured.bootstrap()
    assert.equal(status.state, 'ok', JSON.stringify(status))
    assert.equal(status.conflictPaused, false)
    assert.ok(fs.existsSync(path.join(dirB, 'memories', '2026-12-17-remote-only.md')))
    assert.equal(
      git(dirB, ['merge-base', 'HEAD', 'refs/remotes/origin/main']).trim(),
      git(dirB, ['rev-parse', 'refs/remotes/origin/main']).trim(),
      'local main must be based on the existing remote history',
    )
    assert.equal(git(dirB, ['status', '--porcelain']).trim(), '')
  } finally {
    coreA.stop()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('local-only repos with real core or detailed memory are not reset to remote', async () => {
  const { tmp, remote, dirA, dirB, coreA } = setup()
  try {
    await coreA.bootstrap()
    writeMemory(dirA, 'memories/2026-12-17-remote.md', { title: '远端记忆' })
    await coreA.sync({ manual: true })

    const local = new SharedMemoryCore(
      { repository: '', memoryDir: dirB, stateDir: path.join(tmp, 'state-local'), syncIntervalMs: 0, syncAfterWriteDelayMs: 0 },
      { logger: silentLogger() },
    )
    await local.bootstrap()
    const added = local.runMemoryTool({
      target: 'user',
      operations: [{ action: 'add', content: '本地设备上写下的重要记忆。' }],
    })
    assert.equal(added.success, true, JSON.stringify(added))

    const configured = new SharedMemoryCore(
      { repository: remote, memoryDir: dirB, stateDir: path.join(tmp, 'state-b'), syncIntervalMs: 0, syncAfterWriteDelayMs: 0 },
      { logger: silentLogger() },
    )
    const status = await configured.bootstrap()
    assert.equal(status.state, 'ok', JSON.stringify(status))
    assert.match(fs.readFileSync(path.join(dirB, 'USER.md'), 'utf8'), /本地设备上写下的重要记忆/)
    assert.ok(fs.existsSync(path.join(dirB, 'memories', '2026-12-17-remote.md')))
  } finally {
    coreA.stop()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('environment-specific core memory files are committed and synced across devices', async () => {
  const { tmp, remote, dirA, dirB, coreA, coreB } = setup()
  try {
    await coreA.bootstrap()
    await coreB.bootstrap()
    const envDir = path.join(dirA, 'environments', 'mac-mini')
    fs.mkdirSync(envDir, { recursive: true })
    fs.writeFileSync(path.join(envDir, 'MEMORY.md'), '本机专属路径 /opt/mac', 'utf8')
    const pushed = await coreA.sync({ manual: true })
    assert.equal(pushed.state, 'ok', JSON.stringify(pushed))

    const pulled = await coreB.sync({ manual: true })
    assert.equal(pulled.state, 'ok', JSON.stringify(pulled))
    assert.equal(git(remote, ['show', 'main:environments/mac-mini/MEMORY.md']), '本机专属路径 /opt/mac')
    assert.equal(fs.readFileSync(path.join(dirB, 'environments', 'mac-mini', 'MEMORY.md'), 'utf8'), '本机专属路径 /opt/mac')

    const macCore = new SharedMemoryCore(
      { repository: remote, memoryDir: dirB, stateDir: path.join(tmp, 'state-mac'), syncIntervalMs: 0, syncAfterWriteDelayMs: 0, memorySource: 'mac-mini' },
      { logger: silentLogger() },
    )
    await macCore.bootstrap()
    assert.equal(macCore.getStatus().memorySource, 'mac-mini')
    assert.match(macCore.renderCoreMemorySnapshot(), /ENVIRONMENT MEMORY \(mac-mini\)[\s\S]*本机专属路径 \/opt\/mac/)
    assert.equal(macCore.getStatus().coreMemory.environment.entryCount, 1)
  } finally {
    coreA.stop()
    coreB.stop()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
