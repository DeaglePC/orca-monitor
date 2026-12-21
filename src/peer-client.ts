// HTTP/HTTPS client & URL normalization for Pulse Monitor LAN peer endpoints.
// Fetches remote machine token snapshots, live tok/s ticks, and bot avatars over LAN with Bearer Token auth.

import * as http from 'node:http'
import * as https from 'node:https'
import type { PeerTokenSnapshot, PeerTokenTickResponse, RangePreset } from './types'

// Signed requests stay in the worker. Only a boolean is saved with the machine.
export type PeerAuth = string | ((url: string, method: string) => string) | undefined

export interface RemotePeerEndpoint {
  id: string
  name: string
  target: string
  token?: PeerAuth
}

export class PeerRequestError extends Error {
  readonly code: 'peer_unauthorized' | 'peer_upgrade_required' | 'peer_unreachable' | 'peer_invalid_response'
  readonly statusCode?: number

  constructor(
    code: PeerRequestError['code'],
    message: string,
    statusCode?: number
  ) {
    super(message)
    this.name = 'PeerRequestError'
    this.code = code
    this.statusCode = statusCode
  }
}

/**
 * Normalizes a user-supplied LAN target (e.g. `192.168.31.10:19680`,
 * `http://192.168.31.10:19680/telemetry`, `https://mac-mini.local:19680/tokens/`)
 * into a clean base origin URL (`http://192.168.31.10:19680`).
 */
export function normalizePeerBaseUrl(rawTarget: string): string {
  const trimmed = rawTarget.trim()
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
  try {
    const parsed = new URL(withScheme)
    let cleanPath = parsed.pathname.replace(/\/+$/, '')
    cleanPath = cleanPath.replace(/\/(telemetry|tokens(?:\/tick)?|avatars)$/i, '')
    return `${parsed.protocol}//${parsed.host}${cleanPath}`
  } catch {
    return withScheme
      .replace(/\/+$/, '')
      .replace(/\/(telemetry|tokens(?:\/tick)?|avatars)$/i, '')
  }
}

export function resolvePeerEndpoint(rawTarget: string, endpointPath: string): string {
  const base = normalizePeerBaseUrl(rawTarget)
  const suffix = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`
  return `${base}${suffix}`
}

export function fetchPeerJson<T>(url: string, token: PeerAuth, timeoutMs: number, method: 'GET' | 'POST' = 'GET'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const mod = url.startsWith('https://') ? https : http
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (typeof token === 'function') headers.Authorization = token(url, method)
    else if (token) headers.Authorization = `Bearer ${token}`
    const req = mod.request(url, { method, headers, timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = []
      let totalBytes = 0
      const maxBytes = 4 * 1024 * 1024 // 4 MiB safety ceiling
      res.on('data', (c: Buffer) => {
        totalBytes += c.length
        if (totalBytes > maxBytes) {
          req.destroy()
          reject(new PeerRequestError('peer_invalid_response', 'Peer response exceeded 4 MiB limit'))
          return
        }
        chunks.push(c)
      })
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        const status = res.statusCode ?? 500
        if (status === 401 || status === 403) {
          reject(new PeerRequestError('peer_unauthorized', `HTTP ${status}: Unauthorized`, status))
          return
        }
        if (status === 404) {
          reject(
            new PeerRequestError(
              'peer_upgrade_required',
              'HTTP 404: Peer does not expose this endpoint yet (update Pulse Monitor on the remote machine to v1.4.0+)',
              status
            )
          )
          return
        }
        if (status >= 400) {
          reject(new PeerRequestError('peer_unreachable', `HTTP ${status}: ${text.slice(0, 120)}`, status))
          return
        }
        try {
          resolve(JSON.parse(text) as T)
        } catch (err) {
          reject(
            new PeerRequestError(
              'peer_invalid_response',
              `Invalid JSON from peer: ${err instanceof Error ? err.message : String(err)}`
            )
          )
        }
      })
      res.on('error', (err) => {
        reject(new PeerRequestError('peer_unreachable', err?.message || 'Peer unreachable'))
      })
    })
    req.on('timeout', () => {
      req.destroy()
      reject(new PeerRequestError('peer_unreachable', 'LAN peer request timed out'))
    })
    req.on('error', (err) => {
      reject(new PeerRequestError('peer_unreachable', err?.message || 'Peer unreachable'))
    })
    req.end()
  })
}

const AVATAR_CACHE_TTL_MS = 60_000

// Match the local thumbnail limit (64 KiB, base64-encoded). The isolated
// panel independently applies this allowlist at the rendering boundary.
function isAvatarUri(value: unknown): value is string {
  const maxBytes = 64 * 1024
  if (typeof value !== 'string' || value.length > 24 + Math.ceil(maxBytes / 3) * 4) return false
  const match = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)
  if (!match || match[1].length % 4 !== 0) return false
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  return match[1].length / 4 * 3 - padding <= maxBytes
}

export class RemotePeerTokenClient {
  private avatarCache = new Map<string, { fetchedAt: number; avatars: Record<string, string> }>()

  async fetchTokenSnapshot(
    peer: RemotePeerEndpoint,
    opts: { range: RangePreset; agent: string; focusDate?: string | null; forceRefresh?: boolean },
    timeoutMs: number
  ): Promise<PeerTokenSnapshot> {
    const qs = new URLSearchParams({
      range: opts.range,
      agent: opts.agent || 'all'
    })
    if (opts.focusDate) qs.set('focusDate', opts.focusDate)
    if (opts.forceRefresh) qs.set('forceRefresh', '1')
    const url = `${resolvePeerEndpoint(peer.target, '/tokens')}?${qs.toString()}`
    const data = await fetchPeerJson<PeerTokenSnapshot>(url, peer.token, Math.max(timeoutMs, 6_000))
    if (!data || !data.summary || !Array.isArray(data.bots)) {
      throw new PeerRequestError('peer_invalid_response', 'Invalid token snapshot payload from LAN peer')
    }
    return data
  }

  async fetchTokenTick(
    peer: RemotePeerEndpoint,
    opts: { range: RangePreset; agent: string; focusDate?: string | null },
    timeoutMs: number
  ): Promise<PeerTokenTickResponse> {
    const qs = new URLSearchParams({
      range: opts.range,
      agent: opts.agent || 'all'
    })
    if (opts.focusDate) qs.set('focusDate', opts.focusDate)
    const url = `${resolvePeerEndpoint(peer.target, '/tokens/tick')}?${qs.toString()}`
    const data = await fetchPeerJson<PeerTokenTickResponse>(url, peer.token, timeoutMs)
    if (!data || !data.summary) {
      throw new PeerRequestError('peer_invalid_response', 'Invalid token tick payload from LAN peer')
    }
    return data
  }

  async fetchAvatars(
    peer: RemotePeerEndpoint,
    timeoutMs: number,
    forceRefresh = false
  ): Promise<Record<string, string>> {
    const cacheKey = `${peer.id}::${normalizePeerBaseUrl(peer.target)}`
    const cached = this.avatarCache.get(cacheKey)
    if (!forceRefresh && cached && Date.now() - cached.fetchedAt < AVATAR_CACHE_TTL_MS) {
      return cached.avatars
    }
    const url = resolvePeerEndpoint(peer.target, '/avatars')
    const res = await fetchPeerJson<{ avatars?: Record<string, unknown> }>(url, peer.token, Math.max(timeoutMs, 6_000))
    if (!res?.avatars || typeof res.avatars !== 'object' || Array.isArray(res.avatars)) {
      throw new PeerRequestError('peer_invalid_response', 'Invalid avatar response from peer')
    }
    const avatars: Record<string, string> = Object.create(null)
    for (const [id, uri] of Object.entries(res.avatars)) {
      if (isAvatarUri(uri)) avatars[id] = uri
    }
    this.avatarCache.set(cacheKey, { fetchedAt: Date.now(), avatars })
    return avatars
  }

  clearAvatarCache(peerId?: string): void {
    if (!peerId) {
      this.avatarCache.clear()
      return
    }
    for (const key of this.avatarCache.keys()) {
      if (key.startsWith(`${peerId}::`)) this.avatarCache.delete(key)
    }
  }
}
