// Persistent local cache for remote machine telemetry & token snapshots.
// Backed by Orca's `storage:own` API so cached remote snapshots survive restarts,
// render immediately before live network requests finish, and are never wiped on offline/timeout failures.

import type { JsonValue, StorageApi } from 'orca/host'
import type { MachineMetrics, PeerTokenSnapshot, RangePreset } from './types'

const MACHINE_CACHE_KEY = 'remoteMachineCache.v1'
const TOKEN_CACHE_PREFIX = 'remoteTokenCache.v1:'
const AVATAR_CACHE_PREFIX = 'remoteAvatarCache.v1:'
const MAX_QUERIES_PER_PEER = 10
const MAX_AVATAR_CACHE_BYTES = 512 * 1024

export interface CachedTokenEntry {
  cachedAt: number
  lastSyncedAt: number
  snapshot: PeerTokenSnapshot
}

export interface CachedMachineEntry {
  cachedAt: number
  lastSyncedAt: number
  metrics: MachineMetrics
}

interface StoredPeerTokenMap {
  schemaVersion: 1
  lastSyncedAt: number
  entries: Record<string, CachedTokenEntry>
}

interface StoredMachineCache {
  schemaVersion: 1
  machines: Record<string, CachedMachineEntry>
}

interface StoredAvatarCache {
  schemaVersion: 1
  cachedAt: number
  avatars: Record<string, string>
}

export function makeTokenCacheQueryKey(opts: {
  range: RangePreset
  agent?: string
  focusDate?: string | null
}): string {
  return `${opts.range}|${opts.agent || 'all'}|${opts.focusDate || ''}`
}

/** Returns a deep-cloned snapshot with transient live rates cleared so cached data never masquerades as real-time streaming. */
export function sanitizeCachedTokenSnapshot(snapshot: PeerTokenSnapshot): PeerTokenSnapshot {
  const copy = JSON.parse(JSON.stringify(snapshot)) as PeerTokenSnapshot
  copy.summary = {
    ...copy.summary,
    liveSpeedTps: 0,
    liveOutputSpeedTps: 0,
    activeStreams: 0
  }
  copy.activeStreams = []
  copy.speedSeries = []
  if (Array.isArray(copy.bots)) {
    for (const b of copy.bots) {
      b.active = false
      b.liveSpeedTps = 0
      b.liveOutputSpeedTps = 0
    }
  }
  if (Array.isArray(copy.projects)) {
    for (const p of copy.projects) {
      p.active = false
      p.liveSpeedTps = 0
      p.liveOutputSpeedTps = 0
    }
  }
  if (Array.isArray(copy.models)) {
    for (const m of copy.models) {
      m.liveSpeedTps = 0
    }
  }
  return copy
}

export class RemoteCacheStore {
  private machineCache = new Map<string, CachedMachineEntry>()
  private tokenCache = new Map<string, StoredPeerTokenMap>()
  private loadedTokenPeers = new Set<string>()
  private avatarCache = new Map<string, StoredAvatarCache>()
  private loadedAvatarPeers = new Set<string>()
  private machineWriteChain = Promise.resolve()
  private tokenWriteChains = new Map<string, Promise<void>>()

  constructor(private storage: StorageApi) {}

  async loadMachines(): Promise<Map<string, CachedMachineEntry>> {
    try {
      const raw = (await this.storage.get(MACHINE_CACHE_KEY)) as StoredMachineCache | null | undefined
      if (raw && raw.schemaVersion === 1 && raw.machines && typeof raw.machines === 'object') {
        for (const [id, entry] of Object.entries(raw.machines)) {
          if (
            id &&
            id !== 'local' &&
            entry &&
            typeof entry === 'object' &&
            typeof entry.lastSyncedAt === 'number' &&
            entry.metrics &&
            typeof entry.metrics === 'object'
          ) {
            this.machineCache.set(id, {
              cachedAt: typeof entry.cachedAt === 'number' ? entry.cachedAt : entry.lastSyncedAt,
              lastSyncedAt: entry.lastSyncedAt,
              metrics: entry.metrics
            })
          }
        }
      }
    } catch {
      // Ignore storage read errors; keep in-memory map
    }
    return new Map(this.machineCache)
  }

  getCachedMachine(machineId: string): CachedMachineEntry | null {
    return this.machineCache.get(machineId) ?? null
  }

  getAllCachedMachines(): Map<string, CachedMachineEntry> {
    return new Map(this.machineCache)
  }

  /** Persists a successful remote machine health snapshot. Never call with failed/empty metrics. */
  async saveMachine(machineId: string, metrics: MachineMetrics, syncedAt = Date.now()): Promise<void> {
    if (!machineId || machineId === 'local') return
    const cloned = JSON.parse(JSON.stringify(metrics)) as MachineMetrics
    cloned.syncing = false
    cloned.isCached = false
    cloned.lastSyncedAt = syncedAt
    this.machineCache.set(machineId, {
      cachedAt: syncedAt,
      lastSyncedAt: syncedAt,
      metrics: cloned
    })
    await this.flushMachines()
  }

  async deleteMachine(machineId: string): Promise<void> {
    if (!machineId) return
    const hadMachine = this.machineCache.delete(machineId)
    this.tokenCache.delete(machineId)
    this.loadedTokenPeers.delete(machineId)
    this.avatarCache.delete(machineId)
    this.loadedAvatarPeers.delete(machineId)
    const tasks: Promise<unknown>[] = [
      this.storage.delete(TOKEN_CACHE_PREFIX + encodeURIComponent(machineId)).catch(() => {}),
      this.storage.delete(AVATAR_CACHE_PREFIX + encodeURIComponent(machineId)).catch(() => {})
    ]
    if (hadMachine) tasks.push(this.flushMachines())
    await Promise.all(tasks)
  }

  private async flushMachines(): Promise<void> {
    const write = this.machineWriteChain.then(async () => {
      const payload: StoredMachineCache = {
        schemaVersion: 1,
        machines: Object.fromEntries(this.machineCache.entries())
      }
      await this.storage.set(MACHINE_CACHE_KEY, payload as unknown as JsonValue)
    })
    this.machineWriteChain = write.catch(() => {})
    await write
  }

  private async ensurePeerTokensLoaded(sourceId: string): Promise<StoredPeerTokenMap | null> {
    if (this.loadedTokenPeers.has(sourceId)) {
      return this.tokenCache.get(sourceId) ?? null
    }
    this.loadedTokenPeers.add(sourceId)
    try {
      const raw = (await this.storage.get(TOKEN_CACHE_PREFIX + encodeURIComponent(sourceId))) as
        | StoredPeerTokenMap
        | null
        | undefined
      if (raw && raw.schemaVersion === 1 && raw.entries && typeof raw.entries === 'object') {
        const cleanEntries: Record<string, CachedTokenEntry> = {}
        for (const [k, v] of Object.entries(raw.entries)) {
          if (v && typeof v === 'object' && v.snapshot && typeof v.lastSyncedAt === 'number') {
            cleanEntries[k] = {
              cachedAt: typeof v.cachedAt === 'number' ? v.cachedAt : v.lastSyncedAt,
              lastSyncedAt: v.lastSyncedAt,
              snapshot: v.snapshot
            }
          }
        }
        const stored: StoredPeerTokenMap = {
          schemaVersion: 1,
          lastSyncedAt: typeof raw.lastSyncedAt === 'number' ? raw.lastSyncedAt : 0,
          entries: cleanEntries
        }
        this.tokenCache.set(sourceId, stored)
        return stored
      }
    } catch {
      // Ignore corrupt/missing cache entries
    }
    return null
  }

  async getTokenSnapshot(
    sourceId: string,
    opts: { range: RangePreset; agent?: string; focusDate?: string | null }
  ): Promise<CachedTokenEntry | null> {
    if (!sourceId || sourceId === 'local' || sourceId === 'all') return null
    const map = await this.ensurePeerTokensLoaded(sourceId)
    if (!map) return null
    const key = makeTokenCacheQueryKey(opts)
    const hit = map.entries[key]
    if (!hit) return null
    return {
      cachedAt: hit.cachedAt,
      lastSyncedAt: hit.lastSyncedAt,
      snapshot: sanitizeCachedTokenSnapshot(hit.snapshot)
    }
  }

  /** Returns the latest known sync timestamp for a peer across any cached query or machine metrics. */
  getPeerLastSyncedAt(sourceId: string): number | null {
    const tokenTs = this.tokenCache.get(sourceId)?.lastSyncedAt ?? 0
    const machineTs = this.machineCache.get(sourceId)?.lastSyncedAt ?? 0
    const best = Math.max(tokenTs, machineTs)
    return best > 0 ? best : null
  }

  hasAnyTokenCache(sourceId: string): boolean {
    const map = this.tokenCache.get(sourceId)
    return Boolean(map && Object.keys(map.entries).length > 0)
  }

  async preloadPeers(sourceIds: string[]): Promise<void> {
    await Promise.all(sourceIds.map((id) => this.ensurePeerTokensLoaded(id)))
  }

  /** Persists a successful remote token snapshot. Never call when a remote fetch failed. */
  async saveTokenSnapshot(
    sourceId: string,
    opts: { range: RangePreset; agent?: string; focusDate?: string | null },
    snapshot: PeerTokenSnapshot,
    syncedAt = Date.now()
  ): Promise<void> {
    if (!sourceId || sourceId === 'local' || sourceId === 'all') return
    const existing = (await this.ensurePeerTokensLoaded(sourceId)) ?? {
      schemaVersion: 1 as const,
      lastSyncedAt: 0,
      entries: {}
    }
    const key = makeTokenCacheQueryKey(opts)
    const sanitized = sanitizeCachedTokenSnapshot(snapshot)
    existing.entries[key] = {
      cachedAt: syncedAt,
      lastSyncedAt: syncedAt,
      snapshot: sanitized
    }
    existing.lastSyncedAt = Math.max(existing.lastSyncedAt, syncedAt)

    // Evict oldest query variants beyond cap so storage stays compact
    const keys = Object.keys(existing.entries)
    if (keys.length > MAX_QUERIES_PER_PEER) {
      const sorted = keys
        .filter((k) => k !== key && k !== '7d|all|')
        .sort((a, b) => (existing.entries[a]?.lastSyncedAt ?? 0) - (existing.entries[b]?.lastSyncedAt ?? 0))
      while (Object.keys(existing.entries).length > MAX_QUERIES_PER_PEER && sorted.length > 0) {
        const drop = sorted.shift()!
        delete existing.entries[drop]
      }
    }

    this.tokenCache.set(sourceId, existing)
    const prev = this.tokenWriteChains.get(sourceId) ?? Promise.resolve()
    const write = prev.then(async () => {
      await this.storage.set(
        TOKEN_CACHE_PREFIX + encodeURIComponent(sourceId),
        existing as unknown as JsonValue
      )
    })
    this.tokenWriteChains.set(sourceId, write.catch(() => {}))
    await write
  }

  async getCachedAvatars(sourceId: string): Promise<Record<string, string> | null> {
    if (!sourceId || sourceId === 'local' || sourceId === 'all') return null
    if (!this.loadedAvatarPeers.has(sourceId)) {
      this.loadedAvatarPeers.add(sourceId)
      try {
        const raw = (await this.storage.get(AVATAR_CACHE_PREFIX + encodeURIComponent(sourceId))) as
          | StoredAvatarCache
          | null
          | undefined
        if (raw && raw.schemaVersion === 1 && raw.avatars && typeof raw.avatars === 'object') {
          this.avatarCache.set(sourceId, raw)
        }
      } catch {
        // Ignore storage errors
      }
    }
    const hit = this.avatarCache.get(sourceId)
    return hit ? { ...hit.avatars } : null
  }

  async saveAvatars(sourceId: string, avatars: Record<string, string>): Promise<void> {
    if (!sourceId || sourceId === 'local' || sourceId === 'all') return
    const bounded: Record<string, string> = {}
    let totalBytes = 0
    for (const [id, uri] of Object.entries(avatars)) {
      if (typeof uri !== 'string') continue
      if (totalBytes + uri.length > MAX_AVATAR_CACHE_BYTES) break
      bounded[id] = uri
      totalBytes += uri.length
    }
    const payload: StoredAvatarCache = {
      schemaVersion: 1,
      cachedAt: Date.now(),
      avatars: bounded
    }
    this.avatarCache.set(sourceId, payload)
    this.loadedAvatarPeers.add(sourceId)
    await this.storage
      .set(AVATAR_CACHE_PREFIX + encodeURIComponent(sourceId), payload as unknown as JsonValue)
      .catch(() => {})
  }
}
