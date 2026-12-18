import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { apply, Config, inject, name } from '../lib/index.js'
import { initGitEnv, makeTemp, silentLogger, waitFor, writeMemory } from './helpers.mjs'

initGitEnv()

function makeFakeCtx() {
  /** @type {any[]} */
  const skills = []
  /** @type {any[]} */
  const commands = []
  /** @type {any[]} */
  const routes = []
  /** @type {any[]} */
  const tools = []
  /** @type {any[]} */
  const promptSections = []
  /** @type {(() => void)[]} */
  const disposers = []

  const ctx = {
    logger: silentLogger(),
    get(serviceName) {
      if (serviceName === 'skills') {
        return {
          register(skill) {
            skills.push(skill)
            return () => {
              const index = skills.indexOf(skill)
              if (index !== -1) skills.splice(index, 1)
            }
          },
        }
      }
      if (serviceName === 'commands') {
        return {
          register(definition) {
            commands.push(definition)
            return () => {
              const index = commands.indexOf(definition)
              if (index !== -1) commands.splice(index, 1)
            }
          },
        }
      }
      return undefined
    },
    effect(fn) {
      const disposer = fn()
      if (typeof disposer === 'function') disposers.push(disposer)
      return disposer
    },
    inject(deps, callback) {
      if (deps.includes('webServer')) {
        // The route handler is invoked directly by the test, so only the
        // registration surface has to look real.
        callback({
          effect: ctx.effect,
          webServer: {
            host: '127.0.0.1',
            register(route) {
              routes.push(route)
              return () => {}
            },
          },
        })
      }
      if (deps.includes('connection')) {
        callback({
          effect: ctx.effect,
          'connection.authentication': {},
          connection: {
            admit(request) {
              const host = request.headers.host
              if (host !== '127.0.0.1:1234') return { rejection: 403 }
              return { peer: { id: 'test-peer' } }
            },
          },
        })
      }
      if (deps.includes('systemPrompt')) {
        callback({
          effect: ctx.effect,
          systemPrompt: {
            section(definition) {
              promptSections.push(definition)
              return () => {}
            },
          },
        })
      }
      if (deps.includes('tools')) {
        callback({
          effect: ctx.effect,
          tools: {
            register(definition) {
              tools.push(definition)
              return () => {}
            },
          },
        })
      }
    },
  }

  return {
    ctx,
    skills,
    commands,
    routes,
    tools,
    promptSections,
    dispose() {
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch {
          // ignore
        }
      }
    },
  }
}

function callRoute(route, { method = 'GET', url = route.path, host = '127.0.0.1:1234', body } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {}
    const res = {
      headersSent: false,
      statusCode: 0,
      body: '',
      setHeader(key, value) {
        headers[key.toLowerCase()] = value
      },
      writeHead(status, extra) {
        this.statusCode = status
        this.headersSent = true
        if (extra) Object.assign(headers, extra)
      },
      end(chunk) {
        this.body += chunk ?? ''
        resolve({ status: this.statusCode, headers, body: this.body })
      },
    }
    const req = new EventEmitter()
    req.method = method
    req.url = url
    req.headers = { host }
    req.socket = { remoteAddress: '127.0.0.1' }
    req.resume = () => {}
    try {
      route.handler(req, res)
    } catch (error) {
      reject(error)
      return
    }
    if (body !== undefined) {
      const text = typeof body === 'string' ? body : JSON.stringify(body)
      setImmediate(() => {
        req.emit('data', Buffer.from(text))
        req.emit('end')
      })
    }
  })
}

test('Config applies defaults and rejects out-of-range values', () => {
  assert.equal(name, 'shared-memory-sync')
  assert.deepEqual([...inject].sort(), ['commands', 'skills'])
  const defaults = Config({})
  assert.equal(defaults.repository, '')
  assert.equal(defaults.branch, 'main')
  assert.equal(defaults.memoryDir, '~/shared-memory')
  assert.equal(defaults.syncIntervalMs, 300000)
  assert.equal(defaults.syncAfterWriteDelayMs, 15000)
  assert.equal(defaults.autoCommit, true)
  assert.equal(defaults.credentialRef, '')
  assert.equal(defaults.stateDir, '~/.dsh/shared-memory-sync')
  assert.equal(defaults.userCharLimit, 1375)
  assert.equal(defaults.memoryCharLimit, 2200)
  assert.throws(() => Config({ syncIntervalMs: -1 }))
  assert.throws(() => Config({ gitTimeoutMs: 10 }))
  assert.throws(() => Config({ userCharLimit: 0 }))
})

test('apply registers the skill, the command, the routes and bootstraps local memory', async () => {
  const tmp = makeTemp('sm-apply-')
  const memoryDir = path.join(tmp, 'shared-memory')
  const stateDir = path.join(tmp, 'state')
  const fake = makeFakeCtx()
  try {
    apply(fake.ctx, {
      repository: '',
      branch: 'main',
      memoryDir,
      stateDir,
      syncIntervalMs: 0,
      syncAfterWriteDelayMs: 0,
    })

    await waitFor(() => fs.existsSync(path.join(memoryDir, 'INDEX.md')), 4000)

    // Skill registration: name/description from SKILL.md, actual memoryDir injected.
    await waitFor(() => fake.skills.length > 0, 2000)
    const skill = fake.skills.find((entry) => entry.name === 'shared-memory')
    assert.ok(skill, 'shared-memory skill must be registered')
    assert.match(skill.description, /共享长期记忆/)
    assert.ok(skill.content.includes(memoryDir), 'skill content should inject the real memoryDir')
    assert.match(skill.content, /## 读取/)
    assert.match(skill.content, /## 写入/)
    assert.match(skill.content, /删除旧文件/, 'skill follows the current rule: replaced detailed memories are deleted')
    assert.doesNotMatch(skill.content, /移入 `archive\/`/)
    assert.equal(skill.provider, 'shared-memory-sync')
    assert.equal(skill.source, 'runtime')

    // Hermes-style bounded core memory: one `memory` tool and a frozen prompt section.
    assert.equal(fake.tools.length, 1)
    const memoryTool = fake.tools[0]
    assert.equal(memoryTool.name, 'memory')
    assert.equal(memoryTool.parameters.properties.target.enum.includes('user'), true)
    const corePrompt = fake.promptSections.find((section) => section.name === 'shared-memory:core')
    assert.ok(corePrompt)
    assert.equal(corePrompt.interpolate, false)
    assert.equal(typeof corePrompt.text, 'function')
    const oldSession = {}
    const emptySnapshot = corePrompt.text({ session: oldSession })
    assert.match(emptySnapshot, /no entries yet/)
    const added = await memoryTool.execute({
      target: 'user',
      operations: [{ action: 'add', content: '用户偏好手冲咖啡。' }],
    }, {})
    assert.equal(added.success, true)
    assert.match(added.usage, /\/1,375 chars/)
    assert.equal(fs.readFileSync(path.join(memoryDir, 'USER.md'), 'utf8'), '用户偏好手冲咖啡。')
    assert.equal(corePrompt.text({ session: oldSession }), emptySnapshot, 'existing session stays frozen')
    assert.match(corePrompt.text({ session: {} }), /用户偏好手冲咖啡。/)

    // Command registration and handler.
    assert.equal(fake.commands.length, 1)
    assert.equal(fake.commands[0].name, 'shared-memory')
    assert.match(fake.commands[0].description, /status \| sync/)
    const statusResult = await fake.commands[0].handler({ rawInput: 'status' })
    assert.equal(statusResult.kind, 'success')
    assert.match(statusResult.text, /共享记忆：/)

    // Routes: status / list / entry / sync.
    const paths = fake.routes.map((route) => route.path).sort()
    assert.deepEqual(paths, [
      '/__dsh-shared-memory/api/config',
      '/__dsh-shared-memory/api/core',
      '/__dsh-shared-memory/api/entry',
      '/__dsh-shared-memory/api/entry/delete',
      '/__dsh-shared-memory/api/entry/save',
      '/__dsh-shared-memory/api/list',
      '/__dsh-shared-memory/api/status',
      '/__dsh-shared-memory/api/sync',
    ])

    const statusRoute = fake.routes.find((route) => route.path.endsWith('/status'))
    const statusResponse = await callRoute(statusRoute)
    assert.equal(statusResponse.status, 200)
    const statusBody = JSON.parse(statusResponse.body)
    assert.equal(statusBody.ok, true)
    assert.equal(statusBody.status.state, 'unconfigured')
    assert.equal(statusBody.status.memoryDir, memoryDir)
    assert.equal(statusBody.status.credentialRef, '')

    // A foreign Host is refused by the gate even though the fake connection
    // admits only 127.0.0.1:1234.
    const refused = await callRoute(statusRoute, { host: 'evil.example:80' })
    assert.equal(refused.status, 403)

    // Write a memory, rebuild the index through the core via the entry route
    // after refreshing: list reads the filesystem directly, so it sees it.
    writeMemory(memoryDir, 'memories/2026-12-16-plugin-test.md', {
      title: '插件测试记忆',
      summary: '通过插件入口写入。',
      tags: ['测试'],
    })
    const listRoute = fake.routes.find((route) => route.path.endsWith('/list'))
    const listResponse = await callRoute(listRoute)
    const listBody = JSON.parse(listResponse.body)
    assert.equal(listBody.ok, true)
    assert.equal(listBody.entries.length, 1)
    assert.equal(listBody.entries[0].title, '插件测试记忆')
    // The read-only viewer payload includes the bounded core memories too.
    assert.equal(listBody.core.user.file, 'USER.md')
    assert.deepEqual(listBody.core.user.entries, ['用户偏好手冲咖啡。'])
    assert.equal(listBody.core.user.raw, '用户偏好手冲咖啡。')
    assert.equal(listBody.core.user.usage.chars, '用户偏好手冲咖啡。'.length)
    assert.equal(listBody.core.user.usage.limit, 1375)
    assert.equal(listBody.status.coreMemory.user.chars, '用户偏好手冲咖啡。'.length)
    assert.equal(listBody.core.memory.file, 'MEMORY.md')
    assert.deepEqual(listBody.core.memory.entries, [])
    assert.equal(listBody.core.memory.raw, '')
    assert.equal(listBody.core.memory.usage.chars, 0)

    const entryRoute = fake.routes.find((route) => route.path.endsWith('/entry'))
    const entryResponse = await callRoute(entryRoute, {
      url: `/__dsh-shared-memory/api/entry?path=${encodeURIComponent('memories/2026-12-16-plugin-test.md')}`,
    })
    assert.equal(entryResponse.status, 200)
    const entryBody = JSON.parse(entryResponse.body)
    assert.equal(entryBody.ok, true)
    assert.match(entryBody.body, /通过插件入口写入|正文/)
    assert.doesNotMatch(entryBody.body, /title:/)

    const badEntry = await callRoute(entryRoute, { url: '/__dsh-shared-memory/api/entry?path=README.md' })
    assert.equal(badEntry.status, 400)
    const coreEntry = await callRoute(entryRoute, { url: '/__dsh-shared-memory/api/entry?path=USER.md' })
    assert.equal(coreEntry.status, 400, 'core files are served through list/core data, not as detailed entries')

    // POST /sync on an unconfigured (local-only) repo reports unconfigured.
    const syncRoute = fake.routes.find((route) => route.path.endsWith('/sync'))
    const syncResponse = await callRoute(syncRoute, { method: 'POST' })
    assert.equal(syncResponse.status, 200)
    assert.equal(JSON.parse(syncResponse.body).status.state, 'unconfigured')

    const wrongMethod = await callRoute(syncRoute, { method: 'GET' })
    assert.equal(wrongMethod.status, 405)

    // POST /config saves the repository fields through DSH's config editor.
    const configEdits = []
    const configEntry = {
      options: { id: 'shared-memory', config: { repository: '', branch: 'main', credentialRef: '' } },
    }
    const originalGet = fake.ctx.get
    fake.ctx.fiber = { entry: configEntry }
    fake.ctx.get = (serviceName) => {
      if (serviceName !== 'configEditor') return originalGet(serviceName)
      return {
        entries: () => [configEntry],
        async edit(target, change) {
          target.options.config = change(structuredClone(target.options.config), {})
          configEdits.push(target.options.config)
        },
      }
    }
    const configRoute = fake.routes.find((route) => route.path.endsWith('/config'))
    const configResponse = await callRoute(configRoute, {
      method: 'POST',
      body: { repository: 'Lixxcn/shared-memory', branch: 'main', credentialRef: 'SHARED_MEMORY_GITHUB_TOKEN' },
    })
    assert.equal(configResponse.status, 200)
    assert.deepEqual(JSON.parse(configResponse.body), { ok: true })
    assert.deepEqual(configEdits, [{
      repository: 'Lixxcn/shared-memory',
      branch: 'main',
      credentialRef: 'SHARED_MEMORY_GITHUB_TOKEN',
    }])
    const invalidConfig = await callRoute(configRoute, { method: 'POST', body: { repository: 5 } })
    assert.equal(invalidConfig.status, 400)
  } finally {
    fake.dispose()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('memorySource + environment core view + edit/delete APIs (detailed save/delete, core patch/remove)', async () => {
  const tmp = makeTemp('sm-edit-')
  const memoryDir = path.join(tmp, 'shared-memory')
  const stateDir = path.join(tmp, 'state')
  const fake = makeFakeCtx()
  try {
    apply(fake.ctx, {
      repository: '',
      branch: 'main',
      memoryDir,
      stateDir,
      syncIntervalMs: 0,
      syncAfterWriteDelayMs: 0,
      memorySource: 'mac-mini',
    })
    await waitFor(() => fs.existsSync(path.join(memoryDir, 'INDEX.md')), 4000)

    const listRoute = fake.routes.find((route) => route.path.endsWith('/list'))
    const entryRoute = fake.routes.find((route) => route.path.endsWith('/entry'))
    const saveRoute = fake.routes.find((route) => route.path.endsWith('/entry/save'))
    const deleteRoute = fake.routes.find((route) => route.path.endsWith('/entry/delete'))
    const coreRoute = fake.routes.find((route) => route.path.endsWith('/api/core'))
    const configRoute = fake.routes.find((route) => route.path.endsWith('/config'))

    const memoryTool = fake.tools[0]
    const envAdded = await memoryTool.execute({
      target: 'environment',
      operations: [{ action: 'add', content: '本机专属路径 /opt/mac' }],
    }, {})
    assert.equal(envAdded.success, true, JSON.stringify(envAdded))
    assert.equal(fs.readFileSync(path.join(memoryDir, 'environments', 'mac-mini', 'MEMORY.md'), 'utf8'), '本机专属路径 /opt/mac')

    let list = await callRoute(listRoute)
    let listBody = JSON.parse(list.body)
    assert.equal(listBody.status.memorySource, 'mac-mini')
    assert.equal(listBody.core.environment.file, 'environments/mac-mini/MEMORY.md')
    assert.deepEqual(listBody.core.environment.entries, ['本机专属路径 /opt/mac'])
    assert.equal(listBody.status.coreMemory.environment.entryCount, 1)

    // Core entry edit and delete via the confirmed UI route.
    let coreResp = await callRoute(coreRoute, {
      method: 'POST',
      body: { target: 'environment', action: 'patch', old_text: '/opt/mac', content: '/opt/macmini' },
    })
    assert.equal(coreResp.status, 200, coreResp.body)
    assert.match(fs.readFileSync(path.join(memoryDir, 'environments', 'mac-mini', 'MEMORY.md'), 'utf8'), /\/opt\/macmini/)
    const overBudget = await callRoute(coreRoute, {
      method: 'POST',
      body: { target: 'environment', action: 'patch', old_text: '/opt/macmini', content: 'x'.repeat(3000) },
    })
    assert.equal(overBudget.status, 400)
    assert.match(JSON.parse(overBudget.body).error, /over the limit/)
    coreResp = await callRoute(coreRoute, {
      method: 'POST',
      body: { target: 'environment', action: 'remove', old_text: '/opt/macmini' },
    })
    assert.equal(coreResp.status, 200, coreResp.body)
    assert.equal(fs.readFileSync(path.join(memoryDir, 'environments', 'mac-mini', 'MEMORY.md'), 'utf8'), '')

    // Detailed memory edit (full raw markdown) with stale-write protection.
    writeMemory(memoryDir, 'memories/2026-12-18-edit-me.md', { title: '编辑测试', body: '旧正文。' })
    const loaded = JSON.parse((await callRoute(entryRoute, { url: '/__dsh-shared-memory/api/entry?path=' + encodeURIComponent('memories/2026-12-18-edit-me.md') })).body)
    assert.equal(loaded.ok, true)
    const newRaw = loaded.raw.replace('title: 编辑测试', 'title: 编辑后的标题').replace('旧正文。', '新正文。')
    const saved = await callRoute(saveRoute, {
      method: 'POST',
      body: { path: loaded.path, raw: newRaw, expectedRaw: loaded.raw },
    })
    assert.equal(saved.status, 200, saved.body)
    const savedBody = JSON.parse(saved.body)
    assert.equal(savedBody.entry.title, '编辑后的标题')
    assert.match(savedBody.body, /新正文。/)
    assert.match(fs.readFileSync(path.join(memoryDir, 'INDEX.md'), 'utf8'), /编辑后的标题/)

    const staleSave = await callRoute(saveRoute, {
      method: 'POST',
      body: { path: loaded.path, raw: 'x', expectedRaw: 'stale raw' },
    })
    assert.equal(staleSave.status, 409, staleSave.body)
    const badSave = await callRoute(saveRoute, {
      method: 'POST',
      body: { path: 'README.md', raw: 'x' },
    })
    assert.equal(badSave.status, 400)

    const staleDelete = await callRoute(deleteRoute, {
      method: 'POST',
      body: { path: loaded.path, expectedRaw: 'stale raw' },
    })
    assert.equal(staleDelete.status, 409)
    const deleted = await callRoute(deleteRoute, {
      method: 'POST',
      body: { path: loaded.path, expectedRaw: newRaw },
    })
    assert.equal(deleted.status, 200, deleted.body)
    assert.equal(fs.existsSync(path.join(memoryDir, 'memories', '2026-12-18-edit-me.md')), false)
    list = await callRoute(listRoute)
    listBody = JSON.parse(list.body)
    assert.equal(listBody.entries.length, 0)

    // Config saving now carries memorySource too.
    const configEdits = []
    const configEntry = { options: { id: 'shared-memory', config: { repository: '', branch: 'main', credentialRef: '' } } }
    const originalGet = fake.ctx.get
    fake.ctx.fiber = { entry: configEntry }
    fake.ctx.get = (serviceName) => {
      if (serviceName !== 'configEditor') return originalGet(serviceName)
      return {
        entries: () => [configEntry],
        async edit(target, change) {
          target.options.config = change(structuredClone(target.options.config), {})
          configEdits.push(target.options.config)
        },
      }
    }
    const configResp = await callRoute(configRoute, {
      method: 'POST',
      body: { repository: 'Lixxcn/shared-memory', branch: 'main', credentialRef: '', memorySource: 'mac-mini' },
    })
    assert.equal(configResp.status, 200, configResp.body)
    assert.equal(configEdits[0].memorySource, 'mac-mini')
    const badSource = await callRoute(configRoute, {
      method: 'POST',
      body: { repository: '', branch: 'main', credentialRef: '', memorySource: '../bad' },
    })
    assert.equal(badSource.status, 400)
  } finally {
    fake.dispose()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
