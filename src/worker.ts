// Orca trusted-worker entrypoint for Orca Monitor (pulse-monitor).
// Collects real-time token usage & speed per bot/project, plus multi-machine CPU/Memory/Network/Disk telemetry.

import * as crypto from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import { BotAvatarLoader } from './avatar-loader'
import { MachineCollector } from './machine-collector'
import { OrcaCliRunner } from './orca-paths'
import './protocol'
import { TokenCollector } from './token-collector'
import type {
  CurrencyCode,
  CustomMachineConfig,
  DashboardSnapshot,
  LiveTickPayload,
  MonitorSettingsSnapshot,
  RangePreset,
  UiLanguage
} from './types'
import { WideDashboardServer } from './wide-server'

const STORAGE_CUSTOM_MACHINES = 'customMachines'
const STORAGE_PEER_TOKEN = 'peerTelemetryToken'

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
  const s = String(v ?? '')
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

export default function activate(orca: OrcaWorkerApi): void {
  let settings: MonitorSettingsSnapshot = {
    language: 'auto',
    refreshIntervalSec: 2,
    currency: 'USD',
    remoteProbeEnabled: true,
    remoteProbeTimeoutSec: 4,
    enablePeerTelemetryServer: false,
    peerTelemetryPort: 19680,
    peerTelemetryToken: null
  }
  let orcaCliOverride = ''
  let customMachines: CustomMachineConfig[] = []
  let activeRange: RangePreset = '7d'
  let activeAgent = 'all'
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let tickInFlight = false
  let disposed = false

  const cliRunner = new OrcaCliRunner(() => orcaCliOverride)
  const tokenCollector = testDepsOverride?.tokenCollector ?? new TokenCollector({ orca })
  const avatarLoader = testDepsOverride?.avatarLoader ?? new BotAvatarLoader()
  const machineCollector =
    testDepsOverride?.machineCollector ??
    new MachineCollector({
      cliRunner,
      getCustomMachines: () => customMachines,
      isRemoteProbeEnabled: () => settings.remoteProbeEnabled,
      getRemoteTimeoutMs: () => settings.remoteProbeTimeoutSec * 1000,
      getLocalActiveAgents: () => tokenCollector.getActiveAgentsCount()
    })

  let latestMachines = {
    fleet: {
      totalMachines: 0,
      onlineMachines: 0,
      pairedOnlyMachines: 0,
      totalCpuCores: 0,
      avgCpuPercent: 0,
      totalMemBytes: 0,
      usedMemBytes: 0,
      memPercent: 0,
      totalDiskBytes: 0,
      usedDiskBytes: 0,
      diskPercent: 0,
      totalNetRxBps: 0,
      totalNetTxBps: 0
    },
    machines: [] as DashboardSnapshot['machines']
  }

  async function loadSettingsAndStorage(): Promise<void> {
    try {
      const s = await orca.settings.get()
      settings = {
        language: ((s.language as UiLanguage) || 'auto'),
        refreshIntervalSec: Math.max(1, Math.min(30, Number(s.refreshIntervalSec) || 2)),
        currency: ((s.currency as CurrencyCode) || 'USD'),
        remoteProbeEnabled: s.remoteProbeEnabled !== false,
        remoteProbeTimeoutSec: Math.max(2, Math.min(15, Number(s.remoteProbeTimeoutSec) || 4)),
        enablePeerTelemetryServer: Boolean(s.enablePeerTelemetryServer),
        peerTelemetryPort: Math.max(1024, Math.min(65535, Number(s.peerTelemetryPort) || 19680)),
        peerTelemetryToken: settings.peerTelemetryToken
      }
      orcaCliOverride = typeof s.orcaCliPath === 'string' ? s.orcaCliPath : ''
    } catch {
      // keep defaults
    }

    try {
      const saved = await orca.storage.get(STORAGE_CUSTOM_MACHINES)
      if (Array.isArray(saved)) {
        customMachines = saved.filter(
          (x): x is CustomMachineConfig =>
            Boolean(x && typeof x === 'object' && typeof (x as CustomMachineConfig).id === 'string')
        )
      }
    } catch {
      customMachines = []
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
    } catch {
      // ignore storage errors in restricted environments
    }
  }

  async function buildSnapshot(opts?: {
    range?: RangePreset
    agent?: string
    forceRefresh?: boolean
  }): Promise<DashboardSnapshot> {
    if (opts?.range) activeRange = opts.range
    if (opts?.agent !== undefined) activeAgent = opts.agent || 'all'

    const needMachines = Boolean(opts?.forceRefresh) || latestMachines.machines.length === 0
    await Promise.all([
      tokenCollector.refreshAll(Boolean(opts?.forceRefresh)),
      tokenCollector.sampleLiveSpeed(),
      needMachines
        ? machineCollector.sampleAll(Boolean(opts?.forceRefresh)).then((res) => {
            latestMachines = res
          })
        : Promise.resolve()
    ])

    const usage = tokenCollector.buildUsageView(activeRange, activeAgent)

    return {
      generatedAt: Date.now(),
      range: activeRange,
      agentFilter: activeAgent,
      availableAgents: usage.availableAgents,
      summary: usage.summary,
      trends: usage.trends,
      heatmap: usage.heatmap,
      speedSeries: usage.speedSeries,
      bots: usage.bots,
      projects: usage.projects,
      models: usage.models,
      activeStreams: usage.activeStreams,
      fleet: latestMachines.fleet,
      machines: latestMachines.machines,
      customMachines: customMachines.slice(),
      settings: { ...settings },
      wideUrl: wideServer.getWideUrl()
    }
  }

  async function saveCustomMachine(input: {
    id?: string
    name: string
    mode: 'ssh' | 'http'
    target: string
    token?: string
    linkedDeviceId?: string | null
  }): Promise<{ ok: true; machine: CustomMachineConfig; machines: CustomMachineConfig[] }> {
    const cleanTarget = input.target.trim()
    const cleanName = input.name.trim() || cleanTarget
    if (!cleanTarget) {
      const err = new Error('Target is required') as Error & { code: string }
      err.code = 'invalid_params'
      throw err
    }

    const id = input.id?.trim() || crypto.randomUUID()
    const entry: CustomMachineConfig = {
      id,
      name: cleanName,
      mode: input.mode === 'http' ? 'http' : 'ssh',
      target: cleanTarget,
      linkedDeviceId: input.linkedDeviceId ?? null
    }
    const cleanToken = input.token?.trim()
    if (cleanToken) entry.token = cleanToken

    const idx = customMachines.findIndex((m) => m.id === id)
    if (idx >= 0) {
      customMachines[idx] = entry
    } else {
      customMachines.push(entry)
    }

    await orca.storage.set(STORAGE_CUSTOM_MACHINES, customMachines as unknown as import('orca/host').JsonValue)
    latestMachines = await machineCollector.sampleAll(true)
    return { ok: true, machine: entry, machines: customMachines.slice() }
  }

  async function deleteCustomMachine(id: string): Promise<{ ok: true; machines: CustomMachineConfig[] }> {
    customMachines = customMachines.filter((m) => m.id !== id)
    await orca.storage.set(STORAGE_CUSTOM_MACHINES, customMachines as unknown as import('orca/host').JsonValue)
    latestMachines = await machineCollector.sampleAll(true)
    return { ok: true, machines: customMachines.slice() }
  }

  async function openWorkspace(workspaceId: string): Promise<{ ok: boolean; message?: string }> {
    if (!workspaceId) return { ok: false, message: 'No workspaceId available' }
    try {
      await orca.host.call('workspace.open', { workspaceId })
      return { ok: true }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
  }

  async function exportCsv(opts: {
    range?: RangePreset
    agent?: string
    kind: 'bots' | 'projects' | 'models'
  }): Promise<{ filename: string; csv: string }> {
    const snap = await buildSnapshot({ range: opts.range, agent: opts.agent })
    const dateStamp = new Date().toISOString().slice(0, 10)
    if (opts.kind === 'projects') {
      const header = 'Project,Kind,Host,Agents,TotalTokens,FreshInput,Output,CacheRead,CacheWrite,Requests,CacheHitRate,AvgSpeedTps,LiveSpeedTps,EstCostUSD'
      const rows = snap.projects.map((p) =>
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
      return { filename: `orca-monitor-projects-${snap.range}-${dateStamp}.csv`, csv: [header, ...rows].join('\n') }
    }
    if (opts.kind === 'models') {
      const header = 'Model,Provider,TotalTokens,FreshInput,Output,CacheRead,CacheWrite,Requests,CacheHitRate,AvgSpeedTps,EstCostUSD'
      const rows = snap.models.map((m) =>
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
      return { filename: `orca-monitor-models-${snap.range}-${dateStamp}.csv`, csv: [header, ...rows].join('\n') }
    }
    const header = 'Bot,Agent,Model,Host,Active,TotalTokens,FreshInput,Output,CacheRead,CacheWrite,Requests,CacheHitRate,AvgSpeedTps,LiveSpeedTps,EstCostUSD'
    const rows = snap.bots.map((b) =>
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
    return { filename: `orca-monitor-bots-${snap.range}-${dateStamp}.csv`, csv: [header, ...rows].join('\n') }
  }

  const wideServer = new WideDashboardServer({
    getSnapshot: (opts) => buildSnapshot(opts),
    getBotAvatars: async () => ({ avatars: await avatarLoader.loadAll() }),
    saveCustomMachine,
    deleteCustomMachine,
    probeMachinesNow: async () => {
      latestMachines = await machineCollector.sampleAll(true)
      return { ok: true, generatedAt: Date.now() }
    },
    openWorkspace,
    exportCsv,
    getPeerTelemetry: () => machineCollector.getLocalTelemetryForPeer()
  })

  async function openWideDashboard(locale?: string): Promise<{ ok: boolean; url: string | null; message: string }> {
    try {
      const effectiveLocale =
        locale || (settings.language && settings.language !== 'auto' ? settings.language : undefined)
      const url = await wideServer.ensureWideServer(effectiveLocale)
      const res = await cliRunner.runJson<Record<string, unknown>>(['tab', 'create', '--url', url, '--json'], {
        timeoutMs: 6_000
      })
      if (res) {
        return { ok: true, url, message: 'Opened Wide Dashboard tab in Orca' }
      }
      return { ok: false, url, message: 'Wide Dashboard ready at local URL' }
    } catch (err) {
      return {
        ok: false,
        url: wideServer.getWideUrl(locale),
        message: err instanceof Error ? err.message : String(err)
      }
    }
  }

  async function runLiveTick(): Promise<void> {
    if (tickInFlight || disposed) return
    tickInFlight = true
    try {
      const [speedPoint, machineRes] = await Promise.all([
        tokenCollector.sampleLiveSpeed(),
        machineCollector.sampleAll(false)
      ])
      latestMachines = machineRes
      const usage = tokenCollector.buildUsageView(activeRange, activeAgent)

      const tickPayload: LiveTickPayload = {
        generatedAt: Date.now(),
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
        botLive: usage.bots.map((b) => ({
          id: b.id,
          active: b.active,
          liveSpeedTps: b.liveSpeedTps,
          liveOutputSpeedTps: b.liveOutputSpeedTps,
          totalTokens: b.totalTokens,
          sparkline: b.sparkline
        })),
        projectLive: usage.projects.map((p) => ({
          id: p.id,
          active: p.active,
          liveSpeedTps: p.liveSpeedTps,
          liveOutputSpeedTps: p.liveOutputSpeedTps,
          totalTokens: p.totalTokens,
          sparkline: p.sparkline
        })),
        fleet: latestMachines.fleet,
        machines: latestMachines.machines
      }

      orca.panels.post('monitor.tick', tickPayload)
      wideServer.broadcastTick(tickPayload)

      // Update Orca Status Bar item
      const local = latestMachines.machines.find((m) => m.id === 'local')
      const cpuPct = local ? Math.round(local.cpu.usagePercent) : 0
      const memPct = local ? Math.round(local.memory.usagePercent) : 0
      const diskPct = local ? Math.round(local.disk.usagePercent) : 0
      const liveTps = usage.summary.liveSpeedTps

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
      const tooltip = `Orca Monitor · Live ${formatCompactRate(liveTps)} · CPU ${cpuPct}% · RAM ${memPct}% · Disk ${diskPct}% (${latestMachines.fleet.onlineMachines}/${latestMachines.fleet.totalMachines} online)`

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
  const ready = loadSettingsAndStorage().then(() => {
    if (!testDepsOverride?.disablePolling) {
      void runLiveTick().then(() => restartPolling())
    }
  })

  orca.panels.handle('monitor.getSnapshot', async (input) => {
    await ready
    try {
      return await buildSnapshot({
        range: input?.range,
        agent: input?.agent,
        forceRefresh: input?.forceRefresh
      })
    } catch (err) {
      orca.log(`getSnapshot error: ${err instanceof Error ? err.message : String(err)}`)
      throw err
    }
  })

  orca.panels.handle('monitor.getBotAvatars', async () => {
    await ready
    return { avatars: await avatarLoader.loadAll() }
  })

  orca.panels.handle('monitor.saveCustomMachine', async (input) => {
    await ready
    return saveCustomMachine(input)
  })

  orca.panels.handle('monitor.deleteCustomMachine', async (input) => {
    await ready
    return deleteCustomMachine(input.id)
  })

  orca.panels.handle('monitor.probeMachinesNow', async () => {
    await ready
    latestMachines = await machineCollector.sampleAll(true)
    return { ok: true, generatedAt: Date.now() }
  })

  orca.panels.handle('monitor.openWideDashboard', async (input) => {
    await ready
    return openWideDashboard(input?.locale)
  })

  orca.panels.handle('monitor.openWorkspace', async (input) => {
    await ready
    return openWorkspace(input.workspaceId)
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
    const snap = await buildSnapshot({ forceRefresh: true })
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
