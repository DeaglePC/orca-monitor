import { assert, test } from 'orca/testing'
import type { Socket } from 'node:dgram'
import { findLanPeers, LanDiscovery } from './lan-discovery'

// Pass packets between two workers in memory, never bind a socket or multicast
// on the developer's network.
function endpoint(address: string) {
  let receive: (packet: Buffer, sender: { address: string; port: number }) => void = () => {}
  const sent: { message: string; port: number; address: string }[] = []
  let closed = false
  const socket: Socket = {
    bind: (_port, _address, ready) => ready(),
    addMembership() {},
    setTTL() {},
    setMulticastTTL() {},
    setMulticastInterface() {},
    on(event: string, callback: unknown) {
      if (event === 'message') receive = callback as typeof receive
    },
    send(message, port, address, callback) {
      sent.push({ message, port, address })
      callback(null)
    },
    close() { closed = true }
  }
  return {
    net: { createSocket: () => socket, addresses: () => [address] },
    sent, closed: () => closed,
    deliver: (data: string, from: string, port: number) => receive(Buffer.from(data), { address: from, port })
  }
}

test('LAN discovery binds replies to this search and uses only the actual private sender address', async () => {
  const mac = endpoint('192.168.1.10')
  const pc = endpoint('192.168.1.20')
  const discovery = new LanDiscovery(mac.net)
  await discovery.open('Studio Mac', 20888)
  try {
    const result = findLanPeers(pc.net)
    const query = pc.sent[0]
    mac.deliver(query.message, '203.0.113.1', 32100)
    mac.deliver('noise', '192.168.1.20', 32100)
    assert.equal(mac.sent.length, 0)
    mac.deliver(query.message, '192.168.1.20', 32100)
    const reply = mac.sent[0]
    assert.equal(reply.address, '192.168.1.20')
    assert.equal(reply.port, 32100)
    const data = JSON.parse(reply.message)
    assert.deepEqual(Object.keys(data).sort(), ['name', 'nonce', 'port'])
    pc.deliver(reply.message, '203.0.113.1', query.port)
    pc.deliver(reply.message, '192.168.1.20', query.port)
    pc.deliver(JSON.stringify({ ...data, nonce: 'stale' }), '192.168.1.11', query.port)
    pc.deliver(JSON.stringify({ ...data, port: 22 }), '192.168.1.12', query.port)
    pc.deliver(reply.message, '192.168.1.10', query.port)
    pc.deliver(JSON.stringify({ ...data, target: 'https://example.invalid' }), '192.168.1.10', query.port)
    assert.deepEqual(await result, [{ name: 'Studio Mac', target: 'http://192.168.1.10:20888' }])
    assert.ok(pc.closed())
    discovery.close()
    assert.ok(mac.closed())
    mac.deliver(query.message, '192.168.1.20', 32100)
    assert.equal(mac.sent.length, 1)
  } finally {
    discovery.close()
  }
})
