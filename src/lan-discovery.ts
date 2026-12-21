// Discovery only exchanges a nonce, display name and TCP port. A reply is a
// candidate for the user to select, never a grant or an instruction to connect.
import { randomBytes } from 'node:crypto'
import { createSocket, type Socket } from 'node:dgram'
import { networkInterfaces } from 'node:os'
import { isLanIPv4 } from './lan-auth'

const GROUP = '239.255.76.80'
const PORT = 19681
const QUERY = 'pulse-monitor/1 discover '
const validPort = (port: number) => Number.isInteger(port) && port >= 1024 && port <= 65535
const label = (name: string) => name.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 64)

const network = {
  createSocket,
  addresses(): string[] {
    const addresses = new Set<string>()
    for (const [name, entries] of Object.entries(networkInterfaces())) {
      if (/^(utun|tun\d|tap\d|wg\d|tailscale|docker)/i.test(name)) continue
      for (const entry of entries ?? []) {
        if (entry.family === 'IPv4' && !entry.internal && isLanIPv4(entry.address)) addresses.add(entry.address)
      }
    }
    return [...addresses].slice(0, 16)
  }
}

function closeSocket(socket: Socket): void {
  try { socket.close() } catch { /* Already closed or bind failed. */ }
}

/** Listen only during the sharing machine's explicit pairing window. */
export class LanDiscovery {
  private socket: Socket | null = null

  constructor(private net = network) {}

  async open(name: string, port: number): Promise<void> {
    this.close()
    if (!validPort(port)) throw new Error('Invalid LAN telemetry port')
    const addresses = this.net.addresses()
    if (!addresses.length) throw new Error('No private LAN interface')
    const socket = this.net.createSocket({ type: 'udp4', reuseAddr: true })
    this.socket = socket
    const displayName = label(name) || 'Pulse Monitor'
    let budget = 0
    let refill = 0
    socket.on('message', (packet, sender) => {
      if (this.socket !== socket || packet.length !== QUERY.length + 32 ||
          !isLanIPv4(sender.address) || addresses.includes(sender.address) || !validPort(sender.port)) return
      const text = packet.toString('utf8')
      const nonce = text.slice(QUERY.length)
      if (!text.startsWith(QUERY) || !/^[0-9a-f]{32}$/.test(nonce)) return
      const now = Date.now()
      if (now >= refill) { budget = 16; refill = now + 1000 }
      if (budget <= 0) return
      budget--
      const reply = JSON.stringify({ nonce, name: displayName, port })
      socket.send(reply, sender.port, sender.address, () => {})
    })
    await new Promise<void>((resolve, reject) => {
      const fail = (error: Error) => {
        if (this.socket === socket) this.close()
        reject(error)
      }
      socket.on('error', fail)
      socket.bind(PORT, '0.0.0.0', () => {
        if (this.socket !== socket) return reject(new Error('Discovery cancelled'))
        let joined = false
        for (const address of addresses) {
          try {
            socket.addMembership(GROUP, address)
            joined = true
          } catch { /* Other interfaces may still support multicast. */ }
        }
        if (!joined) return fail(new Error('LAN multicast unavailable'))
        try { socket.setTTL(1) } catch (error) { return fail(error as Error) }
        resolve()
      })
    })
  }

  close(): void {
    if (this.socket) closeSocket(this.socket)
    this.socket = null
  }
}

/** One short search on the viewer. No periodic traffic or subnet scans. */
export async function findLanPeers(net = network): Promise<Array<{ name: string; target: string }>> {
  const addresses = net.addresses()
  const nonce = randomBytes(16).toString('hex')
  const peers = new Map<string, { name: string; target: string }>()
  await Promise.all(addresses.map(address => new Promise<void>(resolve => {
    const socket = net.createSocket({ type: 'udp4' })
    let retry: ReturnType<typeof setTimeout> | undefined
    let closed = false
    const finish = () => {
      if (closed) return
      closed = true
      clearTimeout(retry)
      clearTimeout(deadline)
      closeSocket(socket)
      resolve()
    }
    const deadline = setTimeout(finish, 1200)
    socket.on('error', finish)
    socket.on('message', (packet, sender) => {
      if (closed || peers.size >= 32 || packet.length > 512 || sender.port !== PORT ||
          !isLanIPv4(sender.address) || addresses.includes(sender.address)) return
      try {
        const data = JSON.parse(packet.toString('utf8'))
        if (data?.nonce !== nonce || typeof data.name !== 'string' || !validPort(data.port)) return
        const target = 'http://' + sender.address + ':' + data.port
        peers.set(target, { target, name: label(data.name) || sender.address })
      } catch { /* Ignore unrelated datagrams. */ }
    })
    socket.bind(0, address, () => {
      if (closed) return
      try {
        socket.setMulticastInterface(address)
        socket.setMulticastTTL(1)
        const send = () => socket.send(QUERY + nonce, PORT, GROUP, err => { if (err) finish() })
        send()
        if (!closed) retry = setTimeout(send, 400)
      } catch { finish() }
    })
  })))
  return [...peers.values()]
}
