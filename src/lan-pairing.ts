// Local control plane for LAN pairing. Only the signed enrollment and status
// requests are available on the LAN listener. Decisions are local panel RPCs.
import type { StorageApi } from 'orca/host'
import type { IncomingMessage } from 'node:http'
import { isLanIPv4, LanIdentity, LanVerifier, viewerCode } from './lan-auth'
import { findLanPeers, LanDiscovery } from './lan-discovery'
import { fetchPeerJson } from './peer-client'
import type { LanCandidate, LanPairingRequest, LanPairingState, LanViewer } from './types'

const STORAGE = 'lanApprovedViewers'
const WINDOW = 120_000
const cleanName = (name: string) => name.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 64)
type Reply = { status: 'waiting' | 'connected' | 'denied'; name?: string }

interface PairingOptions {
  storage: StorageApi
  identity: LanIdentity
  name(): string
  port(): number
  loopbackOnly?(): boolean
  canProbe(): boolean
  candidates(): LanCandidate[]
  canSave(peer: LanCandidate): boolean
  save(peer: LanCandidate): Promise<void>
  discovery?: Pick<LanDiscovery, 'open' | 'close'>
  find?: () => Promise<LanCandidate[]>
  request?: typeof fetchPeerJson
}

function pairingOrigin(target: string, allowLoopback = false): string | null {
  // Only an explicit address may target a local SSH forward. Match the literal
  // authority before URL normalization so alternate IP encodings cannot opt in.
  if (typeof target !== 'string') return null
  const parts = /^(?:http:\/\/)?([0-9.]+|localhost|\[::1\]):(\d{1,5})(?:\/(?:telemetry\/?)?)?$/i.exec(target)
  if (!parts) return null
  const host = parts[1].toLowerCase() === 'localhost' ? '127.0.0.1' : parts[1]
  const port = Number(parts[2])
  if (port < 1024 || port > 65535) return null
  if (!isLanIPv4(host) && !(allowLoopback && (host === '127.0.0.1' || host === '[::1]'))) return null
  return `http://${host}:${port}`
}

export class LanPairing {
  private discovery: Pick<LanDiscovery, 'open' | 'close'>
  private verifier = new LanVerifier()
  private pending = new Map<string, LanViewer>()
  private approved = new Map<string, LanViewer>()
  private openUntil = 0
  private timer?: ReturnType<typeof setTimeout>
  private outgoing?: { peer: LanCandidate; alias: string; expires: number; code: string }
  private writing = false

  constructor(private opts: PairingOptions) {
    this.discovery = opts.discovery ?? new LanDiscovery()
  }

  async restore(): Promise<void> {
    const saved = await this.opts.storage.get(STORAGE)
    if (!Array.isArray(saved)) return
    for (const item of saved.slice(0, 32)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const { id, name } = item
      if (typeof id === 'string' && /^[\w-]{59}$/.test(id) && typeof name === 'string') {
        this.approved.set(id, { id, name: cleanName(name), code: viewerCode(id) })
      }
    }
  }

  close(): void {
    clearTimeout(this.timer)
    this.openUntil = 0
    this.discovery.close()
    this.pending.clear()
  }

  cancel(): void {
    this.outgoing = undefined
  }

  private state(extra: Partial<LanPairingState> = {}): LanPairingState {
    if (this.openUntil && Date.now() >= this.openUntil) this.close()
    return { openUntil: this.openUntil, pending: [...this.pending.values()], approved: [...this.approved.values()], ...extra }
  }

  // Never return the manual bearer, a private key, or any other viewer's details.
  authorize(req: IncomingMessage): boolean | Reply {
    if (!this.opts.port()) return false
    const enroll = req.method === 'POST' && req.url?.startsWith('/pair?')
    const poll = req.method === 'GET' && req.url === '/pair/status'
    const cancel = req.method === 'POST' && req.url === '/pair/cancel'
    if (!enroll && !cancel && req.method !== 'GET') return false
    const accepting = Date.now() < this.openUntil
    const id = this.verifier.verify(req, key =>
      this.approved.has(key) || Boolean(enroll && accepting) || ((poll || cancel) && this.pending.has(key)))
    if (!id) return false
    if (cancel) {
      this.pending.delete(id)
      return { status: 'denied' }
    }
    if (!enroll && !poll) return this.approved.has(id)
    if (this.approved.has(id)) return { status: 'connected', name: this.opts.name() }
    if (enroll && accepting && !this.pending.has(id)) {
      if (this.pending.size >= 5 || this.approved.size >= 32) return { status: 'denied' }
      const name = cleanName(new URLSearchParams(req.url!.slice(6)).get('name') || '')
      if (!name) return false
      this.pending.set(id, { id, name, code: viewerCode(id) })
    }
    return { status: accepting && this.pending.has(id) ? 'waiting' : 'denied' }
  }

  async handle(input: LanPairingRequest): Promise<LanPairingState> {
    const id = input?.id || ''
    switch (input?.action) {
      case 'state': return this.state()
      case 'open': {
        const port = this.opts.port()
        if (!port) return this.state({ error: 'disabled' })
        this.close()
        this.openUntil = Date.now() + WINDOW
        this.timer = setTimeout(() => this.close(), WINDOW)
        // SSH clients enter their forwarded port explicitly. The approval window
        // still applies, but there is no LAN service to advertise.
        if (this.opts.loopbackOnly?.()) return this.state()
        try {
          await this.discovery.open(this.opts.name(), port)
          return this.state()
        } catch {
          // A paired server's direct address still works if multicast is blocked.
          return this.state({ error: 'discovery' })
        }
      }
      case 'close': this.close(); return this.state()
      case 'deny':
        this.pending.delete(id)
        return this.state()
      case 'approve':
      case 'revoke': {
        if (this.writing) return this.state({ error: 'conflict' })
        const next = new Map(this.approved)
        if (input.action === 'approve') {
          const viewer = this.pending.get(id)
          if (!viewer || !this.opts.port() || Date.now() >= this.openUntil) return this.state({ error: 'expired' })
          next.set(id, viewer)
        } else next.delete(id)
        this.writing = true
        try {
          await this.opts.storage.set(STORAGE, [...next.values()].map(({ id, name }) => ({ id, name })))
          this.approved = next
          if (input.action === 'approve') this.close()
          return this.state()
        } finally {
          this.writing = false
        }
      }
      case 'cancel': {
        const attempt = this.outgoing
        this.cancel()
        if (attempt && this.opts.canProbe() && Date.now() < attempt.expires) {
          const request = this.opts.request ?? fetchPeerJson
          await request(attempt.peer.target + '/pair/cancel', this.opts.identity.sign, 1500, 'POST').catch(() => {})
        }
        return this.state()
      }
    }
    if (!this.opts.canProbe()) return this.state({ error: 'disabled' })
    if (input.action === 'find') {
      const nearby = await (this.opts.find ?? findLanPeers)().catch(() => [])
      if (!this.opts.canProbe()) return this.state({ error: 'disabled' })
      const known = this.opts.candidates().filter(c => !input.linkedDeviceId || c.linkedDeviceId === input.linkedDeviceId)
      const candidates = new Map<string, LanCandidate>()
      for (const item of [...nearby, ...known]) {
        const target = pairingOrigin(item.target)
        if (!target || candidates.has(target)) continue
        const sameHost = (p: LanCandidate) => new URL(p.target).hostname === new URL(target).hostname
        const matches = known.filter(sameHost)
        if (known.includes(item) && nearby.some(sameHost)) continue
        const linkedDeviceId = input.linkedDeviceId || (matches.length === 1 ? matches[0].linkedDeviceId : null)
        const peer = { name: item.name, target, ...(linkedDeviceId ? { linkedDeviceId } : {}) }
        if (this.opts.canSave(peer)) candidates.set(target, peer)
      }
      return this.state({ candidates: [...candidates.values()] })
    }
    if (input.action === 'connect') {
      const target = pairingOrigin(input.target || '', true)
      if (!target) return this.state({ error: 'unavailable' })
      const peer = { name: new URL(target).hostname, target, linkedDeviceId: input.linkedDeviceId }
      if (!this.opts.canSave(peer)) return this.state({ error: 'conflict' })
      let code: string
      try {
        code = await this.opts.identity.ensure(true)
      } catch {
        return this.state({ error: 'keychain' })
      }
      // Keep the viewer's label local across the confirmation round trip.
      const alias = typeof input.alias === 'string' ? cleanName(input.alias) : ''
      this.outgoing = { peer, alias, code, expires: Date.now() + WINDOW }
    } else if (input.action !== 'poll') return this.state({ error: 'unavailable' })

    const attempt = this.outgoing
    if (!attempt || Date.now() >= attempt.expires) return this.state({ error: 'expired' })
    if (!this.opts.canProbe()) return this.state({ error: 'disabled' })
    const start = input.action === 'connect'
    const path = start ? '/pair?' + new URLSearchParams({ name: cleanName(this.opts.name()) }).toString() : '/pair/status'
    try {
      const request = this.opts.request ?? fetchPeerJson
      const reply = await request<Reply>(attempt.peer.target + path, this.opts.identity.sign, 4000, start ? 'POST' : 'GET')
      if (attempt !== this.outgoing || Date.now() >= attempt.expires) return this.state({ error: 'expired' })
      if (!this.opts.canProbe()) return this.state({ error: 'disabled' })
      if (reply?.status === 'waiting') return this.state({ status: 'waiting', code: attempt.code })
      this.cancel()
      if (reply?.status !== 'connected' || typeof reply.name !== 'string') return this.state({ status: 'denied' })
      if (!this.opts.canSave(attempt.peer)) return this.state({ error: 'conflict' })
      await this.opts.save({ ...attempt.peer, name: attempt.alias || cleanName(reply.name) || attempt.peer.name })
      return this.state({ status: 'connected' })
    } catch (error) {
      if (this.outgoing === attempt) this.cancel()
      const unauthorized = (error as { statusCode?: number })?.statusCode === 401
      if (unauthorized && !start) return this.state({ status: 'denied' })
      return this.state({ error: unauthorized ? 'unavailable' : 'unreachable' })
    }
  }
}
