import type { JsonValue, SecretsApi, StorageApi } from 'orca/host'
import { assert, test } from 'orca/testing'
import { LanIdentity } from './lan-auth'
import { LanPairing } from './lan-pairing'
import { fetchPeerJson } from './peer-client'
import type { LanCandidate } from './types'
import { WideDashboardServer, type WideServerHandlers } from './wide-server'

function store() {
  const saved = new Map<string, JsonValue>()
  const storage: StorageApi = {
    get: async key => saved.get(key) ?? null,
    set: async (key, value) => { saved.set(key, value) },
    delete: async key => { saved.delete(key) },
    keys: async () => [...saved.keys()],
    onDidChange: () => ({ dispose() {} })
  }
  let pem: string | null = null
  const secrets: SecretsApi = {
    get: async () => pem,
    set: async (_key, value) => { pem = value },
    delete: async () => { pem = null }
  }
  return { storage, secrets }
}

test('switching to SSH-only sharing rebinds the same port and never falls back to a wider listener', async () => {
  // Both addresses are loopback so the test never exposes a service to the network.
  const handlers = { getPeerTelemetry: () => ({ sentinel: 'OK' }) } as unknown as WideServerHandlers
  const server = new WideDashboardServer(handlers, '::1')
  const token = 'only-the-local-test-client'
  try {
    await server.syncPeerTelemetryServer(true, 0, token, true)
    const port = server.getPeerServerPort()
    assert.ok(port > 0)
    assert.equal(server.getPeerServerAddress(), '127.0.0.1')
    await server.syncPeerTelemetryServer(true, port, token)
    // Some hosts disable IPv6. The previous IPv4 listener must still be gone.
    if (server.getPeerServerError()) assert.equal(server.getPeerServerAddress(), null)
    else assert.equal(server.getPeerServerAddress(), '::1')
    await Promise.all([
      server.syncPeerTelemetryServer(true, port, token),
      server.syncPeerTelemetryServer(true, port, token, true)
    ])
    assert.equal(server.getPeerServerAddress(), '127.0.0.1')
    assert.equal(server.getPeerServerPort(), port)
    assert.equal(server.getPeerServerError(), null)
    const data = await fetchPeerJson<{ sentinel: string }>('http://127.0.0.1:' + port + '/telemetry', token, 2000)
    assert.equal(data.sentinel, 'OK')
    const blocked = new WideDashboardServer(handlers, '::1')
    try {
      await blocked.syncPeerTelemetryServer(true, port, token, true)
      assert.ok(blocked.getPeerServerError())
      assert.equal(blocked.getPeerServerAddress(), null)
      assert.equal(blocked.getPeerServerPort(), 0)
    } finally {
      await blocked.close()
    }
  } finally {
    await server.close()
  }
  assert.equal(server.getPeerServerAddress(), null)
})

test('manual pairing accepts only explicit loopback forwards or private IPv4, and discovery never proposes loopback', async () => {
  const pc = store()
  const requests: string[] = []
  let enabled = false
  const viewer = new LanPairing({
    storage: pc.storage, identity: new LanIdentity(pc.secrets), name: () => 'PC',
    port: () => 0, canProbe: () => enabled,
    candidates: () => [{ name: 'Local', target: 'http://127.0.0.1:29680' }],
    find: async () => [{ name: 'IPv6', target: 'http://[::1]:29680' }],
    canSave: () => true, save: async () => { throw new Error('Unexpected save') },
    request: async <T>(url: string) => {
      requests.push(url)
      return { status: 'waiting' } as T
    }
  })
  const connect = (target: string) => viewer.handle({ action: 'connect', target })
  assert.equal((await connect('localhost:29680')).error, 'disabled')
  enabled = true
  assert.deepEqual((await viewer.handle({ action: 'find' })).candidates, [])
  for (const target of [
    '127.0.0.1', 'localhost:1023', '[::1]:65536', '127.1:29680', '2130706433:29680',
    'http://user:pass@localhost:29680', 'http://localhost.evil:29680', 'http://127.0.0.1:29680/?token=abc',
    '127.0.0.1:29680/#fragment', '127.0.0.1:29680/other', 'ws://127.0.0.1:29680', 'http://203.0.113.1:29680'
  ]) {
    assert.equal((await connect(target)).error, 'unavailable')
  }
  assert.equal(await pc.secrets.get('lanViewerIdentity'), null)
  assert.deepEqual(requests, [])
  for (const target of ['localhost:29680', 'http://127.0.0.1:29680/telemetry', '[::1]:29680']) {
    assert.equal((await connect(target)).status, 'waiting')
  }
  assert.deepEqual(requests, [
    'http://127.0.0.1:29680/pair?name=PC', 'http://127.0.0.1:29680/pair?name=PC', 'http://[::1]:29680/pair?name=PC'
  ])
})

test('LAN approval, signed data, restart and revocation across real loopback HTTP without exchanging the bearer', async () => {
  const mac = store()
  const pc = store()
  const identifier = new LanIdentity(pc.secrets)
  const target = 'http://192.168.1.10:20202'
  const binding = 'env:mac'
  let port = 0
  let canProbe = true
  let loopbackOnly = false
  let discoveryOpens = 0
  const discovery = { open: async () => { discoveryOpens++ }, close() {} }
  const saves: LanCandidate[] = []
  const share = () => new LanPairing({
    storage: mac.storage, identity: new LanIdentity(mac.secrets), name: () => 'Mac mini',
    port: () => port, loopbackOnly: () => loopbackOnly, canProbe: () => false, candidates: () => [],
    canSave: () => false, save: async () => {}, discovery
  })
  let host = share()
  const payload = () => ({ sentinel: 'Authorized' })
  const pairing: WideServerHandlers['pairing'] = { handle: input => host.handle(input), authorize: req => host.authorize(req) }
  const handlers = {
    pairing,
    getPeerTelemetry: payload, getPeerTokenSnapshot: payload, getPeerTokenTick: payload, getPeerBotAvatars: payload
  } as unknown as WideServerHandlers
  const server = new WideDashboardServer(handlers, '127.0.0.1')
  try {
    assert.equal((await host.handle({ action: 'open' })).error, 'disabled')
    const bearer = 'manual-credential-stays-on-the-Mac'
    await server.syncPeerTelemetryServer(true, 0, bearer)
    port = server.getPeerServerPort()
    const origin = 'http://127.0.0.1:' + port
    const viewer = new LanPairing({
      storage: pc.storage, identity: identifier, name: () => 'PC',
      port: () => 0, canProbe: () => canProbe,
      candidates: () => [{ name: 'Orca Mac', target: 'http://192.168.1.10:19680', linkedDeviceId: binding }],
      canSave: () => saves.length === 0, save: async peer => { saves.push(peer) },
      find: async () => [{ name: 'Mac mini', target }],
      request: (url, auth, timeout, method) => {
        assert.ok(url.startsWith(target + '/pair'))
        return fetchPeerJson(origin + url.slice(target.length), auth, timeout, method)
      }
    })
    const connect = { action: 'connect' as const, target, linkedDeviceId: binding }
    canProbe = false
    assert.equal((await viewer.handle(connect)).error, 'disabled')
    assert.equal((await viewer.handle({ action: 'find' })).error, 'disabled')
    canProbe = true
    assert.equal((await viewer.handle({ action: 'find' })).candidates?.[0].linkedDeviceId, binding)
    assert.equal((await viewer.handle({ action: 'find' })).candidates?.length, 1)
    assert.equal((await viewer.handle({ ...connect, target: 'https://example.com' })).error, 'unavailable')
    assert.equal(await pc.secrets.get('lanViewerIdentity'), null)
    assert.equal((await viewer.handle(connect)).error, 'unavailable')
    assert.ok((await host.handle({ action: 'open' })).openUntil > Date.now())
    const waiting = await viewer.handle(connect)
    assert.equal(waiting.status, 'waiting')
    const { pending } = await host.handle({ action: 'state' })
    assert.equal(pending[0].name, 'PC')
    assert.equal(pending[0].code, waiting.code)
    assert.equal(saves.length, 0)
    const id = pending[0].id
    const data = origin + '/telemetry'
    await assert.rejects(() => fetchPeerJson(data, identifier.sign, 2000), /Unauthorized/)
    await host.handle({ action: 'deny', id })
    assert.equal((await viewer.handle({ action: 'poll' })).status, 'denied')
    await viewer.handle(connect)
    await viewer.handle({ action: 'cancel' })
    assert.equal((await host.handle({ action: 'state' })).pending.length, 0)
    await viewer.handle(connect)
    assert.equal((await host.handle({ action: 'approve', id: 'unknown' })).error, 'expired')
    await host.handle({ action: 'close' })
    assert.equal((await host.handle({ action: 'approve', id })).error, 'expired')
    await host.handle({ action: 'open' })
    await viewer.handle(connect)
    const approved = await host.handle({ action: 'approve', id })
    assert.equal(approved.openUntil, 0)
    assert.equal(approved.approved.length, 1)
    assert.equal((await viewer.handle({ action: 'poll' })).status, 'connected')
    assert.deepEqual(saves, [{ name: 'Mac mini', target, linkedDeviceId: binding }])
    assert.equal((await viewer.handle(connect)).error, 'conflict')
    assert.ok(!JSON.stringify([approved, waiting, saves]).includes(bearer))
    assert.ok(!JSON.stringify(await mac.storage.get('lanApprovedViewers')).includes('PRIVATE'))
    assert.equal(await mac.secrets.get('lanViewerIdentity'), null)

    // Both plugins restart. No prompts, pairing window or bearer are required.
    host = share()
    await host.restore()
    const restored = new LanIdentity(pc.secrets)
    assert.equal(await restored.ensure(false), waiting.code)
    for (const path of ['/telemetry', '/tokens?range=7d&agent=all', '/tokens/tick', '/avatars']) {
      const result = await fetchPeerJson<{ sentinel: string }>(origin + path, restored.sign, 2000)
      assert.equal(result.sentinel, 'Authorized')
    }
    const proof = restored.sign(data, 'GET')
    const send = async (url: string) => (await fetch(url, { headers: { authorization: proof } })).status
    assert.equal(await send(origin + '/tokens'), 401)
    assert.equal(await send(data), 200)
    assert.equal(await send(data), 401)
    await host.handle({ action: 'revoke', id })
    await assert.rejects(() => fetchPeerJson(data, restored.sign, 2000), /Unauthorized/)
    assert.equal((await fetchPeerJson<{ sentinel: string }>(data, bearer, 2000)).sentinel, 'Authorized')
    assert.deepEqual(await mac.storage.get('lanApprovedViewers'), [])

    // An SSH forward presents the viewer with a local HTTP socket. Exercise
    // the unmodified signed request path, including the forwarded Host header.
    loopbackOnly = true
    await server.syncPeerTelemetryServer(true, port, bearer, true)
    const forwarded: LanCandidate[] = []
    const tunnel = new LanPairing({
      storage: pc.storage, identity: restored, name: () => 'PC',
      port: () => 0, canProbe: () => true, candidates: () => [],
      canSave: () => true, save: async peer => { forwarded.push(peer) }
    })
    const manual = { action: 'connect' as const, target: 'localhost:' + port, linkedDeviceId: binding, alias: ' HomeMacMini ' }
    assert.equal((await tunnel.handle(manual)).error, 'unavailable')
    const before = discoveryOpens
    assert.ok(before > 0)
    const opened = await host.handle({ action: 'open' })
    assert.equal(discoveryOpens, before)
    assert.ok(opened.openUntil > Date.now() && opened.openUntil <= Date.now() + 120_000)
    const reply = await tunnel.handle(manual)
    assert.equal(reply.status, 'waiting')
    assert.deepEqual(forwarded, [])
    const pendingTunnel = (await host.handle({ action: 'state' })).pending[0]
    assert.equal(pendingTunnel.code, reply.code)
    await host.handle({ action: 'approve', id: pendingTunnel.id })
    assert.equal((await tunnel.handle({ action: 'poll' })).status, 'connected')
    assert.deepEqual(forwarded, [{ name: 'HomeMacMini', target: origin, linkedDeviceId: binding }])
    assert.equal((await fetchPeerJson<{ sentinel: string }>(origin + '/tokens', restored.sign, 2000)).sentinel, 'Authorized')
  } finally {
    host.close()
    await server.close()
  }
})
