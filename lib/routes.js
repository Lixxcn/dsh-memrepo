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
      sendJson(res, 200, { ok: true, entries, status: core.getStatus() })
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

    register(`${API_PREFIX}/sync`, ['POST'], async (req, res) => {
      req.resume()
      const status = await core.sync({ manual: true })
      const ok = status.state === 'ok' || status.state === 'unconfigured'
      sendJson(res, 200, { ok, status })
    })
  })
}
