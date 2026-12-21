// A viewer proves possession of its own key. The sharing machine stores only
// the public key that the user approved after comparing the two displays.
import * as crypto from 'node:crypto'
import type { SecretsApi } from 'orca/host'
import type { IncomingMessage } from 'node:http'

const KEY = 'lanViewerIdentity'
const CLOCK_WINDOW = 60_000
const SIGNATURE = /^Pulse1 ([A-Za-z0-9_-]{59})\.(\d{13})\.([a-f0-9]{32})\.([A-Za-z0-9_-]{86})$/

export function isLanIPv4(address: string): boolean {
  const octets = address.split('.')
  return octets.length === 4 && octets.every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255) &&
    (octets[0] === '10' || (octets[0] === '192' && octets[1] === '168') ||
     (octets[0] === '172' && Number(octets[1]) >= 16 && Number(octets[1]) <= 31))
}

export function viewerCode(id: string): string {
  const digest = crypto.createHash('sha256').update(id).digest('hex').slice(0, 12).toUpperCase()
  return digest.slice(0, 4) + ' ' + digest.slice(4, 8) + ' ' + digest.slice(8)
}

function message(method: string, authority: string, path: string, proof: string): Buffer {
  return Buffer.from(JSON.stringify(['Pulse1', method, authority, path, proof]))
}

function publicId(key: crypto.KeyObject): string {
  return key.export({ type: 'spki', format: 'der' }).toString('base64url')
}

export class LanIdentity {
  private key?: crypto.KeyObject
  private loading?: Promise<void>
  private id = ''

  constructor(private secrets: SecretsApi) {}

  async ensure(create: boolean): Promise<string> {
    if (!this.key) {
      this.loading ??= this.load(create).finally(() => { this.loading = undefined })
      await this.loading
    }
    return viewerCode(this.id)
  }

  private async load(create: boolean): Promise<void> {
    const pem = await this.secrets.get(KEY)
    if (!pem && !create) throw new Error('No saved LAN identity')
    const key = pem ? crypto.createPrivateKey(pem) : crypto.generateKeyPairSync('ed25519').privateKey
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('Invalid LAN identity')
    if (!pem) await this.secrets.set(KEY, key.export({ type: 'pkcs8', format: 'pem' }))
    this.id = publicId(crypto.createPublicKey(key))
    this.key = key
  }

  readonly sign = (url: string, method: string): string => {
    if (!this.key) throw new Error('LAN identity unavailable')
    const { host, pathname, search } = new URL(url)
    const proof = [this.id, Date.now(), crypto.randomBytes(16).toString('hex')].join('.')
    const signature = crypto.sign(null, message(method, host, pathname + search, proof), this.key)
    return 'Pulse1 ' + proof + '.' + signature.toString('base64url')
  }
}

export class LanVerifier {
  // Nonces stay in the cache until their signed timestamps leave the window.
  private used = new Map<string, number>()
  private budget = 0
  private nextReset = 0

  verify(req: IncomingMessage, permitted: (id: string) => boolean): string | null {
    const address = req.socket.remoteAddress || ''
    if (address !== '127.0.0.1' && !isLanIPv4(address)) return null
    const host = req.headers.host
    const auth = req.headers.authorization
    if (!req.method || !req.url || host == null || typeof host !== 'string' || typeof auth !== 'string') return null
    const parsed = SIGNATURE.exec(auth)
    if (!parsed) return null
    const [, id, timestamp, nonce, signature] = parsed
    const now = Date.now()
    if (Math.abs(now - Number(timestamp)) > CLOCK_WINDOW || this.used.has(nonce) || !permitted(id)) return null
    if (now >= this.nextReset) {
      this.nextReset = now + 1000
      this.budget = 100
      for (const [key, expires] of this.used) if (expires < now) this.used.delete(key)
    }
    if (this.budget-- <= 0 || this.used.size >= 8192) return null
    try {
      const key = crypto.createPublicKey({ key: Buffer.from(id, 'base64url'), format: 'der', type: 'spki' })
      if (key.asymmetricKeyType !== 'ed25519' || publicId(key) !== id) return null
      const bytes = message(req.method, host, req.url, [id, timestamp, nonce].join('.'))
      if (!crypto.verify(null, bytes, key, Buffer.from(signature, 'base64url'))) return null
      this.used.set(nonce, Number(timestamp) + CLOCK_WINDOW)
      return id
    } catch {
      return null
    }
  }
}
