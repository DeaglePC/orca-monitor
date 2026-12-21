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

const discovery = { open: async () => {}, close() {} }

test('LAN approval, signed data, restart and revocation across real loopback HTTP without exchanging the bearer', async () => {
  const mac = store()
  const pc = store()
  const identifier = new LanIdentity(pc.secrets)
  const target = 'http://192.168.1.10:20202'
  const binding = 'env:mac'
  let port = 0
  let canProbe = true
  const saves: LanCandidate[] = []
  const share = () => new LanPairing({
    storage: mac.storage, identity: new LanIdentity(mac.secrets), name: () => 'Mac mini',
    port: () => port, canProbe: () => false, candidates: () => [],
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
  } finally {
    host.close()
    await server.close()
  }
})
