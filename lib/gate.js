/**
 * Request gate for the plugin's local HTTP routes.
 *
 * The routes are registered with ctx.webServer (the same carrier DSH's own UI
 * uses) and answer JSON. Before touching any memory file we check:
 *
 *   1. DSH's own Connection admission when the service exists:
 *        - `connection.requestRejection(req)` (older releases), or
 *        - `connection.admit({ headers, method, url, socket })` (current API).
 *      That applies the deployment's Host/Origin trust and browser session /
 *      API authentication, and supports deployments that accept remote
 *      authorities. Its verdict is authoritative; errors fail closed.
 *   2. A conservative self-addressed fallback for hosts without a Connection
 *      service: the peer address must be loopback (or the server's bind
 *      address), the Host header must name loopback (or the bind address) and
 *      an Origin header, when present, must agree with that Host.
 */

/** @param {string} hostname */
function bareHostname(hostname) {
  return String(hostname ?? '').toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
}

/** @param {string} hostname */
function isLoopbackHostname(hostname) {
  const text = bareHostname(hostname)
  if (text === 'localhost' || text === '::1') return true
  return /^127(?:\.\d{1,3}){3}$/.test(text)
}

/** @param {string} hostname @param {string | undefined} bindHost */
function isBindAddress(hostname, bindHost) {
  if (typeof bindHost !== 'string' || bindHost.length === 0) return false
  const zone = bindHost.indexOf('%')
  const text = zone === -1 ? bindHost : bindHost.slice(0, zone)
  return bareHostname(hostname) === bareHostname(text)
}

/** @param {string | undefined} value */
function splitHost(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  const bracketed = text.match(/^\[([^\]]+)\](?::(\d{1,5}))?$/)
  if (bracketed !== null) return { hostname: bracketed[1], port: bracketed[2] ?? '' }
  const plain = text.match(/^([A-Za-z0-9._-]+)(?::(\d{1,5}))?$/)
  if (plain === null) return null
  return { hostname: plain[1], port: plain[2] ?? '' }
}

/** @param {string} value */
function normalizeOrigin(value) {
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  return `${parsed.protocol}//${bareHostname(parsed.hostname)}${parsed.port.length > 0 ? `:${parsed.port}` : ''}`
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {{ connection?: any }} options
 * @returns {{ status: number, reason: string } | null} null when admitted, or
 *   `undefined` when the Connection service exists and admitted the request
 *   (meaning the local fallback must not second-guess it).
 */
function connectionVerdict(req, connection) {
  if (!connection) return undefined
  if (typeof connection.requestRejection === 'function') {
    let status
    try {
      status = connection.requestRejection(req)
    } catch {
      return { status: 403, reason: 'untrusted' }
    }
    if (typeof status === 'number') {
      return { status, reason: status === 401 ? 'unauthenticated' : 'untrusted' }
    }
    return null
  }
  if (typeof connection.admit === 'function') {
    let outcome
    try {
      outcome = connection.admit({
        headers: req.headers,
        method: req.method,
        url: req.url,
        socket: req.socket,
      })
    } catch {
      return { status: 403, reason: 'untrusted' }
    }
    if (outcome && typeof outcome === 'object') {
      if (typeof outcome.rejection === 'number') {
        return {
          status: outcome.rejection,
          reason: outcome.rejection === 401 ? 'unauthenticated' : 'untrusted',
        }
      }
      if (outcome.peer) {
        // Admitted through the deployment's own trust policy (Host/Origin +
        // credentials). Remote-authority deployments are legitimate here.
        return null
      }
    }
    return { status: 403, reason: 'untrusted' }
  }
  return undefined
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {{ bindHost?: string, connection?: any }} options
 * @returns {{ status: number, reason: string } | null} null when allowed
 */
export function guardRequest(req, options = {}) {
  const verdict = connectionVerdict(req, options.connection)
  if (verdict !== undefined) return verdict

  const remote = String(req.socket?.remoteAddress ?? '').replace(/^::ffff:/i, '')
  if (!isLoopbackHostname(remote) && !isBindAddress(remote, options.bindHost)) {
    return { status: 403, reason: 'bad-remote' }
  }

  const host = splitHost(req.headers.host)
  if (host === null) return { status: 403, reason: 'bad-host' }
  const hostname = bareHostname(host.hostname)
  if (!isLoopbackHostname(hostname) && !isBindAddress(hostname, options.bindHost)) {
    return { status: 403, reason: 'bad-host' }
  }

  const origin = req.headers.origin
  if (typeof origin !== 'string' || origin.length === 0) return null
  if (origin === 'dsh-app://app') return null
  const parsedOrigin = normalizeOrigin(origin)
  if (parsedOrigin === null) return { status: 403, reason: 'cross-origin' }
  let originUrl
  try {
    originUrl = new URL(origin)
  } catch {
    return { status: 403, reason: 'cross-origin' }
  }
  const originPort = originUrl.port || (originUrl.protocol === 'https:' ? '443' : '80')
  const connectionPort = req.socket?.encrypted === true ? '443' : '80'
  if (bareHostname(originUrl.hostname) !== hostname) return { status: 403, reason: 'cross-origin' }
  if (originPort !== (host.port || connectionPort)) return { status: 403, reason: 'cross-origin' }
  return null
}
