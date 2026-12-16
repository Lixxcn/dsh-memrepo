import assert from 'node:assert/strict'
import test from 'node:test'
import { guardRequest } from '../lib/gate.js'

function req({ remote = '127.0.0.1', host = '127.0.0.1:3080', origin, encrypted = false } = {}) {
  return {
    socket: { remoteAddress: remote, encrypted },
    headers: {
      host,
      ...(origin === undefined ? {} : { origin }),
    },
  }
}

test('allows loopback requests from the local page, with no Origin or a matching Origin', () => {
  assert.equal(guardRequest(req(), {}), null)
  assert.equal(guardRequest(req({ origin: 'http://127.0.0.1:3080' }), {}), null)
  assert.equal(guardRequest(req({ origin: 'http://localhost:3080', host: 'localhost:3080' }), {}), null)
  assert.equal(guardRequest(req({ origin: 'dsh-app://app' }), {}), null)
  assert.equal(guardRequest(req({ remote: '::ffff:127.0.0.1' }), {}), null)
})

test('rejects foreign peers, foreign Host headers and mismatched Origins', () => {
  assert.deepEqual(guardRequest(req({ remote: '10.1.2.3' }), {}), { status: 403, reason: 'bad-remote' })
  assert.deepEqual(guardRequest(req({ host: 'evil.example:3080' }), {}), { status: 403, reason: 'bad-host' })
  assert.deepEqual(guardRequest(req({ origin: 'http://evil.example:3080' }), {}), { status: 403, reason: 'cross-origin' })
  assert.deepEqual(
    guardRequest(req({ origin: 'http://127.0.0.1:9999' }), {}),
    { status: 403, reason: 'cross-origin' },
  )
  assert.deepEqual(guardRequest(req({ host: 'not a host' }), {}), { status: 403, reason: 'bad-host' })
})

test('accepts the configured bind address as Host and peer', () => {
  assert.equal(
    guardRequest(req({ remote: '192.168.1.20', host: '192.168.1.20:3080', origin: 'http://192.168.1.20:3080' }), { bindHost: '192.168.1.20' }),
    null,
  )
  assert.equal(guardRequest(req({ remote: '10.9.9.9' }), { bindHost: '192.168.1.20' })?.reason, 'bad-remote')
})

test('honours the connection requestRejection verdict and fails closed on its errors', () => {
  const rejecting = { requestRejection: () => 401 }
  assert.deepEqual(guardRequest(req(), { connection: rejecting }), { status: 401, reason: 'unauthenticated' })
  const forbidding = { requestRejection: () => 403 }
  assert.deepEqual(guardRequest(req(), { connection: forbidding }), { status: 403, reason: 'untrusted' })
  const throwing = { requestRejection: () => { throw new Error('boom') } }
  assert.deepEqual(guardRequest(req(), { connection: throwing }), { status: 403, reason: 'untrusted' })
  const admitting = { requestRejection: () => undefined }
  assert.equal(guardRequest(req(), { connection: admitting }), null)
})

test('uses connection.admit() on current DSH releases and trusts its verdict', () => {
  const rejecting = { admit: () => ({ rejection: 401 }) }
  assert.deepEqual(guardRequest(req(), { connection: rejecting }), { status: 401, reason: 'unauthenticated' })
  const admitting = { admit: () => ({ peer: { id: 'peer-1' } }) }
  // The deployment's own trust policy may legitimately accept remote authorities.
  assert.equal(guardRequest(req({ host: 'dsh.example.com', origin: 'https://dsh.example.com' }), { connection: admitting }), null)
  const throwing = { admit: () => { throw new Error('boom') } }
  assert.deepEqual(guardRequest(req(), { connection: throwing }), { status: 403, reason: 'untrusted' })
  const weird = { admit: () => undefined }
  assert.deepEqual(guardRequest(req(), { connection: weird }), { status: 403, reason: 'untrusted' })
})
