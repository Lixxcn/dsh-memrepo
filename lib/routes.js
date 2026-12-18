/**
 * Local HTTP routes backing the read-only "共享记忆" settings page.
 *
 * These routes live outside DSH's shared RPC channel on purpose: the plugin
 * declares no typert endpoints, mirrors the same-origin gate used by other
 * third-party client plugins, and serves JSON that the client page fetches
 * with a relative URL. They are read-only except for POST /sync, which runs
 * the same sync the /shared-memory command runs.
 */

import { guardRequest } from './gate.js'
import { isValidMemorySource } from './core-memory.js'

export const ROUTE_PREFIX = '/__dsh-shared-memory'
export const API_PREFIX = `${ROUTE_PREFIX}/api`

/** @param {import('node:http').ServerResponse} res @param {number} status @param {unknown} body */
function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @returns {URL}
 */
function requestUrl(req) {
  try {
    return new URL(req.url ?? '/', 'http://localhost')
  } catch {
    return new URL('http://localhost/')
  }
}

/**
 * Read a small JSON request body (used only by the config-save route).
 * @param {import('node:http').IncomingMessage} req
 * @param {number} [limitBytes]
 * @returns {Promise<Record<string, unknown>>}
 */
function readJsonBody(req, limitBytes = 32 * 1024) {
  return new Promise((resolve, reject) => {
    let settled = false
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      if (settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
      size += buffer.length
      if (size > limitBytes) {
        settled = true
        reject(new Error('请求体过大'))
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim()
        const parsed = text === '' ? {} : JSON.parse(text)
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('请求体必须是 JSON 对象')
        }
        resolve(parsed)
      } catch (error) {
        reject(new Error(`无效的 JSON 请求体：${error?.message ?? error}`))
      }
    })
    req.on('error', (error) => {
      if (!settled) {
        settled = true
        reject(error)
      }
    })
  })
}

/**
 * Register the plugin's routes on ctx.webServer when that service exists.
 * @param {any} ctx host plugin context
 * @param {import('./core.js').SharedMemoryCore} core
 */
export function registerSharedMemoryRoutes(ctx, core) {
  let bindHost
  /** @type {((request: any) => any) | undefined} */
  let admit
  // Access the optional Connection service through an injected child context:
  // calling `admit` on a service fetched via ctx.get() would run without the
  // service's own injections and fail with "cannot get property ... without inject".
  ctx.inject(['connection', 'connection.authentication'], (connCtx) => {
    connCtx.effect(() => {
      const connection = connCtx.connection
      admit = (request) => connection.admit(request)
      return () => {
        admit = undefined
      }
    }, 'shared-memory: connection admission')
  })

  ctx.inject(['webServer'], (webCtx) => {
    try {
      const host = webCtx.webServer?.host
      if (typeof host === 'string' && host.length > 0) bindHost = host
    } catch {
      bindHost = undefined
    }

    const guard = (req, res) => {
      const refusal = guardRequest(req, {
        bindHost,
        connection: admit ? { admit } : undefined,
      })
      if (refusal === null) return true
      sendJson(res, refusal.status, { ok: false, error: refusal.reason })
      return false
    }

    const register = (path, methods, handler) => {
      webCtx.effect(
        () => webCtx.webServer.register({
          kind: 'exact',
          path,
          handler: (req, res) => {
            if (!guard(req, res)) return
            const method = String(req.method ?? 'GET').toUpperCase()
            if (!methods.includes(method)) {
              res.setHeader('allow', methods.join(', '))
              sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
              return
            }
            Promise.resolve(handler(req, res, requestUrl(req))).catch((error) => {
              if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
              else try { res.end() } catch { /* ignore */ }
            })
          },
        }),
        `shared-memory: route ${path}`,
      )
    }

    register(`${API_PREFIX}/status`, ['GET'], async (req, res) => {
      sendJson(res, 200, { ok: true, status: core.getStatus() })
    })

    register(`${API_PREFIX}/list`, ['GET'], async (req, res) => {
      const entries = await core.listEntries()
      sendJson(res, 200, {
        ok: true,
        entries,
        status: core.getStatus(),
        core: typeof core.getCoreMemoryView === 'function' ? core.getCoreMemoryView() : null,
      })
    })

    register(`${API_PREFIX}/entry`, ['GET'], async (req, res, url) => {
      const rel = url.searchParams.get('path') ?? ''
      try {
        const detail = await core.readEntry(rel)
        sendJson(res, 200, { ok: true, ...detail })
      } catch (error) {
        const message = String(error?.message ?? error)
        sendJson(res, message.includes('不存在') ? 404 : 400, { ok: false, error: message })
      }
    })

    register(`${API_PREFIX}/entry/save`, ['POST'], async (req, res) => {
      let payload
      try {
        payload = await readJsonBody(req, 512 * 1024)
      } catch (error) {
        sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        return
      }
      const entryPath = typeof payload.path === 'string' ? payload.path : ''
      const raw = typeof payload.raw === 'string' ? payload.raw : undefined
      const expectedRaw = typeof payload.expectedRaw === 'string' ? payload.expectedRaw : undefined
      if (!entryPath || raw === undefined) {
        sendJson(res, 400, { ok: false, error: '需要 path 与 raw 字符串字段' })
        return
      }
      try {
        const detail = await core.saveEntry(entryPath, raw, { expectedRaw })
        sendJson(res, 200, { ok: true, ...detail, status: core.getStatus() })
      } catch (error) {
        const message = String(error?.message ?? error)
        sendJson(res, error?.code === 'ESTALE' ? 409 : (message.includes('不存在') ? 404 : 400), { ok: false, error: message })
      }
    })

    register(`${API_PREFIX}/entry/delete`, ['POST'], async (req, res) => {
      let payload
      try {
        payload = await readJsonBody(req)
      } catch (error) {
        sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        return
      }
      const entryPath = typeof payload.path === 'string' ? payload.path : ''
      const expectedRaw = typeof payload.expectedRaw === 'string' ? payload.expectedRaw : undefined
      if (!entryPath) {
        sendJson(res, 400, { ok: false, error: '需要 path 字段' })
        return
      }
      try {
        const deleted = await core.deleteEntry(entryPath, { expectedRaw })
        sendJson(res, 200, { ok: true, ...deleted, entries: await core.listEntries(), status: core.getStatus() })
      } catch (error) {
        const message = String(error?.message ?? error)
        sendJson(res, error?.code === 'ESTALE' ? 409 : (message.includes('不存在') ? 404 : 400), { ok: false, error: message })
      }
    })

    register(`${API_PREFIX}/core`, ['POST'], async (req, res) => {
      let payload
      try {
        payload = await readJsonBody(req)
      } catch (error) {
        sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        return
      }
      const target = typeof payload.target === 'string' ? payload.target : ''
      const action = typeof payload.action === 'string' ? payload.action : ''
      if (!['user', 'memory', 'environment'].includes(target)) {
        sendJson(res, 400, { ok: false, error: 'target 必须是 user、memory 或 environment' })
        return
      }
      if (action !== 'patch' && action !== 'remove') {
        sendJson(res, 400, { ok: false, error: 'action 必须是 patch 或 remove' })
        return
      }
      const result = core.runMemoryTool({
        target,
        operations: [{
          action,
          old_text: typeof payload.old_text === 'string' ? payload.old_text : '',
          ...(typeof payload.content === 'string' ? { content: payload.content } : {}),
        }],
      })
      if (!result.success) {
        sendJson(res, 400, { ok: false, error: result.error, result, core: core.getCoreMemoryView() })
        return
      }
      sendJson(res, 200, { ok: true, result, core: core.getCoreMemoryView(), status: core.getStatus() })
    })

    register(`${API_PREFIX}/sync`, ['POST'], async (req, res) => {
      req.resume()
      const status = await core.sync({ manual: true })
      const ok = status.state === 'ok' || status.state === 'unconfigured'
      sendJson(res, 200, { ok, status })
    })

    // The settings page saves repository / branch / credentialRef here through
    // DSH's config-editor service. Memory content is never writable through HTTP.
    register(`${API_PREFIX}/config`, ['POST'], async (req, res) => {
      let payload
      try {
        payload = await readJsonBody(req)
      } catch (error) {
        sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        return
      }
      const repository = typeof payload.repository === 'string' ? payload.repository.trim() : undefined
      const branch = typeof payload.branch === 'string' ? payload.branch.trim() : undefined
      const credentialRef = typeof payload.credentialRef === 'string' ? payload.credentialRef.trim() : undefined
      const memorySource = typeof payload.memorySource === 'string' ? payload.memorySource.trim() : undefined
      if (repository === undefined || branch === undefined || credentialRef === undefined) {
        sendJson(res, 400, { ok: false, error: '需要 repository、branch、credentialRef 三个字符串字段' })
        return
      }
      if (memorySource !== undefined && memorySource !== '' && !isValidMemorySource(memorySource)) {
        sendJson(res, 400, { ok: false, error: '无效的记忆来源 memorySource（只能使用字母、数字、点、下划线和连字符，1–64 个字符）' })
        return
      }
      if (repository.length > 2000) {
        sendJson(res, 400, { ok: false, error: 'repository 太长' })
        return
      }
      if (branch.length > 200 || /\s/.test(branch)) {
        sendJson(res, 400, { ok: false, error: '无效的 branch 名称' })
        return
      }
      if (credentialRef.length > 200 || /[\r\n]/.test(credentialRef)) {
        sendJson(res, 400, { ok: false, error: '无效的 credentialRef' })
        return
      }
      const editor = ctx.get('configEditor')
      if (!editor || typeof editor.edit !== 'function') {
        sendJson(res, 503, { ok: false, error: '当前环境没有 config-editor 服务，请直接编辑 cordis.patch.yml' })
        return
      }
      let entry = ctx.fiber && ctx.fiber.entry
      if (!entry) {
        try {
          const entries = typeof editor.entries === 'function' ? editor.entries() : []
          entry = entries.find((candidate) => candidate && candidate.options && candidate.options.id === 'shared-memory')
        } catch {
          // Fall through to the error below.
        }
      }
      if (!entry) {
        sendJson(res, 409, { ok: false, error: '找不到 shared-memory 插件配置条目' })
        return
      }
      try {
        await editor.edit(entry, (current) => ({
          ...current,
          repository,
          branch: branch || 'main',
          credentialRef,
          ...(memorySource !== undefined ? { memorySource } : {}),
        }))
      } catch (error) {
        sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        return
      }
      sendJson(res, 200, { ok: true })
    })
  })
}
