// Orca trusted-worker entrypoint for Pulse Monitor for Orca (pulse-monitor).
// Collects real-time token usage & speed per bot/project, plus multi-machine CPU/Memory/Network/Disk telemetry.

import * as crypto from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import { BotAvatarLoader } from './avatar-loader'
import { aggregateAllSources, mergeLiveTicks, type AggregatableSource } from './aggregator'
import { AlertMonitor } from './alerts'
import { isValidProbeTarget, MachineCollector } from './machine-collector'
import { OrcaCliRunner } from './orca-paths'
import { normalizePeerBaseUrl, PeerRequestError, RemotePeerTokenClient } from './peer-client'
import { RemoteCacheStore } from './remote-cache'
import { LanIdentity } from './lan-auth'
import { LanPairing } from './lan-pairing'
import './protocol'
import { TokenCollector } from './token-collector'
import type {
  CsvQuery,
  DashboardQuery,
  WideOptions,
  CurrencyCode,
  CustomMachineConfig,
  DashboardSnapshot,
  HiddenMachine,
  LiveTickPayload,
  MonitorSettingsSnapshot,
  PeerTokenSnapshot,
  PeerTokenTickResponse,
  TokenSummary,
  UiLanguage
} from './types'
import { WideDashboardServer } from './wide-server'

const STORAGE_CUSTOM_MACHINES = 'customMachines'
const STORAGE_HIDDEN_MACHINES = 'hiddenMachines'
const STORAGE_PEER_TOKEN = 'peerTelemetryToken'
const SOURCE_ALL = 'all'

export interface WorkerDepsOverride {
  tokenCollector?: TokenCollector
  machineCollector?: MachineCollector
  avatarLoader?: BotAvatarLoader
  disablePolling?: boolean
}

let testDepsOverride: WorkerDepsOverride | null = null
let activeCleanup: (() => Promise<void>) | null = null

export function setWorkerDepsForTest(deps: WorkerDepsOverride | null): void {
  testDepsOverride = deps
}

function formatCompactRate(tps: number): string {
  if (tps >= 1000) return `${(tps / 1000).toFixed(1)}k/s`
  return `${Math.round(tps)}/s`
}

function csvEscape(v: string | number | null | undefined): string {
  const raw = String(v ?? '')
  const s = typeof v === 'string' && /^\s*[=+@-]/.test(raw) ? "'" + raw : raw
  if (/[,"\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

function emptyTokenSummary(): TokenSummary {
  return {
    totalTokens: 0,
    inputTokens: 0,
    freshInputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    requests: 0,
    sessions: 0,
    costUsd: 0,
    cacheHitRate: 0,
    liveSpeedTps: 0,
    liveOutputSpeedTps: 0,
    avgSpeedTps: 0,
    peakSpeedTps: 0,
    activeStreams: 0,
    outputHasEstimate: false
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  let settings: MonitorSettingsSnapshot = {
    language: 'auto',
    refreshIntervalSec: 2,
    currency: 'USD',
    remoteProbeEnabled: false,
    remoteProbeTimeoutSec: 4,
    enablePeerTelemetryServer: false,
    peerTelemetryPort: 19680,
    peerTelemetryToken: null,
    peerTelemetryReady: false,
    peerTelemetryError: null
  }
  let orcaCliOverride = ''
  let customMachines: CustomMachineConfig[] = []
  let hiddenMachines: HiddenMachine[] = []
  let visibilityWrites = Promise.resolve()
  // A snapshot/export reads a single immutable query. Only the sidebar chooses the
  // default push stream. Other views can request a tick for their own query.
  let sidebarQuery: DashboardQuery = {}
  const alerts = new AlertMonitor()
  const prefsKey = 'dashboardPrefs.wide'
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let tickInFlight = false
  let disposed = false

  const cliRunner = new OrcaCliRunner(() => orcaCliOverride)
  const tokenCollector = testDepsOverride?.tokenCollector ?? new TokenCollector({ orca })
  const avatarLoader = testDepsOverride?.avatarLoader ?? new BotAvatarLoader()
  const remoteTokenClient = new RemotePeerTokenClient()
  const remoteCache = new RemoteCacheStore(orca.storage)
  const identity = new LanIdentity(orca.secrets)
  const machineCollector =
    testDepsOverride?.machineCollector ??
    new MachineCollector({
      cliRunner,
      signRequest: identity.sign,
      getCustomMachines: () => customMachines,
      isRemoteProbeEnabled: () => settings.remoteProbeEnabled,
      getRemoteTimeoutMs: () => settings.remoteProbeTimeoutSec * 1000,
      getLocalActiveAgents: () => tokenCollector.getActiveAgentsCount(),
      getPersistedMachine: (id) => remoteCache.getCachedMachine(id),
      onMachineSampled: (id, metrics, syncedAt) => {
        void remoteCache.saveMachine(id, metrics, syncedAt).catch(() => {})
      }
    })

  let latestMachines = machineCollector.getCurrentMachines()

  const pairing = new LanPairing({
    storage: orca.storage,
    identity,
    name: () => machineCollector.getLocalMachineName(),
    port: () => !disposed && settings.enablePeerTelemetryServer && settings.peerTelemetryReady ? settings.peerTelemetryPort : 0,
    canProbe: () => !disposed && settings.remoteProbeEnabled,
    candidates: () => machineCollector.getLanCandidates(),
    canSave: ({ target, linkedDeviceId }) => {
      if (linkedDeviceId && !latestMachines.machines.some(m => m.id === linkedDeviceId &&
          (m.kind === 'environment' || m.kind === 'paired') && !m.customConfigId)) return false
      return !customMachines.some(m => (linkedDeviceId && m.linkedDeviceId === linkedDeviceId) ||
        (m.mode === 'http' && normalizePeerBaseUrl(m.target) === target))
    },
    save: async peer => {
      await saveCustomMachine({ ...peer, mode: 'http' }, true)
    }
  })

  function applyHiddenMachines(entries: HiddenMachine[]): void {
    hiddenMachines = entries
    machineCollector.setHiddenMachineIds(new Set(entries.map(m => m.id)))
    latestMachines = machineCollector.getCurrentMachines()
  }

  async function loadHiddenMachines(): Promise<void> {
    const saved = await orca.storage.get(STORAGE_HIDDEN_MACHINES)
    if (!Array.isArray(saved)) return
    const entries = new Map<string, HiddenMachine>()
    for (const row of saved) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue
      const { id, name, kind } = row
      if (typeof id !== 'string' || !id || id === 'local' || typeof name !== 'string') continue
      if (kind === 'ssh' || kind === 'wsl' || kind === 'environment' || kind === 'paired') {
        entries.set(id, { id, name, kind })
      }
    }
    applyHiddenMachines([...entries.values()])
  }

  async function loadSettingsAndStorage(): Promise<void> {
    try {
      const s = await orca.settings.get()
      settings = {
        language: ((s.language as UiLanguage) || 'auto'),
        refreshIntervalSec: Math.max(1, Math.min(30, Number(s.refreshIntervalSec) || 2)),
        currency: ((s.currency as CurrencyCode) || 'USD'),
        remoteProbeEnabled: s.remoteProbeEnabled === true,
        remoteProbeTimeoutSec: Math.max(2, Math.min(15, Number(s.remoteProbeTimeoutSec) || 4)),
        enablePeerTelemetryServer: Boolean(s.enablePeerTelemetryServer),
        peerTelemetryPort: Math.max(1024, Math.min(65535, Number(s.peerTelemetryPort) || 19680)),
        peerTelemetryToken: settings.peerTelemetryToken,
        peerTelemetryReady: false,
        peerTelemetryError: null
      }
      alerts.configure(s, settings.language)
      orcaCliOverride = typeof s.orcaCliPath === 'string' ? s.orcaCliPath : ''
    } catch {
      // Fail closed if permissions/settings become unavailable after activation.
      settings.remoteProbeEnabled = false
      settings.enablePeerTelemetryServer = false
      settings.peerTelemetryReady = false
    }
    if (!settings.remoteProbeEnabled) pairing.cancel()
    if (!settings.enablePeerTelemetryServer || settings.peerTelemetryPort !== wideServer.getPeerServerPort()) pairing.close()

    try {
      const saved: unknown = await orca.storage.get(STORAGE_CUSTOM_MACHINES)
      if (Array.isArray(saved)) {
        customMachines = saved.filter(
          (x): x is CustomMachineConfig =>
            Boolean(x && typeof x === 'object' && typeof (x as CustomMachineConfig).id === 'string')
        )
      }
    } catch {
      customMachines = []
    }

    if (settings.remoteProbeEnabled && customMachines.some(m => m.signed)) {
      await identity.ensure(false).catch(() => orca.log('LAN identity unavailable. Unlock the system keychain and retry.'))
    }
    try {
      let peerToken = await orca.storage.get(STORAGE_PEER_TOKEN)
      if (typeof peerToken !== 'string' || peerToken.length < 16) {
        peerToken = crypto.randomBytes(16).toString('hex')
        await orca.storage.set(STORAGE_PEER_TOKEN, peerToken)
      }
      settings.peerTelemetryToken = peerToken
      await wideServer.syncPeerTelemetryServer(
        settings.enablePeerTelemetryServer,
        settings.peerTelemetryPort,
        peerToken
      )
      settings.peerTelemetryReady = settings.enablePeerTelemetryServer && wideServer.getPeerServerPort() === settings.peerTelemetryPort
      settings.peerTelemetryError = wideServer.getPeerServerError()
    } catch {
      await wideServer.syncPeerTelemetryServer(false, 0, '')
      settings.peerTelemetryReady = false
      if (settings.enablePeerTelemetryServer) settings.peerTelemetryError = 'Unable to initialize LAN telemetry'
    }
  }

  async function buildLocalPeerTokenSnapshot(opts: DashboardQuery = {}): Promise<PeerTokenSnapshot> {
    const range = opts.range || '7d'
    const agent = opts.agent || 'all'
    await Promise.all([
      tokenCollector.refreshAll(Boolean(opts.forceRefresh)),
      sampleIfNeeded()
    ])
    const generatedAt = Date.now()
    return {
      schemaVersion: 1,
      generatedAt,
      hostname: machineCollector.getLocalMachineName(),
      range,
      agentFilter: agent,
      ...tokenCollector.buildUsageView(range, agent, opts.focusDate, generatedAt)
    }
  }

  // Several panels can read the same sample. Re-sampling for each viewer would
  // add fake time points to the graph and distort the next rate calculation.
  async function sampleIfNeeded(): Promise<void> {
    const latest = tokenCollector.getSpeedSeries().at(-1)
    if (!latest || Date.now() - latest.timestamp >= settings.refreshIntervalSec * 1000) {
      await tokenCollector.sampleLiveSpeed()
    }
  }

  async function buildLocalPeerTokenTick(opts: DashboardQuery = {}): Promise<PeerTokenTickResponse> {
    const range = opts.range || '7d'
    const agent = opts.agent || 'all'
    await sampleIfNeeded()
    const usage = tokenCollector.buildLiveView(range, agent, opts.focusDate || undefined)
    const speedPoint = usage.speedSeries.at(-1) || { timestamp: Date.now(), totalTps: 0, outputTps: 0, activeStreams: 0 }
    return {
      schemaVersion: 1,
      generatedAt: Date.now(),
      hostname: machineCollector.getLocalMachineName(),
      summary: {
        totalTokens: usage.summary.totalTokens,
        liveSpeedTps: usage.summary.liveSpeedTps,
        liveOutputSpeedTps: usage.summary.liveOutputSpeedTps,
        avgSpeedTps: usage.summary.avgSpeedTps,
        peakSpeedTps: usage.summary.peakSpeedTps,
        activeStreams: usage.summary.activeStreams,
        costUsd: usage.summary.costUsd,
        requests: usage.summary.requests,
        cacheHitRate: usage.summary.cacheHitRate
      },
      speedPoint,
      activeStreams: usage.activeStreams,
      botLive: usage.bots,
      projectLive: usage.projects,
      modelLive: usage.models
    }
  }

  function sourceError(err: unknown): string {
    const code = err instanceof PeerRequestError ? err.code : 'peer_unreachable'
    return `${code}:${err instanceof Error ? err.message : String(err)}`
  }

  function enrichedTokenSources(): DashboardSnapshot['tokenSources'] {
    return machineCollector.getTokenSources().map((s) => {
      if (s.kind === 'local') return s
      return {
        ...s,
        lastSyncedAt: remoteCache.getPeerLastSyncedAt(s.id),
        hasCachedData: remoteCache.hasAnyTokenCache(s.id)
      }
    })
  }

  async function buildAllSnapshot(opts: DashboardQuery = {}): Promise<DashboardSnapshot> {
    const range = opts.range || '7d'
    const agent = opts.agent || 'all'
    const focusDate = opts.focusDate ?? null
    const cacheOnly = Boolean(opts.cacheOnly)

    if (cacheOnly) {
      if (latestMachines.machines.length === 0) {
        latestMachines = await machineCollector.sampleCachedImmediate()
      }
    } else if (opts.forceRefresh || latestMachines.machines.length === 0) {
      latestMachines = await machineCollector.sampleAll(Boolean(opts.forceRefresh))
    }

    const peers = machineCollector.getHttpPeers()
    await remoteCache.preloadPeers(peers.map((p) => p.id))

    const localData = await buildLocalPeerTokenSnapshot({
      range,
      agent,
      focusDate,
      forceRefresh: !cacheOnly && Boolean(opts.forceRefresh)
    })

    const peerSources: AggregatableSource[] = await Promise.all(
      peers.map(async (peer): Promise<AggregatableSource> => {
        if (cacheOnly) {
          const cached = await remoteCache.getTokenSnapshot(peer.id, { range, agent, focusDate })
          return {
            id: peer.id,
            name: peer.name,
            state: cached ? 'cached' : 'offline',
            lastSyncedAt: cached?.lastSyncedAt ?? remoteCache.getPeerLastSyncedAt(peer.id),
            snapshot: cached?.snapshot ?? null
          }
        }
        try {
          const live = await remoteTokenClient.fetchTokenSnapshot(
            peer,
            { range, agent, focusDate, forceRefresh: opts.forceRefresh },
            settings.remoteProbeTimeoutSec * 1000
          )
          const syncedAt = live.generatedAt || Date.now()
          await remoteCache.saveTokenSnapshot(peer.id, { range, agent, focusDate }, live, syncedAt)
          return {
            id: peer.id,
            name: peer.name,
            state: 'live',
            lastSyncedAt: syncedAt,
            snapshot: live
          }
        } catch {
          // Never wipe or overwrite existing cache on offline/timeout failures
          const cached = await remoteCache.getTokenSnapshot(peer.id, { range, agent, focusDate })
          return {
            id: peer.id,
            name: peer.name,
            state: cached ? 'cached' : 'offline',
            lastSyncedAt: cached?.lastSyncedAt ?? remoteCache.getPeerLastSyncedAt(peer.id),
            snapshot: cached?.snapshot ?? null
          }
        }
      })
    )

    const allSources: AggregatableSource[] = [
      {
        id: 'local',
        name: machineCollector.getLocalMachineName(),
        state: 'live',
        lastSyncedAt: localData.generatedAt || Date.now(),
        snapshot: localData
      },
      ...peerSources
    ]

    const agg = aggregateAllSources(allSources, range, focusDate)
    const tokenSources = enrichedTokenSources()

    return {
      sourceId: SOURCE_ALL,
      sourceName: 'All Machines',
      sourceKind: 'all',
      sourceError: null,
      dataState: cacheOnly && peers.length > 0 ? 'cached' : 'live',
      cachedAt: cacheOnly && peers.length > 0 ? Date.now() : null,
      lastSyncedAt: agg.generatedAt,
      aggregation: agg.aggregation,
      range,
      agentFilter: agent,
      tokenSources,
      customMachines: customMachines.slice(),
      settings: { ...settings },
      wideUrl: wideServer.getWideUrl({ ...opts, source: SOURCE_ALL }),
      ...latestMachines,
      hiddenMachines,
      generatedAt: agg.generatedAt,
      availableAgents: agg.availableAgents,
      summary: agg.summary,
      sourceToday: agg.sourceToday,
      sourceTimeZone: agg.sourceTimeZone,
      focusDate: agg.focusDate,
      focusSummary: agg.focusSummary,
      previousSummary: agg.previousSummary,
      sessions: agg.sessions,
      breakdown: agg.breakdown,
      trends: agg.trends,
      heatmap: agg.heatmap,
      heatmapStart: agg.heatmapStart,
      speedSeries: agg.speedSeries,
      bots: agg.bots,
      projects: agg.projects,
      models: agg.models,
      machineUsage: agg.machineUsage,
      activeStreams: agg.activeStreams
    }
  }

  async function buildSnapshot(opts: DashboardQuery = {}, forExport = false): Promise<DashboardSnapshot> {
    const range = opts.range || '7d'
    const agent = opts.agent || 'all'
    const source = opts.source || 'local'
    const cacheOnly = Boolean(opts.cacheOnly)

    if (source === SOURCE_ALL) {
      return buildAllSnapshot(opts)
    }

    if (cacheOnly) {
      if (latestMachines.machines.length === 0) {
        latestMachines = await machineCollector.sampleCachedImmediate()
      }
    } else if (opts.forceRefresh || latestMachines.machines.length === 0) {
      latestMachines = await machineCollector.sampleAll(Boolean(opts.forceRefresh))
    }

    const peer = source === 'local' ? null : machineCollector.getHttpPeerById(source)
    if (source !== 'local' && !peer && !forExport) {
      // A persisted machine selection can outlive its configuration. The caller
      // sees the changed sourceId and resets its filters before rendering.
      return buildSnapshot({ source: 'local', range })
    }

    await remoteCache.preloadPeers(machineCollector.getHttpPeers().map((p) => p.id))

    const context = {
      sourceId: source,
      sourceName: peer?.name || (source === 'local' ? machineCollector.getLocalMachineName() : source),
      sourceKind: source === 'local' ? 'local' as const : 'lan-http' as const,
      range,
      agentFilter: agent,
      tokenSources: enrichedTokenSources(),
      customMachines: customMachines.slice(),
      settings: { ...settings },
      wideUrl: wideServer.getWideUrl({ ...opts, source })
    }

    // Cache-first instant path for remote peers: return stored snapshot without waiting on network.
    if (peer && cacheOnly) {
      const cached = await remoteCache.getTokenSnapshot(source, { range, agent, focusDate: opts.focusDate })
      if (cached) {
        const data = cached.snapshot
        return {
          ...context,
          ...latestMachines,
          hiddenMachines,
          generatedAt: cached.lastSyncedAt,
          sourceError: null,
          dataState: 'cached',
          cachedAt: cached.cachedAt,
          lastSyncedAt: cached.lastSyncedAt,
          availableAgents: data.availableAgents || [],
          summary: data.summary,
          sourceToday: data.sourceToday,
          sourceTimeZone: data.sourceTimeZone,
          focusDate: data.focusDate ?? null,
          focusSummary: data.focusSummary ?? null,
          previousSummary: data.previousSummary ?? null,
          sessions: data.sessions || [],
          breakdown: data.breakdown ?? null,
          trends: data.trends || [],
          heatmap: data.heatmap || [],
          heatmapStart: data.heatmapStart ?? null,
          speedSeries: data.speedSeries || [],
          bots: data.bots || [],
          projects: data.projects || [],
          models: data.models || [],
          activeStreams: data.activeStreams || []
        }
      }
      return {
        ...context,
        ...latestMachines,
        hiddenMachines,
        generatedAt: Date.now(),
        sourceError: null,
        dataState: 'empty',
        cachedAt: null,
        lastSyncedAt: remoteCache.getPeerLastSyncedAt(source),
        focusDate: opts.focusDate ?? null,
        availableAgents: [],
        summary: emptyTokenSummary(),
        breakdown: null,
        trends: [],
        heatmap: [],
        speedSeries: [],
        bots: [],
        projects: [],
        models: [],
        activeStreams: []
      }
    }

    try {
      if (source !== 'local' && !peer) throw new Error('Unknown remote machine')
      const data = peer
        ? await remoteTokenClient.fetchTokenSnapshot(peer, { range, agent, focusDate: opts.focusDate, forceRefresh: opts.forceRefresh }, settings.remoteProbeTimeoutSec * 1000)
        : await buildLocalPeerTokenSnapshot(opts)
      const syncedAt = data.generatedAt || Date.now()
      if (peer) {
        await remoteCache.saveTokenSnapshot(source, { range, agent, focusDate: opts.focusDate }, data, syncedAt)
      }
      return {
        ...context,
        tokenSources: enrichedTokenSources(),
        ...latestMachines,
        hiddenMachines,
        generatedAt: syncedAt,
        sourceError: null,
        dataState: 'live',
        cachedAt: null,
        lastSyncedAt: syncedAt,
        // Budgets are always local, machine-wide calendar totals. Never include
        // them in a peer response or calculate them from the selected range.
        ...(source === 'local' ? { budgets: alerts.budgets(() => tokenCollector.getAlertUsage()) } : {}),
        availableAgents: data.availableAgents || [],
        summary: data.summary,
        sourceToday: data.sourceToday,
        sourceTimeZone: data.sourceTimeZone,
        focusDate: data.focusDate ?? null,
        focusSummary: data.focusSummary ?? null,
        previousSummary: data.previousSummary ?? null,
        sessions: data.sessions || [],
        breakdown: data.breakdown ?? null,
        trends: data.trends || [],
        heatmap: data.heatmap || [],
        heatmapStart: data.heatmapStart ?? null,
        speedSeries: data.speedSeries || [],
        bots: data.bots || [],
        projects: data.projects || [],
        models: data.models || [],
        activeStreams: data.activeStreams || []
      }
    } catch (err) {
      if (source === 'local') throw err
      // Remote failed: preserve & serve persisted cached snapshot if available, never overwrite cache
      const cached = peer
        ? await remoteCache.getTokenSnapshot(source, { range, agent, focusDate: opts.focusDate })
        : null
      if (cached) {
        const data = cached.snapshot
        return {
          ...context,
          ...latestMachines,
          hiddenMachines,
          generatedAt: cached.lastSyncedAt,
          sourceError: sourceError(err),
          dataState: 'cached',
          cachedAt: cached.cachedAt,
          lastSyncedAt: cached.lastSyncedAt,
          availableAgents: data.availableAgents || [],
          summary: data.summary,
          sourceToday: data.sourceToday,
          sourceTimeZone: data.sourceTimeZone,
          focusDate: data.focusDate ?? null,
          focusSummary: data.focusSummary ?? null,
          previousSummary: data.previousSummary ?? null,
          sessions: data.sessions || [],
          breakdown: data.breakdown ?? null,
          trends: data.trends || [],
          heatmap: data.heatmap || [],
          heatmapStart: data.heatmapStart ?? null,
          speedSeries: data.speedSeries || [],
          bots: data.bots || [],
          projects: data.projects || [],
          models: data.models || [],
          activeStreams: data.activeStreams || []
        }
      }
      return {
        ...context,
        ...latestMachines,
        hiddenMachines,
        generatedAt: Date.now(),
        sourceError: sourceError(err),
        dataState: 'offline',
        cachedAt: null,
        lastSyncedAt: remoteCache.getPeerLastSyncedAt(source),
        focusDate: opts.focusDate ?? null,
        availableAgents: [], summary: emptyTokenSummary(), breakdown: null,
        trends: [], heatmap: [], speedSeries: [], bots: [], projects: [], models: [], activeStreams: []
      }
    }
  }

  async function getTick(opts: DashboardQuery = {}): Promise<LiveTickPayload> {
    const sourceId = opts.source || 'local'
    const range = opts.range || '7d'
    const agentFilter = opts.agent || 'all'
    const focusDate = opts.focusDate || null
    const context = { sourceId, range, agentFilter, focusDate }

    if (sourceId === SOURCE_ALL) {
      const localTick = await buildLocalPeerTokenTick({ range, agent: agentFilter, focusDate })
      const onlinePeers = machineCollector.getHttpPeers().filter((p) => p.status === 'online')
      const remoteTicks = await Promise.all(
        onlinePeers.map(async (peer) => {
          try {
            const tick = await remoteTokenClient.fetchTokenTick(
              peer,
              { range, agent: agentFilter, focusDate },
              Math.min(settings.remoteProbeTimeoutSec * 1000, 3_000)
            )
            return { sourceId: peer.id, sourceName: peer.name, tick }
          } catch {
            return null
          }
        })
      )
      const merged = mergeLiveTicks([
        { sourceId: 'local', sourceName: machineCollector.getLocalMachineName(), tick: localTick },
        ...remoteTicks.filter((x): x is NonNullable<typeof x> => x !== null)
      ])
      return {
        ...context,
        ...latestMachines,
        hiddenMachines,
        sourceError: null,
        generatedAt: Date.now(),
        ...merged
      }
    }

    try {
      const peer = sourceId === 'local' ? null : machineCollector.getHttpPeerById(sourceId)
      if (sourceId !== 'local' && !peer) throw new Error('Unknown remote machine')
      const data = peer
        ? await remoteTokenClient.fetchTokenTick(peer, { range, agent: agentFilter, focusDate }, settings.remoteProbeTimeoutSec * 1000)
        : await buildLocalPeerTokenTick(opts)
      return {
        ...context,
        ...latestMachines,
        hiddenMachines,
        sourceError: null,
        generatedAt: data.generatedAt || Date.now(),
        summary: data.summary,
        speedPoint: data.speedPoint,
        activeStreams: data.activeStreams || [],
        botLive: data.botLive || [],
        projectLive: data.projectLive || [],
        modelLive: data.modelLive ?? null
      }
    } catch (err) {
      // The fleet is independent of the selected token source. Consumers retain
      // the last successful token snapshot when sourceError is set.
      const generatedAt = Date.now()
      return {
        ...context,
        ...latestMachines,
        hiddenMachines,
        sourceError: sourceError(err),
        generatedAt,
        summary: emptyTokenSummary(),
        speedPoint: { timestamp: generatedAt, totalTps: 0, outputTps: 0, activeStreams: 0 },
        activeStreams: [], botLive: [], projectLive: []
      }
    }
  }

  async function getBotAvatarsForSource(opts?: {
    source?: string
    forceRefresh?: boolean
  }): Promise<{ sourceId: string; avatars: Record<string, string>; unavailable?: boolean }> {
    const src = opts?.source || 'local'
    try {
      if (src === 'local') return { sourceId: src, avatars: await avatarLoader.loadAll() }
      if (src === SOURCE_ALL) {
        const combined: Record<string, string> = {}
        const localAvatars = await avatarLoader.loadAll()
        for (const [id, uri] of Object.entries(localAvatars)) {
          combined[`local::${id}`] = uri
        }
        const peers = machineCollector.getHttpPeers()
        await Promise.all(
          peers.map(async (peer) => {
            let avatars: Record<string, string> | null = null
            if (peer.status === 'online' || opts?.forceRefresh) {
              try {
                avatars = await remoteTokenClient.fetchAvatars(
                  peer,
                  settings.remoteProbeTimeoutSec * 1000,
                  Boolean(opts?.forceRefresh)
                )
                await remoteCache.saveAvatars(peer.id, avatars)
              } catch {
                avatars = await remoteCache.getCachedAvatars(peer.id)
              }
            } else {
              avatars = await remoteCache.getCachedAvatars(peer.id)
            }
            if (avatars) {
              for (const [id, uri] of Object.entries(avatars)) {
                combined[`${peer.id}::${id}`] = uri
              }
            }
          })
        )
        return { sourceId: src, avatars: combined }
      }
      const peer = machineCollector.getHttpPeerById(src)
      if (!peer) return { sourceId: src, avatars: {}, unavailable: true }
      try {
        const avatars = await remoteTokenClient.fetchAvatars(
          peer,
          settings.remoteProbeTimeoutSec * 1000,
          Boolean(opts?.forceRefresh)
        )
        await remoteCache.saveAvatars(src, avatars)
        return { sourceId: src, avatars }
      } catch {
        const cached = await remoteCache.getCachedAvatars(src)
        if (cached && !opts?.forceRefresh) return { sourceId: src, avatars: cached }
        return { sourceId: src, avatars: cached || {}, unavailable: true }
      }
    } catch {
      return { sourceId: src, avatars: {}, unavailable: true }
    }
  }

  async function saveCustomMachine(input: {
    id?: string
    name: string
    mode: 'ssh' | 'http'
    target: string
    token?: string
    linkedDeviceId?: string | null
  }, signed = false): Promise<{ ok: true; machine: CustomMachineConfig; machines: CustomMachineConfig[] }> {
    // A wide tab can still have the form open when probing is disabled elsewhere.
    if (!settings.remoteProbeEnabled) throw new Error('Remote probes disabled')
    const cleanTarget = input.target.trim()
    const cleanName = input.name.trim() || cleanTarget
    if (!isValidProbeTarget(input.mode, cleanTarget)) {
      const err = new Error('Invalid target') as Error & { code: string }
      err.code = 'invalid_params'
      throw err
    }

    const bound = input.linkedDeviceId ? customMachines.find((m) => m.linkedDeviceId === input.linkedDeviceId) : undefined
    const id = bound?.id || input.id?.trim() || crypto.randomUUID()
    const entry: CustomMachineConfig = {
      id,
      name: cleanName,
      mode: input.mode === 'http' ? 'http' : 'ssh',
      target: cleanTarget,
      linkedDeviceId: input.linkedDeviceId ?? null
    }
    const cleanToken = input.token?.trim()
    if (signed) entry.signed = true
    else if (entry.mode === 'http' && cleanToken) entry.token = cleanToken

    const idx = customMachines.findIndex((m) => m.id === id)
    const updated = customMachines.slice()
    if (idx >= 0) updated[idx] = entry
    else updated.push(entry)
    await orca.storage.set(STORAGE_CUSTOM_MACHINES, updated as unknown as import('orca/host').JsonValue)
    customMachines = updated
    remoteTokenClient.clearAvatarCache()
    latestMachines = await machineCollector.sampleAll(true)
    return { ok: true, machine: entry, machines: customMachines.slice() }
  }

  async function deleteCustomMachine(id: string): Promise<{ ok: true; machines: CustomMachineConfig[] }> {
    const removed = customMachines.find((m) => m.id === id)
    customMachines = customMachines.filter((m) => m.id !== id)
    await orca.storage.set(STORAGE_CUSTOM_MACHINES, customMachines as unknown as import('orca/host').JsonValue)
    remoteTokenClient.clearAvatarCache()
    await remoteCache.deleteMachine(`custom:${id}`).catch(() => {})
    if (removed?.linkedDeviceId) {
      await remoteCache.deleteMachine(removed.linkedDeviceId).catch(() => {})
    }
    latestMachines = await machineCollector.sampleAll(true)
    if (
      sidebarQuery.source &&
      sidebarQuery.source !== 'local' &&
      sidebarQuery.source !== SOURCE_ALL &&
      !machineCollector.getHttpPeerById(sidebarQuery.source)
    ) {
      sidebarQuery = { ...sidebarQuery, source: 'local', agent: 'all', focusDate: null }
    }
    return { ok: true, machines: customMachines.slice() }
  }

  // The sidebar and wide dashboard share one list. Serialize read-modify-write
  // operations so two quick clicks cannot overwrite each other.
  async function setMachineHidden(id: string, hidden: boolean): Promise<{ ok: true }> {
    if (!id || typeof id !== 'string' || typeof hidden !== 'boolean') throw new Error('Invalid machine visibility')
    const write = visibilityWrites.then(async () => {
      if (hiddenMachines.some(m => m.id === id) === hidden) return
      const updated = hiddenMachines.filter(m => m.id !== id)
      if (hidden) {
        const m = latestMachines.machines.find(machine => machine.id === id)
        if (!m || m.kind === 'local' || m.kind === 'custom' || m.customConfigId) {
          throw new Error('Only automatically discovered machines can be hidden')
        }
        updated.push({ id, name: m.name, kind: m.kind })
      }
      await orca.storage.set(STORAGE_HIDDEN_MACHINES, updated)
      applyHiddenMachines(updated)
      if (!hidden && settings.remoteProbeEnabled) latestMachines = await machineCollector.sampleAll(true)
    })
    visibilityWrites = write.catch(() => {})
    await write
    return { ok: true }
  }

  async function openWorkspace(workspaceId: string, sessionId?: string): Promise<{ ok: boolean; focused?: boolean; message?: string }> {
    if (!workspaceId) return { ok: false, message: 'No workspaceId available' }
    if (sessionId) {
      try {
        const { agents } = await orca.host.call('agents.list', { workspaceId })
        const terminalId = agents.find((a) => a.sessionId === sessionId && a.terminalId)?.terminalId
        if (terminalId) {
          const result = await orca.host.call('terminal.focus', { terminalId })
          if (result.focused) return { ok: true, focused: true }
        }
      } catch {
        // Older host or unavailable terminal. Opening the workspace is still useful.
      }
    }
    try {
      await orca.host.call('workspace.open', { workspaceId })
      return { ok: true, focused: false }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
  }

  async function exportCsv(opts: CsvQuery): Promise<{ filename: string; csv: string }> {
    const dateStamp = new Date().toISOString().slice(0, 10)
    const query = opts.search?.trim().toLowerCase() || ''
    const matches = (...values: Array<string | null | undefined>) => !query || values.join(' ').toLowerCase().includes(query)
    if (opts.kind === 'machines') {
      if (!latestMachines.machines.length) latestMachines = await machineCollector.sampleAll()
      const header = 'Machine,Kind,Status,Platform,LastSeenUTC,CPUCores,CPUPercent,MemoryUsedBytes,MemoryTotalBytes,DiskUsedBytes,DiskTotalBytes,NetworkRxBps,NetworkTxBps,OrcaMemoryBytes'
      const rows = latestMachines.machines.filter((m) => matches(m.name, m.kind, m.platform, m.status)).map((m) => {
        const metrics = m.status === 'online' ? [
          m.cpuCores, m.cpu.usagePercent, m.memory.usedBytes, m.memory.totalBytes,
          m.disk.usedBytes, m.disk.totalBytes, m.network.rxBytesPerSec, m.network.txBytesPerSec
        ] : Array<string>(8).fill('')
        return [
          m.name, m.kind, m.status, m.platform, m.lastSeenAt ? new Date(m.lastSeenAt).toISOString() : '',
          ...metrics, m.status === 'online' || m.status === 'degraded' ? m.orca.appTotalMemBytes : null
        ].map(csvEscape).join(',')
      })
      return { filename: `orca-monitor-machines-${dateStamp}.csv`, csv: [header, ...rows].join('\n') }
    }
    const snap = await buildSnapshot(opts, true)
    if (snap.sourceError && snap.dataState !== 'cached') throw new Error(snap.sourceError)
    if (opts.focusDate && snap.focusDate !== opts.focusDate) throw new Error('Selected date unavailable on this machine')
    const period = snap.focusDate || snap.range
    const hostSlug =
      snap.sourceId === SOURCE_ALL
        ? 'all-'
        : snap.sourceId !== 'local'
          ? `${snap.sourceName.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-|-$/g, '') || 'remote'}-`
          : ''
    if (opts.kind === 'sessions') {
      const includeMachine = snap.sourceId === SOURCE_ALL
      const header = includeMachine
        ? 'Machine,Entity,Provider,Model,SessionId,Tools,TotalTokens,Requests,EstCostUSD,FirstActiveUTC,LastActiveUTC'
        : 'Entity,Provider,Model,SessionId,Tools,TotalTokens,Requests,EstCostUSD,FirstActiveUTC,LastActiveUTC'
      const rows = (snap.sessions || [])
        .filter((r) => matches(r.sourceName, r.entityName, r.provider, r.model, r.sessionId, r.tools.join(' ')))
        .map((r) => (includeMachine
          ? [r.sourceName || '', r.entityName, r.provider, r.model, r.sessionId, r.tools.join(';'), r.totalTokens, r.requests,
            r.costUsd.toFixed(4), new Date(r.firstActiveAt).toISOString(), new Date(r.lastActiveAt).toISOString()]
          : [r.entityName, r.provider, r.model, r.sessionId, r.tools.join(';'), r.totalTokens, r.requests,
            r.costUsd.toFixed(4), new Date(r.firstActiveAt).toISOString(), new Date(r.lastActiveAt).toISOString()]
        ).map(csvEscape).join(','))
      return { filename: `orca-monitor-${hostSlug}sessions-${period}.csv`, csv: [header, ...rows].join('\n') }
    }
    if (opts.kind === 'machineUsage') {
      const header = 'Machine,State,LastSyncedUTC,Bots,Projects,TopModel,TotalTokens,FreshInput,Output,CacheRead,CacheWrite,Requests,Sessions,CacheHitRate,AvgSpeedTps,LiveSpeedTps,EstCostUSD'
      const rows = (snap.machineUsage || [])
        .filter((m) => matches(m.name, m.state, m.topModel, m.topProvider, m.agents.join(' ')))
        .map((m) =>
          [
            m.name,
            m.state,
            m.lastSyncedAt ? new Date(m.lastSyncedAt).toISOString() : '',
            m.botCount,
            m.projectCount,
            m.topModel ?? '',
            m.totalTokens,
            m.freshInputTokens,
            m.outputTokens,
            m.cacheReadTokens,
            m.cacheWriteTokens,
            m.requests,
            m.sessions,
            (m.cacheHitRate * 100).toFixed(1) + '%',
            m.avgSpeedTps.toFixed(1),
            m.liveSpeedTps.toFixed(1),
            m.costUsd.toFixed(4)
          ]
            .map(csvEscape)
            .join(',')
        )
      return { filename: `orca-monitor-${hostSlug}machines-${period}-${dateStamp}.csv`, csv: [header, ...rows].join('\n') }
    }
    if (opts.kind === 'projects') {
      const header = 'Project,Kind,Host,Agents,TotalTokens,FreshInput,Output,CacheRead,CacheWrite,Requests,CacheHitRate,AvgSpeedTps,LiveSpeedTps,EstCostUSD'
      const rows = snap.projects.filter((p) => matches(p.name, '', '', '', p.agents.join(' '), p.path)).map((p) =>
        [
          p.name,
          p.kind,
          p.hostId,
          p.agents.join(';'),
          p.totalTokens,
          p.freshInputTokens,
          p.outputTokens,
          p.cacheReadTokens,
          p.cacheWriteTokens,
          p.requests,
          (p.cacheHitRate * 100).toFixed(1) + '%',
          p.avgSpeedTps.toFixed(1),
          p.liveSpeedTps.toFixed(1),
          p.costUsd.toFixed(4)
        ]
          .map(csvEscape)
          .join(',')
      )
      return { filename: `orca-monitor-${hostSlug}projects-${period}-${dateStamp}.csv`, csv: [header, ...rows].join('\n') }
    }
    if (opts.kind === 'models') {
      const header = 'Model,Provider,TotalTokens,FreshInput,Output,CacheRead,CacheWrite,Requests,CacheHitRate,AvgSpeedTps,EstCostUSD'
      const rows = snap.models.filter((m) => matches(m.model, m.provider)).map((m) =>
        [
          m.model,
          m.provider,
          m.totalTokens,
          m.freshInputTokens,
          m.outputTokens,
          m.cacheReadTokens,
          m.cacheWriteTokens,
          m.requests,
          (m.cacheHitRate * 100).toFixed(1) + '%',
          m.avgSpeedTps.toFixed(1),
          m.costUsd.toFixed(4)
        ]
          .map(csvEscape)
          .join(',')
      )
      return { filename: `orca-monitor-${hostSlug}models-${period}-${dateStamp}.csv`, csv: [header, ...rows].join('\n') }
    }
    const header = 'Bot,Agent,Model,Host,Active,TotalTokens,FreshInput,Output,CacheRead,CacheWrite,Requests,CacheHitRate,AvgSpeedTps,LiveSpeedTps,EstCostUSD'
    const rows = snap.bots.filter((b) => matches(b.name, b.model, '', b.agent)).map((b) =>
      [
        b.name,
        b.agent,
        b.model ?? '',
        b.hostId,
        b.active ? 'yes' : 'no',
        b.totalTokens,
        b.freshInputTokens,
        b.outputTokens,
        b.cacheReadTokens,
        b.cacheWriteTokens,
        b.requests,
        (b.cacheHitRate * 100).toFixed(1) + '%',
        b.avgSpeedTps.toFixed(1),
        b.liveSpeedTps.toFixed(1),
        b.costUsd.toFixed(4)
      ]
        .map(csvEscape)
        .join(',')
    )
    return { filename: `orca-monitor-${hostSlug}bots-${period}-${dateStamp}.csv`, csv: [header, ...rows].join('\n') }
  }

  const wideServer = new WideDashboardServer({
    pairing,
    getSnapshot: buildSnapshot,
    getTick,
    testMachine: (opts) => machineCollector.testMachine(opts),
    getPreferences: async () => (await orca.storage.get(prefsKey)) || {},
    setPreferences: async (prefs) => {
      await orca.storage.set(prefsKey, prefs)
      return { ok: true }
    },
    getBotAvatars: (opts) => getBotAvatarsForSource(opts),
    saveCustomMachine,
    deleteCustomMachine,
    setMachineHidden,
    probeMachinesNow: async () => {
      latestMachines = await machineCollector.sampleAll(true)
      return { ok: true as const, generatedAt: Date.now() }
    },
    openWorkspace,
    exportCsv,
    getPeerTelemetry: () => machineCollector.getLocalTelemetryForPeer(),
    getPeerTokenSnapshot: (opts) => buildLocalPeerTokenSnapshot(opts),
    getPeerTokenTick: (opts) => buildLocalPeerTokenTick(opts),
    getPeerBotAvatars: async () => ({ avatars: await avatarLoader.loadAll() })
  })

  async function openWideDashboard(opts: WideOptions = sidebarQuery): Promise<{ ok: boolean; url: string | null; message: string }> {
    try {
      const effectiveLocale =
        opts?.locale || (settings.language && settings.language !== 'auto' ? settings.language : undefined)
      const url = await wideServer.ensureWideServer({ ...opts, locale: effectiveLocale })
      const res = await cliRunner.runJson<Record<string, unknown>>(['tab', 'create', '--url', url, '--focus', '--json'], {
        timeoutMs: 6_000
      })
      if (res) {
        return { ok: true, url, message: 'Opened Wide Dashboard tab in Orca' }
      }
      return { ok: false, url, message: 'Wide Dashboard ready at local URL' }
    } catch (err) {
      return {
        ok: false,
        url: wideServer.getWideUrl(opts),
        message: err instanceof Error ? err.message : String(err)
      }
    }
  }

  async function runLiveTick(): Promise<void> {
    if (tickInFlight || disposed) return
    tickInFlight = true
    try {
      const [speedPoint] = await Promise.all([
        tokenCollector.sampleLiveSpeed(),
        machineCollector.sampleAll(false)
      ])
      if (disposed) return
      // Visibility may change while the token sample is still in flight.
      latestMachines = machineCollector.getCurrentMachines()
      const messages = alerts.evaluate(latestMachines.machines, () => tokenCollector.getAlertUsage())
      if (messages.length) {
        void orca.host.call('notifications.show', {
          title: 'Pulse Monitor for Orca',
          body: messages.join('\n')
        }).catch(() => orca.log('Monitor notification unavailable'))
      }

      // The system status bar always identifies the local host, independent of
      // which source a dashboard or a CSV export happens to be using.
      const local = latestMachines.machines.find((m) => m.id === 'local')
      const cpuPct = local ? Math.round(local.cpu.usagePercent) : 0
      const memPct = local ? Math.round(local.memory.usagePercent) : 0
      const diskPct = local ? Math.round(local.disk.usagePercent) : 0
      const liveTps = speedPoint.totalTps

      const text =
        liveTps >= 1
          ? `${formatCompactRate(liveTps)} · CPU ${cpuPct}%`
          : `CPU ${cpuPct}% · RAM ${memPct}%`
      const tone: 'neutral' | 'accent' | 'warning' | 'danger' =
        cpuPct >= 90 || memPct >= 93 || diskPct >= 95
          ? 'danger'
          : cpuPct >= 75 || memPct >= 85 || diskPct >= 88
            ? 'warning'
            : liveTps >= 1
              ? 'accent'
              : 'neutral'
      const tooltip = `Pulse Monitor for Orca · Local · Live ${formatCompactRate(liveTps)} · CPU ${cpuPct}% · RAM ${memPct}% · Disk ${diskPct}% (${latestMachines.fleet.onlineMachines}/${latestMachines.fleet.totalMachines} online)`

      void orca.host
        .call('statusBar.update', {
          id: 'monitor-live',
          text,
          tone,
          tooltip,
          icon: liveTps >= 1 ? 'zap' : 'activity'
        })
        .catch(() => {
          // Status bar unavailable in headless mode or unit tests
        })
      // LAN requests never block sampling or another window. Each visible remote
      // view requests its own tick on receiving a non-matching local update.
      const tickPayload = await getTick(sidebarQuery.source && sidebarQuery.source !== 'local' ? {} : sidebarQuery)
      if (!disposed) {
        orca.panels.post('monitor.tick', tickPayload)
        wideServer.broadcastTick(tickPayload)
      }
    } catch (err) {
      orca.log(`tick error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      tickInFlight = false
    }
  }

  function restartPolling(): void {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (testDepsOverride?.disablePolling || disposed) return
    const ms = Math.max(1000, settings.refreshIntervalSec * 1000)
    pollTimer = setInterval(() => {
      void runLiveTick()
    }, ms)
  }

  // Register panel RPC handlers — keep `ready` lightweight (settings/storage only) so panel
  // initial snapshot never stalls waiting behind an extra startup tick.
  const ready = Promise.all([
    loadSettingsAndStorage(),
    loadHiddenMachines().catch(() => orca.log('Could not load hidden machines')),
    remoteCache.loadMachines().catch(() => orca.log('Could not load remote machine cache')),
    pairing.restore().catch(() => orca.log('Could not load approved LAN viewers'))
  ]).then(() => {
    if (!testDepsOverride?.disablePolling) {
      void runLiveTick().then(() => restartPolling())
    }
  })

  function toStrictJson<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T
  }

  orca.panels.handle('monitor.getSnapshot', async (input) => {
    await ready
    const { forceRefresh, cacheOnly, ...query } = input || {}
    sidebarQuery = query
    const snapshot = await buildSnapshot({ ...query, forceRefresh, cacheOnly })
    if (sidebarQuery === query && query.source && snapshot.sourceId !== query.source) {
      sidebarQuery = { range: query.range, source: snapshot.sourceId }
    }
    return toStrictJson(snapshot)
  })

  orca.panels.handle('monitor.getTick', async (input) => {
    await ready
    return toStrictJson(await getTick(input))
  })

  orca.panels.handle('monitor.lanPairing', async (input) => {
    await ready
    return pairing.handle(input)
  })

  orca.panels.handle('monitor.testMachine', async (input) => {
    await ready
    return machineCollector.testMachine(input)
  })

  orca.panels.handle('monitor.getBotAvatars', async (input) => {
    await ready
    return getBotAvatarsForSource({
      source: input?.source,
      forceRefresh: input?.forceRefresh
    })
  })

  orca.panels.handle('monitor.saveCustomMachine', async (input) => {
    await ready
    return saveCustomMachine(input)
  })

  orca.panels.handle('monitor.deleteCustomMachine', async (input) => {
    await ready
    return deleteCustomMachine(input.id)
  })

  orca.panels.handle('monitor.setMachineHidden', async (input) => {
    await ready
    return setMachineHidden(input.id, input.hidden)
  })

  orca.panels.handle('monitor.probeMachinesNow', async () => {
    await ready
    latestMachines = await machineCollector.sampleAll(true)
    return { ok: true as const, generatedAt: Date.now() }
  })

  orca.panels.handle('monitor.openWideDashboard', async (input) => {
    await ready
    return openWideDashboard(input)
  })

  orca.panels.handle('monitor.openWorkspace', async (input) => {
    await ready
    return openWorkspace(input.workspaceId, input.sessionId)
  })

  orca.panels.handle('monitor.exportCsv', async (input) => {
    await ready
    return exportCsv(input)
  })

  // Commands
  orca.commands.register('pulse-monitor.openWide', async () => {
    await ready
    const res = await openWideDashboard()
    return res.message
  })

  orca.commands.register('pulse-monitor.refresh', async () => {
    await ready
    const snap = toStrictJson(await buildSnapshot({ ...sidebarQuery, forceRefresh: true }))
    orca.panels.post('monitor.snapshot', snap)
    return `Refreshed ${snap.bots.length} bots, ${snap.projects.length} projects, ${snap.machines.length} machines.`
  })

  // Events
  orca.events.on('agent.status.changed', (payload) => {
    tokenCollector.notifyAgentStatus(payload.workspaceListId ?? payload.workspaceId, payload.state)
    if (!testDepsOverride?.disablePolling) {
      void runLiveTick()
    }
  })

  orca.events.on('workspace.changed', () => {
    if (!testDepsOverride?.disablePolling) {
      void tokenCollector.refreshAll(false)
    }
  })

  orca.settings.onDidChange(() => {
    void loadSettingsAndStorage().then(() => {
      restartPolling()
    })
  })

  activeCleanup = async () => {
    disposed = true
    pairing.close()
    pairing.cancel()
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    await wideServer.close()
  }
}

export async function deactivate(): Promise<void> {
  if (activeCleanup) {
    const fn = activeCleanup
    activeCleanup = null
    await fn()
  }
}
