// Orca trusted-worker entrypoint for Pulse Monitor for Orca (pulse-monitor).
// Collects real-time token usage & speed per bot/project, plus multi-machine CPU/Memory/Network/Disk telemetry.

import * as crypto from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import { avatarPage, BotAvatarLoader } from './avatar-loader'
import { AlertMonitor } from './alerts'
import { buildTasks } from './bot-monitor'
import { PageNavigation, PAGE_ID } from './page-navigation'
import { fitsPanelEvent, PanelTransfers } from './panel-transfer'
import { isValidProbeTarget, MachineCollector } from './machine-collector'
import { OrcaCliRunner } from './orca-paths'
import { normalizePeerBaseUrl, PeerRequestError, RemotePeerTokenClient } from './peer-client'
import { LanIdentity } from './lan-auth'
import { LanPairing } from './lan-pairing'
import './protocol'
import { SqliteReadError } from './sqlite-reader'
import { TokenCollector, rangeWindowMs } from './token-collector'
import type {
  CsvQuery,
  DashboardQuery,
  WideOptions,
  CurrencyCode,
  AutomationUsageRow,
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

export interface WorkerDepsOverride {
  cliRunner?: OrcaCliRunner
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

const AUTOMATION_COLUMNS = 'ScheduledTokens,AutomationTokens,AutomationBreakdownJSON'

function automationNames(rows?: AutomationUsageRow[]): string[] {
  return Array.isArray(rows) ? rows.map(r => r?.name || '') : []
}

// Keep one row per Bot or session so summing TotalTokens remains safe.
function automationColumns(rows?: AutomationUsageRow[]): Array<string | number> {
  if (!Array.isArray(rows) || !rows.length) return ['', '', '']
  const tasks = rows.filter(r => r && Number.isFinite(r.totalTokens) && r.totalTokens >= 0)
  return [
    tasks.reduce((n, r) => n + (r.trigger === 'scheduled' ? r.totalTokens : 0), 0),
    tasks.reduce((n, r) => n + r.totalTokens, 0),
    JSON.stringify(tasks.map(({ id, name, trigger, runs, totalTokens, requests, costUsd }) =>
      ({ id, name, trigger, runs, totalTokens, requests, costUsd })))
  ]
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
    peerTelemetryLoopbackOnly: false,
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

  const cliRunner = testDepsOverride?.cliRunner ?? new OrcaCliRunner(() => orcaCliOverride)
  const navigation = new PageNavigation(cliRunner, () => orca.panels.post('monitor.navigate', {}))
  const tokenCollector = testDepsOverride?.tokenCollector ?? new TokenCollector({ orca })
  const avatarLoader = testDepsOverride?.avatarLoader ?? new BotAvatarLoader()
  const remoteTokenClient = new RemotePeerTokenClient()
  const identity = new LanIdentity(orca.secrets)
  const machineCollector =
    testDepsOverride?.machineCollector ??
    new MachineCollector({
      cliRunner,
      signRequest: identity.sign,
      getCustomMachines: () => customMachines,
      isRemoteProbeEnabled: () => settings.remoteProbeEnabled,
      getRemoteTimeoutMs: () => settings.remoteProbeTimeoutSec * 1000,
      getLocalActiveAgents: () => tokenCollector.getActiveAgentsCount()
    })

  let latestMachines = machineCollector.getCurrentMachines()

  const pairing = new LanPairing({
    storage: orca.storage,
    identity,
    name: () => machineCollector.getLocalMachineName(),
    port: () => !disposed && settings.enablePeerTelemetryServer && settings.peerTelemetryReady ? settings.peerTelemetryPort : 0,
    canProbe: () => !disposed && settings.remoteProbeEnabled,
    loopbackOnly: () => settings.peerTelemetryLoopbackOnly,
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
    const wasLoopbackOnly = settings.peerTelemetryLoopbackOnly
    try {
      const s = await orca.settings.get()
      settings = {
        language: ((s.language as UiLanguage) || 'auto'),
        refreshIntervalSec: Math.max(1, Math.min(30, Number(s.refreshIntervalSec) || 2)),
        currency: ((s.currency as CurrencyCode) || 'USD'),
        remoteProbeEnabled: s.remoteProbeEnabled === true,
        remoteProbeTimeoutSec: Math.max(2, Math.min(15, Number(s.remoteProbeTimeoutSec) || 4)),
        enablePeerTelemetryServer: Boolean(s.enablePeerTelemetryServer),
        peerTelemetryLoopbackOnly: s.peerTelemetryLoopbackOnly === true,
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
    if (!settings.enablePeerTelemetryServer || settings.peerTelemetryPort !== wideServer.getPeerServerPort() ||
        wasLoopbackOnly !== settings.peerTelemetryLoopbackOnly) pairing.close()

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
        peerToken,
        settings.peerTelemetryLoopbackOnly
      )
      settings.peerTelemetryReady = settings.enablePeerTelemetryServer &&
        wideServer.getPeerServerPort() === settings.peerTelemetryPort &&
        wideServer.getPeerServerAddress() === (settings.peerTelemetryLoopbackOnly ? '127.0.0.1' : '0.0.0.0')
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
    if (tokenCollector.historyUnavailable) throw new SqliteReadError()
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
    if (tokenCollector.historyUnavailable) throw new SqliteReadError()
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
    if (err instanceof SqliteReadError) return 'local_history_unavailable'
    const code = err instanceof PeerRequestError ? err.code : 'peer_unreachable'
    return `${code}:${err instanceof Error ? err.message : String(err)}`
  }

  async function buildSnapshot(opts: DashboardQuery = {}, forExport = false, allowPending = false): Promise<DashboardSnapshot> {
    const range = opts.range || '7d'
    const agent = opts.agent || 'all'
    const source = opts.source || 'local'
    // A multi-GB provider history can take longer to index than a panel RPC.
    // Only the native panel may opt into early operational data. Exports,
    // legacy dashboards and authenticated LAN consumers wait for real totals.
    const warming = allowPending && source === 'local' && tokenCollector.initialScanPending
    if (warming) {
      const scan = tokenCollector.refreshAll(false)
      await Promise.race([scan, new Promise(resolve => setTimeout(resolve, 230))])
      if (tokenCollector.historyUnavailable) throw new SqliteReadError()
    }
    if (opts.forceRefresh || latestMachines.machines.length === 0) {
      latestMachines = await machineCollector.sampleAll(Boolean(opts.forceRefresh))
    }

    const peer = source === 'local' ? null : machineCollector.getHttpPeerById(source)
    if (source !== 'local' && !peer && !forExport) {
      // A persisted machine selection can outlive its configuration. The caller
      // sees the changed sourceId and resets its filters before rendering.
      return buildSnapshot({ source: 'local', range })
    }
    const context = {
      sourceId: source,
      sourceName: peer?.name || (source === 'local' ? machineCollector.getLocalMachineName() : source),
      sourceKind: source === 'local' ? 'local' as const : 'lan-http' as const,
      range,
      agentFilter: agent,
      tokenSources: machineCollector.getTokenSources(),
      customMachines: customMachines.slice(),
      settings: { ...settings },
      wideUrl: wideServer.getWideUrl({ ...opts, source })
    }
    try {
      if (source !== 'local' && !peer) throw new Error('Unknown remote machine')
      const loadingHistory = warming && tokenCollector.initialScanPending
      const data = loadingHistory ? {
        generatedAt: Date.now(), ...tokenCollector.buildUsageView(range,agent,opts.focusDate)
      } : peer
        ? await remoteTokenClient.fetchTokenSnapshot(peer, { range, agent, focusDate: opts.focusDate, forceRefresh: opts.forceRefresh }, settings.remoteProbeTimeoutSec * 1000)
        : await buildLocalPeerTokenSnapshot(opts)
      // Schedules and execution logs belong to this machine only. A task can
      // switch engines; the scheduler cannot attribute its outcomes per engine.
      const history = !peer && agent === 'all' && !data.focusDate ? tokenCollector.getBotHistory() : null
      const bots = (data.bots || []).map(({ signal: _signal, ...bot }) => {
        if (!history) return bot
        return { ...bot, signal: tokenCollector.getBotSignal(bot.id, bot.active || bot.liveSpeedTps > 0) }
      })
      const until = data.generatedAt || Date.now()
      return {
        ...context,
        ...latestMachines,
        hiddenMachines,
        ...(loadingHistory ? { loadingHistory: true } : {}),
        generatedAt: data.generatedAt || Date.now(),
        sourceError: null,
        // Budgets are always local, machine-wide calendar totals. Never include
        // them in a peer response or calculate them from the selected range.
        ...(source === 'local' && !loadingHistory ? { budgets: alerts.budgets(() => tokenCollector.getAlertUsage()) } : {}),
        availableAgents: data.availableAgents || [],
        summary: data.summary,
        sourceToday: data.sourceToday,
        sourceTimeZone: data.sourceTimeZone,
        focusDate: data.focusDate ?? null,
        focusSummary: data.focusSummary ?? null,
        previousSummary: data.previousSummary ?? null,
        costComparison: data.costComparison ?? null,
        sessions: data.sessions || [],
        breakdown: data.breakdown ?? null,
        trends: data.trends || [],
        heatmap: data.heatmap || [],
        heatmapStart: data.heatmapStart ?? null,
        speedSeries: data.speedSeries || [],
        bots,
        tasks: buildTasks(bots, history, rangeWindowMs(range, until), until),
        ...(history ? { taskRevision: tokenCollector.taskRevision } : {}),
        hasRunHistory: Boolean(history?.available),
        projects: data.projects || [],
        models: data.models || [],
        activeStreams: data.activeStreams || []
      }
    } catch (err) {
      if (source === 'local') throw err
      return {
        ...context,
        ...latestMachines,
        hiddenMachines,
        generatedAt: Date.now(),
        sourceError: sourceError(err),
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
        ...(!peer && agentFilter === 'all' && !focusDate ? { taskRevision: tokenCollector.taskRevision } : {}),
        activeStreams: data.activeStreams || [],
        botLive: (data.botLive || []).map(({ signal: _signal, ...item }) =>
          !peer && agentFilter === 'all' && !focusDate
            ? { ...item, signal: tokenCollector.getBotSignal(item.id, item.active || item.liveSpeedTps > 0) } : item),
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
      const peer = machineCollector.getHttpPeerById(src)
      if (!peer) return { sourceId: src, avatars: {}, unavailable: true }
      const avatars = await remoteTokenClient.fetchAvatars(
        peer,
        settings.remoteProbeTimeoutSec * 1000,
        Boolean(opts?.forceRefresh)
      )
      return { sourceId: src, avatars }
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
    customMachines = customMachines.filter((m) => m.id !== id)
    await orca.storage.set(STORAGE_CUSTOM_MACHINES, customMachines as unknown as import('orca/host').JsonValue)
    remoteTokenClient.clearAvatarCache()
    latestMachines = await machineCollector.sampleAll(true)
    if (sidebarQuery.source && sidebarQuery.source !== 'local' && !machineCollector.getHttpPeerById(sidebarQuery.source)) {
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
    if (snap.sourceError) throw new Error(snap.sourceError)
    if (opts.focusDate && snap.focusDate !== opts.focusDate) throw new Error('Selected date unavailable on this machine')
    const period = snap.focusDate || snap.range
    const hostSlug =
      snap.sourceId !== 'local'
        ? `${snap.sourceName.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-|-$/g, '') || 'remote'}-`
        : ''
    if (opts.kind === 'botHealth' || opts.kind === 'automations') {
      const include = opts.ids ? new Set(opts.ids) : null
      const iso = (v?: number | null) => v && Number.isFinite(v) && Math.abs(v) < 8.64e15 ? new Date(v).toISOString() : ''
      const tasks = snap.tasks ?? []
      const rows: string[] = []
      if (opts.kind === 'automations') {
        rows.push('TaskID,Task,BotID,Bot,Enabled,NextRunUTC,LastRunUTC,LastStatus,Completed,Failed,Skipped,Cancelled,Running,Pending,Unknown,ScheduledWithUsage,ManualWithUsage,OtherWithUsage,TotalTokens,Requests,EstCostUSD')
        for (const item of tasks) {
          if (include && !include.has(JSON.stringify([item.botId, item.id]))) continue
          if (!matches(item.name, item.botName, item.id)) continue
          const c = item.counts
          rows.push([item.id, item.name, item.botId, item.botName, item.enabled == null ? '' : item.enabled ? 'yes' : 'no',
            iso(item.nextRunAt), iso(item.recent[0]?.time), item.recent[0]?.state, c?.completed, c?.failed,
            c?.skipped, c?.cancelled, c?.running, c?.pending, c?.unknown, item.attributed.scheduled,
            item.attributed.manual, item.attributed.other, item.totalTokens, item.requests, item.costUsd.toFixed(4)
          ].map(csvEscape).join(','))
        }
      } else {
        rows.push('BotID,Bot,Agent,Model,State,StateSinceUTC,LastActivityUTC,LastOutcome,OpenChats,TokensPerSec,TotalTokens,EstCostUSD,Requests,Sessions,CacheHitRate,Tasks,Completed,Failed')
        for (const b of snap.bots) {
          if (include && !include.has(b.id)) continue
          const owned = tasks.filter(row => row.botId === b.id)
          if (!matches(b.name, b.model, b.agent, ...owned.map(task => task.name))) continue
          const status = b.signal?.state ?? (b.paused ? 'paused' : b.active || b.liveSpeedTps > 0 ? 'running' : 'unknown')
          rows.push([b.id, b.name, b.agent, b.model, status, iso(b.signal?.since),
            iso(Math.max(b.lastActiveAt ?? 0, b.signal?.lastActivityAt ?? 0)), b.signal?.lastOutcome,
            b.signal?.openChats, b.liveSpeedTps, b.totalTokens, b.costUsd.toFixed(4), b.requests, b.sessions,
            (100 * b.cacheHitRate).toFixed(1) + '%', owned.length,
            ...(['completed', 'failed'] as const).map(status => snap.hasRunHistory
              ? owned.reduce((sum, t) => sum + (t.counts?.[status] ?? 0), 0) : '')
          ].map(csvEscape).join(','))
        }
      }
      return { filename: `orca-monitor-${hostSlug}${opts.kind}-${period}-${dateStamp}.csv`, csv: rows.join('\n') }
    }
    if (opts.kind === 'sessions') {
      const header = 'Entity,Provider,Model,SessionId,Tools,TotalTokens,Requests,EstCostUSD,FirstActiveUTC,LastActiveUTC,' + AUTOMATION_COLUMNS
      const rows = (snap.sessions || [])
        .flatMap(r => opts.botId && Array.isArray(r.botShares) ? r.botShares : [r])
        .filter(r => !opts.botId || (r.entityKind === 'bot' && r.entityId === opts.botId))
        .filter(r => !opts.taskId || r.automations?.some(t => t.id === opts.taskId))
        .filter((r) => matches(r.entityName, r.provider, r.model, r.sessionId, r.tools.join(' '), ...automationNames(r.automations)))
        .map((r) => [
          r.entityName, r.provider, r.model, r.sessionId, r.tools.join(';'), r.totalTokens, r.requests,
          r.costUsd.toFixed(4), new Date(r.firstActiveAt).toISOString(), new Date(r.lastActiveAt).toISOString(),
          ...automationColumns(r.automations)
        ].map(csvEscape).join(','))
      return { filename: `orca-monitor-${hostSlug}sessions-${period}.csv`, csv: [header, ...rows].join('\n') }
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
    const header = 'Bot,Agent,Model,Host,Active,TotalTokens,FreshInput,Output,CacheRead,CacheWrite,Requests,CacheHitRate,AvgSpeedTps,LiveSpeedTps,EstCostUSD,' + AUTOMATION_COLUMNS
    const rows = snap.bots.filter((b) => matches(b.name, b.model, '', b.agent, ...automationNames(b.automations))).map((b) =>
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
        b.costUsd.toFixed(4),
        ...automationColumns(b.automations)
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
      // Don't hold machine samples, permission alerts or the status bar behind
      // a multi-GB first scan. TokenCollector shares a single in-flight sample.
      const speed = tokenCollector.sampleLiveSpeed()
      const [speedPoint] = await Promise.all([
        tokenCollector.initialScanPending ? Promise.race([speed,new Promise<null>(resolve=>setTimeout(()=>resolve(null),250))]) : speed,
        machineCollector.sampleAll(false)
      ])
      if (!speedPoint && !disposed) await tokenCollector.sampleBotHistory()
      if (disposed) return
      // Visibility may change while the token sample is still in flight.
      latestMachines = machineCollector.getCurrentMachines()
      const messages = alerts.evaluate(latestMachines.machines, speedPoint && !tokenCollector.historyUnavailable
        ? () => tokenCollector.getAlertUsage() : null)
      const pulse = tokenCollector.getBotPulse()
      messages.push(...alerts.waitingBots(pulse.waiting))
      messages.push(...alerts.botFailures(tokenCollector.getBotHistory()))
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
      const liveTps = speedPoint?.totalTps ?? 0

      const localText =
        liveTps >= 1
          ? `${formatCompactRate(liveTps)} · CPU ${cpuPct}%`
          : `CPU ${cpuPct}% · RAM ${memPct}%`
      const text = pulse.waiting.length ? `! ${pulse.waiting.length} Bot · ${localText}` : localText
      const tone: 'neutral' | 'accent' | 'warning' | 'danger' =
        cpuPct >= 90 || memPct >= 93 || diskPct >= 95
          ? 'danger'
          : cpuPct >= 75 || memPct >= 85 || diskPct >= 88 || pulse.waiting.length
            ? 'warning'
            : liveTps >= 1
              ? 'accent'
              : 'neutral'
      const localSpeed = speedPoint ? ` · Local ${formatCompactRate(liveTps)}` : ''
      const tooltip = `Pulse Monitor · ${alerts.botStatus(pulse.running,pulse.waiting.length)}${localSpeed} · CPU ${cpuPct}% · RAM ${memPct}% · Disk ${diskPct}% (${latestMachines.fleet.onlineMachines}/${latestMachines.fleet.totalMachines} online)`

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
      if (!speedPoint) {
        orca.panels.post('monitor.invalidate', { full: true })
        return
      }
      const tickPayload = await getTick(sidebarQuery.source && sidebarQuery.source !== 'local' ? {} : sidebarQuery)
      if (!disposed) {
        if (fitsPanelEvent(tickPayload)) orca.panels.post('monitor.tick', tickPayload)
        else orca.panels.post('monitor.invalidate', { full: false })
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
    pairing.restore().catch(() => orca.log('Could not load approved LAN viewers'))
  ]).then(() => {
    if (!testDepsOverride?.disablePolling) {
      void runLiveTick().then(() => restartPolling())
    }
  })

  function toStrictJson<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T
  }

  orca.panels.handle('monitor.surface', (_input, { panel }) => navigation.surface(panel.contributionId))
  orca.panels.handle('monitor.openPage', async (input) => {
    await ready
    return { ok: await navigation.open(input) }
  })

  const transfers = new PanelTransfers()
  orca.panels.handle('monitor.readPart', ({transfer,offset}, {panel}) => transfers.next(panel,transfer,offset))
  orca.panels.handle('monitor.getSnapshot', async (input, { panel }) => {
    await ready
    const { forceRefresh, allowPending, ...query } = input || {}
    if (panel.contributionId !== PAGE_ID) sidebarQuery = query
    const snapshot = await buildSnapshot({ ...query, forceRefresh }, false, allowPending === true)
    if (sidebarQuery === query && query.source && snapshot.sourceId !== query.source) {
      sidebarQuery = { range: query.range, source: snapshot.sourceId }
    }
    return transfers.reply(panel,snapshot)
  })

  orca.panels.handle('monitor.getTick', async (input, {panel}) => {
    await ready
    return transfers.reply(panel,await getTick(input))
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
    const result = await getBotAvatarsForSource({
      source: input?.source,
      forceRefresh: !input?.after && input?.forceRefresh
    })
    return { ...result, ...avatarPage(result.avatars,input?.after) }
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

  orca.panels.handle('monitor.exportCsv', async (input, {panel}) => {
    await ready
    return transfers.reply(panel,await exportCsv(input))
  })

  // Commands
  orca.commands.register('pulse-monitor.openPage', async () => {
    await ready
    // Clicking a waiting indicator should take the user to the actual Bot,
    // even if the page previously showed a different machine or engine.
    const first = tokenCollector.getBotPulse().waiting.sort((a,b) => a.since-b.since)[0]
    const opened = await navigation.open(first
      ? { view: 'bots', source: 'local', agent: 'all', filter:'attention', botId:first.id }
      : undefined)
    return opened ? 'Pulse Monitor' : 'Open Monitor from Orca navigation. Check the Orca CLI path in settings.'
  })
  orca.commands.register('pulse-monitor.openBots', async () => {
    await ready
    return await navigation.open({ view: 'bots', source: 'local', agent: 'all' })
      ? 'Pulse Monitor · Bots' : 'Open Monitor from Orca navigation. Check the Orca CLI path in settings.'
  })
  orca.commands.register('pulse-monitor.openWide', async () => {
    await ready
    const res = await openWideDashboard()
    return res.message
  })

  orca.commands.register('pulse-monitor.refresh', async () => {
    await ready
    const snap = toStrictJson(await buildSnapshot({ ...sidebarQuery, forceRefresh: true }))
    if (fitsPanelEvent(snap)) orca.panels.post('monitor.snapshot', snap)
    else orca.panels.post('monitor.invalidate', { full: true })
    return `Refreshed ${snap.bots.length} bots, ${snap.projects.length} projects, ${snap.machines.length} machines.`
  })

  // Events
  orca.events.on('agent.status.changed', (payload) => {
    tokenCollector.notifyAgentStatus(payload.workspaceListId ?? payload.workspaceId, payload.mainAgent?.state ?? payload.state,
      payload.receivedAt, payload.mainAgent?.outcome, payload.mainAgent?.stateStartedAt, payload.paneKey)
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
    transfers.close()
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
