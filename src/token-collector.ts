// Multi-source token consumption & real-time generation speed collector for Orca Monitor.
// Unifies:
//   1. Orca profile-state.db (bots, projects, repos, folderWorkspaces) + Host API
//   2. Orca agent-session-domain.db (Antigravity & native chat turns + live streaming velocity)
//   3. Orca orca-codex-usage.json + live ~/.codex/sessions/**/*.jsonl tailing
//   4. Local ~/.claude/projects/*/*.jsonl incremental scanner
//   5. Orca Host API agent.listSessions & agents.list (fallback + active running signals)

import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { getActiveProfileStateDbPath, getOrcaDataDir } from './orca-paths'
import { estimateCostUsd } from './pricing'
import { querySqliteReadonly } from './sqlite-reader'
import type {
  ActiveStreamItem,
  BotUsageRow,
  HeatmapDay,
  ModelUsageRow,
  ProjectUsageRow,
  RangePreset,
  SpeedSample,
  TokenSummary,
  TrendBucket
} from './types'

interface BotMeta {
  id: string
  name: string
  agent: string
  model: string | null
  hostId: string
  folderWorkspaceId: string | null
  folderPath: string | null
  paused: boolean
}

interface ProjectMeta {
  id: string
  name: string
  kind: 'git' | 'folder'
  path: string
  hostId: string
  sourceRepoIds: string[]
  workspaceId: string | null
}

/** Canonical normalized token event (one turn, API message, or aggregated daily/session bucket). */
export interface TokenEventRecord {
  id: string
  source: 'orca-journal' | 'orca-codex-json' | 'codex-jsonl' | 'claude-jsonl' | 'host-sessions'
  timestamp: number // ms epoch
  durationMs: number | null // valid active duration for speed calculation
  provider: string
  model: string
  entityKind: 'bot' | 'project'
  entityId: string
  entityName: string
  workspaceId: string | null
  sessionId: string
  inputTokens: number // total input (may include cached)
  freshInputTokens: number // non-cached fresh input
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  totalTokens: number
  requests: number
  costUsd: number
  outputEstimated: boolean
  running?: boolean
}

interface LiveObservation {
  timestamp: number
  outputTokens: number
}

interface ActiveSessionState {
  sessionId: string
  entityKind: 'bot' | 'project'
  entityId: string
  entityName: string
  provider: string
  model: string | null
  workspaceId: string | null
  startedAt: number
  updatedAt: number
  turnTokens: number
  state: 'running' | 'recent'
  liveSpeedTps: number
  liveOutputSpeedTps: number
}

interface CachedFileEntry {
  mtimeMs: number
  size: number
  events: TokenEventRecord[]
  latestTotals?: {
    sessionId: string
    timestamp: number
    totalTokens: number
    outputTokens: number
    cwd: string | null
    model: string
    provider: string
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const SPEED_HISTORY_MAX = 60
const SPARKLINE_MAX = 24
const LIVE_WINDOW_MS = 12_000
const LIVE_STALE_MS = 18_000
const MAX_SINGLE_STREAM_OUTPUT_TPS = 2_500
const MAX_HIST_EVENT_OUTPUT_TPS = 2_000

function normalizePath(p: string | null | undefined): string {
  if (!p) return ''
  return path.normalize(p).replace(/\/+$/, '')
}

function localDateKey(ms: number): string {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function startOfLocalDay(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

export function rangeWindowMs(range: RangePreset, now = Date.now()): number {
  switch (range) {
    case 'today':
      return startOfLocalDay(now)
    case '24h':
      return now - DAY_MS
    case '7d':
      return now - 7 * DAY_MS
    case '14d':
      return now - 14 * DAY_MS
    case '30d':
      return now - 30 * DAY_MS
    case 'all':
      return 0
  }
}

function computeCacheHitRate(freshInput: number, cacheWrite: number, cacheRead: number): number {
  const denom = freshInput + cacheWrite + cacheRead
  return denom > 0 ? Math.min(1, Math.max(0, cacheRead / denom)) : 0
}

function isReasonableDuration(durationMs: number | null, outputTokens: number): durationMs is number {
  // Exclude sub-500ms glitches and >20min turns (usually paused awaiting human approval).
  // Speed is always measured strictly on output tokens (generation speed), never prompt/cache input.
  if (!durationMs || durationMs < 500 || durationMs > 20 * 60 * 1000) return false
  if (outputTokens <= 0) return false
  const tps = outputTokens / (durationMs / 1000)
  return tps >= 0.5 && tps <= MAX_HIST_EVENT_OUTPUT_TPS
}

export interface TokenCollectorDeps {
  orcaDataDir?: string
  homeDir?: string
  orca?: Pick<OrcaWorkerApi, 'host' | 'log'>
}

export class TokenCollector {
  private orcaDataDir: string
  private homeDir: string
  private orca?: Pick<OrcaWorkerApi, 'host' | 'log'>

  private botsById = new Map<string, BotMeta>()
  private botByFolderWsId = new Map<string, BotMeta>()
  private botByFolderPath = new Map<string, BotMeta>()
  private botByNameLower = new Map<string, BotMeta>()

  private projectsById = new Map<string, ProjectMeta>()
  private projectByRepoId = new Map<string, ProjectMeta>()
  private projectsByPathDesc: ProjectMeta[] = []

  private events: TokenEventRecord[] = []
  private lastFullRefreshAt = 0
  private refreshingFull: Promise<void> | null = null
  private samplingLive: Promise<SpeedSample> | null = null

  // Incremental file caches for Codex & Claude JSONL
  private codexFileCache = new Map<string, CachedFileEntry>()
  private claudeFileCache = new Map<string, CachedFileEntry>()

  // Real-time velocity tracking
  private sessionObs = new Map<string, LiveObservation[]>()
  private activeSessions = new Map<string, ActiveSessionState>()
  private speedHistory: SpeedSample[] = []
  private entitySparklines = new Map<string, number[]>() // key: `${kind}:${id}`
  private entityPeakSpeed = new Map<string, number>()

  // Live agent running workspaces signaled via events / agents.list
  private hostRunningWorkspaces = new Set<string>()
  private hostActiveAgentsCount = 0

  constructor(deps?: TokenCollectorDeps) {
    this.orcaDataDir = deps?.orcaDataDir ?? getOrcaDataDir()
    this.homeDir = deps?.homeDir ?? os.homedir()
    this.orca = deps?.orca
  }

  getActiveAgentsCount(): number {
    return Math.max(this.hostActiveAgentsCount, this.getActiveStreams().filter((s) => s.state === 'running').length)
  }

  notifyAgentStatus(workspaceId: string | null, state: string): void {
    if (!workspaceId) return
    if (state === 'working') {
      this.hostRunningWorkspaces.add(workspaceId)
    } else {
      this.hostRunningWorkspaces.delete(workspaceId)
    }
  }

  /** Full refresh of registries + historical token records (runs on startup and every ~20s or on demand). */
  async refreshAll(force = false): Promise<void> {
    const now = Date.now()
    if (!force && now - this.lastFullRefreshAt < 15_000 && this.events.length > 0) {
      return
    }
    if (this.refreshingFull) return this.refreshingFull

    this.refreshingFull = (async () => {
      try {
        await this.loadRegistries()

        const [codexJsonResult, codexJsonlResult, claudeEvents, journalEvents] = await Promise.all([
          this.loadOrcaCodexUsageJson(),
          this.scanCodexJsonlFiles(),
          this.scanClaudeJsonlFiles(),
          this.loadOrcaJournalTurns()
        ])

        // Merge Codex sources cleanly:
        // 1. Live JSONL sessions newer than orca-codex-usage.json take precedence per sessionId
        const mergedEvents: TokenEventRecord[] = []
        const coveredCodexSessionIds = new Set<string>()
        const coveredCodexWorkspaces = new Set<string>()

        for (const ev of codexJsonlResult.events) {
          coveredCodexSessionIds.add(ev.sessionId)
          if (ev.workspaceId) coveredCodexWorkspaces.add(ev.workspaceId)
          mergedEvents.push(ev)
        }
        for (const ev of codexJsonResult.events) {
          if (coveredCodexSessionIds.has(ev.sessionId)) continue
          if (ev.workspaceId) coveredCodexWorkspaces.add(ev.workspaceId)
          mergedEvents.push(ev)
        }

        // 2. Claude JSONL events
        for (const ev of claudeEvents) {
          mergedEvents.push(ev)
        }

        // 3. Orca journal turns (Antigravity + any other provider; skip Codex if covered by exact Codex sources)
        for (const ev of journalEvents) {
          if (
            ev.provider === 'codex' &&
            (coveredCodexSessionIds.size > 0 || (ev.workspaceId && coveredCodexWorkspaces.has(ev.workspaceId)))
          ) {
            continue
          }
          mergedEvents.push(ev)
        }

        // 4. Optional Host API agent.listSessions enrichment (for Gemini CLI / OpenCode / Pi etc.)
        const extraHostEvents = await this.loadHostSessionsFallback(mergedEvents)
        for (const ev of extraHostEvents) {
          mergedEvents.push(ev)
        }

        this.events = mergedEvents
        this.lastFullRefreshAt = Date.now()
      } finally {
        this.refreshingFull = null
      }
    })()

    return this.refreshingFull
  }

  /** Fast 2-second live tick: polls active turns + hot JSONL files to compute true output generation speed (tok/s). */
  async sampleLiveSpeed(): Promise<SpeedSample> {
    if (this.samplingLive) return this.samplingLive
    this.samplingLive = this.runSampleLiveSpeed().finally(() => {
      this.samplingLive = null
    })
    return this.samplingLive
  }

  private async runSampleLiveSpeed(): Promise<SpeedSample> {
    const now = Date.now()

    // Ensure initial load has occurred
    if (this.lastFullRefreshAt === 0) {
      await this.refreshAll(true)
    } else if (now - this.lastFullRefreshAt > 25_000) {
      // Background refresh of full historical data
      void this.refreshAll(false)
    }

    await Promise.all([
      this.sampleActiveJournalSessions(now),
      this.sampleActiveCodexAndClaudeFiles(now),
      this.sampleHostRunningAgents()
    ])

    // Deduplicate concurrent journal + codex/claude JSONL observations for the same entity:
    // if an exact JSONL stream (codex:/claude:) is active for an entity, prefer it over coarser journal estimates.
    const exactJsonlEntities = new Set<string>()
    for (const [key, st] of this.activeSessions.entries()) {
      if (key.startsWith('codex:') || key.startsWith('claude:')) {
        if (now - st.updatedAt <= LIVE_STALE_MS || st.state === 'running') {
          exactJsonlEntities.add(`${st.entityKind}:${st.entityId}`)
        }
      }
    }

    // Prune stale active sessions & compute global speed
    let totalTps = 0
    let outputTps = 0
    let runningCount = 0

    for (const [key, st] of this.activeSessions.entries()) {
      const age = now - st.updatedAt
      if (age > LIVE_STALE_MS && st.state !== 'running') {
        this.activeSessions.delete(key)
        continue
      }
      if (age > LIVE_WINDOW_MS) {
        // Decay smoothly toward zero when no new tokens arrived in the last window
        st.liveSpeedTps = st.liveSpeedTps * 0.35
        st.liveOutputSpeedTps = st.liveOutputSpeedTps * 0.35
        if (st.liveSpeedTps < 0.5) st.liveSpeedTps = 0
        if (st.liveOutputSpeedTps < 0.5) st.liveOutputSpeedTps = 0
        if (age > 90_000 && st.liveSpeedTps === 0) {
          this.activeSessions.delete(key)
          continue
        }
      }
      const entityKey = `${st.entityKind}:${st.entityId}`
      if (key.startsWith('journal:') && exactJsonlEntities.has(entityKey)) {
        continue
      }
      totalTps += st.liveSpeedTps
      outputTps += st.liveOutputSpeedTps
      if (st.state === 'running' || st.liveSpeedTps > 0) {
        runningCount++
      }
    }

    const liveOutTps = Math.round(outputTps * 10) / 10
    // Smooth 5-point trailing moving average on the exact same output tok/s scale
    const recentTail = this.speedHistory.slice(-4).map((p) => p.totalTps)
    recentTail.push(liveOutTps)
    const smoothAvgTps =
      Math.round((recentTail.reduce((acc, v) => acc + v, 0) / recentTail.length) * 10) / 10

    const sample: SpeedSample = {
      timestamp: now,
      totalTps: liveOutTps,
      outputTps: smoothAvgTps,
      activeStreams: runningCount
    }

    this.speedHistory.push(sample)
    if (this.speedHistory.length > SPEED_HISTORY_MAX) {
      this.speedHistory.splice(0, this.speedHistory.length - SPEED_HISTORY_MAX)
    }

    // Update per-entity sparklines (deduplicated per entity)
    const entitySpeeds = new Map<string, number>()
    for (const [key, st] of this.activeSessions.entries()) {
      const k = `${st.entityKind}:${st.entityId}`
      if (key.startsWith('journal:') && exactJsonlEntities.has(k)) continue
      entitySpeeds.set(k, (entitySpeeds.get(k) ?? 0) + st.liveSpeedTps)
    }

    const keysToTick = new Set<string>([...this.entitySparklines.keys(), ...entitySpeeds.keys()])
    for (const k of keysToTick) {
      const val = Math.round((entitySpeeds.get(k) ?? 0) * 10) / 10
      const arr = this.entitySparklines.get(k) ?? []
      arr.push(val)
      if (arr.length > SPARKLINE_MAX) arr.splice(0, arr.length - SPARKLINE_MAX)
      this.entitySparklines.set(k, arr)
      const prevPeak = this.entityPeakSpeed.get(k) ?? 0
      if (val > prevPeak) this.entityPeakSpeed.set(k, val)
    }

    return sample
  }

  getActiveStreams(): ActiveStreamItem[] {
    const now = Date.now()
    const exactJsonlEntities = new Set<string>()
    for (const [key, st] of this.activeSessions.entries()) {
      if ((key.startsWith('codex:') || key.startsWith('claude:')) && (st.state === 'running' || now - st.updatedAt < 45_000)) {
        exactJsonlEntities.add(`${st.entityKind}:${st.entityId}`)
      }
    }

    // Group by entity so each Bot / Project appears once with its combined live speed
    const byEntity = new Map<string, ActiveStreamItem>()
    for (const [key, s] of this.activeSessions.entries()) {
      if (!(s.state === 'running' || s.liveSpeedTps > 0 || now - s.updatedAt < 45_000)) continue
      const ek = `${s.entityKind}:${s.entityId}`
      if (key.startsWith('journal:') && exactJsonlEntities.has(ek)) continue
      const existing = byEntity.get(ek)
      if (!existing) {
        byEntity.set(ek, {
          id: s.sessionId,
          entityKind: s.entityKind,
          entityId: s.entityId,
          entityName: s.entityName,
          agent: s.provider,
          model: s.model,
          liveSpeedTps: Math.round(s.liveSpeedTps * 10) / 10,
          liveOutputSpeedTps: Math.round(s.liveOutputSpeedTps * 10) / 10,
          turnTokens: s.turnTokens,
          elapsedSec: Math.max(1, Math.round((now - s.startedAt) / 1000)),
          startedAt: s.startedAt,
          updatedAt: s.updatedAt,
          state: s.state,
          workspaceId: s.workspaceId
        })
      } else {
        existing.liveSpeedTps = Math.round((existing.liveSpeedTps + s.liveSpeedTps) * 10) / 10
        existing.liveOutputSpeedTps = Math.round((existing.liveOutputSpeedTps + s.liveOutputSpeedTps) * 10) / 10
        existing.turnTokens = Math.max(existing.turnTokens, s.turnTokens)
        existing.updatedAt = Math.max(existing.updatedAt, s.updatedAt)
        if (s.state === 'running') existing.state = 'running'
      }
    }

    return Array.from(byEntity.values()).sort((a, b) => b.liveSpeedTps - a.liveSpeedTps || b.updatedAt - a.updatedAt)
  }

  getSpeedSeries(): SpeedSample[] {
    return this.speedHistory.slice()
  }

  /** Aggregate snapshot for a given time range and agent filter. */
  buildUsageView(range: RangePreset, agentFilter = 'all'): {
    availableAgents: string[]
    summary: TokenSummary
    trends: TrendBucket[]
    heatmap: HeatmapDay[]
    speedSeries: SpeedSample[]
    bots: BotUsageRow[]
    projects: ProjectUsageRow[]
    models: ModelUsageRow[]
    activeStreams: ActiveStreamItem[]
  } {
    const now = Date.now()
    const cutoff = rangeWindowMs(range, now)

    const agentSet = new Set<string>()
    for (const ev of this.events) agentSet.add(ev.provider)
    for (const b of this.botsById.values()) if (b.agent) agentSet.add(b.agent)
    const availableAgents = Array.from(agentSet).sort()

    // Filter events by range + agent
    const filtered: TokenEventRecord[] = []
    const heatmapAllAgent: TokenEventRecord[] = []

    for (const ev of this.events) {
      if (agentFilter !== 'all' && ev.provider !== agentFilter) continue
      heatmapAllAgent.push(ev)
      if (cutoff === 0 || ev.timestamp >= cutoff) {
        filtered.push(ev)
      }
    }

    // Active live speed by entity (deduplicating journal when exact JSONL stream exists)
    const activeByBot = new Map<string, { live: number; liveOut: number; active: boolean; extraTokens: number }>()
    const activeByProj = new Map<string, { live: number; liveOut: number; active: boolean; extraTokens: number }>()
    let globalLiveSpeed = 0
    let globalLiveOutputSpeed = 0
    let globalActiveStreams = 0

    const exactLiveEntities = new Set<string>()
    for (const [key, st] of this.activeSessions.entries()) {
      if ((key.startsWith('codex:') || key.startsWith('claude:')) && (st.state === 'running' || st.liveSpeedTps > 0)) {
        exactLiveEntities.add(`${st.entityKind}:${st.entityId}`)
      }
    }

    for (const [key, st] of this.activeSessions.entries()) {
      if (agentFilter !== 'all' && st.provider !== agentFilter) continue
      const ek = `${st.entityKind}:${st.entityId}`
      if (key.startsWith('journal:') && exactLiveEntities.has(ek)) continue
      const isLive = st.state === 'running' || st.liveSpeedTps > 0
      if (isLive) globalActiveStreams++
      globalLiveSpeed += st.liveSpeedTps
      globalLiveOutputSpeed += st.liveOutputSpeedTps
      const map = st.entityKind === 'bot' ? activeByBot : activeByProj
      const cur = map.get(st.entityId) ?? { live: 0, liveOut: 0, active: false, extraTokens: 0 }
      cur.live += st.liveSpeedTps
      cur.liveOut += st.liveOutputSpeedTps
      if (st.state === 'running') cur.active = true
      map.set(st.entityId, cur)
    }

    // Aggregate per Bot
    interface EntityAgg {
      totalTokens: number
      inputTokens: number
      freshInputTokens: number
      outputTokens: number
      cacheReadTokens: number
      cacheWriteTokens: number
      reasoningTokens: number
      requests: number
      sessions: Set<string>
      costUsd: number
      lastActiveAt: number | null
      speedTokens: number
      speedSec: number
      peakSpeedTps: number
      agents: Set<string>
      models: Map<string, number>
      outputEstimated: boolean
    }

    const makeAgg = (): EntityAgg => ({
      totalTokens: 0,
      inputTokens: 0,
      freshInputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      requests: 0,
      sessions: new Set<string>(),
      costUsd: 0,
      lastActiveAt: null,
      speedTokens: 0,
      speedSec: 0,
      peakSpeedTps: 0,
      agents: new Set<string>(),
      models: new Map<string, number>(),
      outputEstimated: false
    })

    const botAgg = new Map<string, EntityAgg>()
    const projAgg = new Map<string, EntityAgg>()
    const modelAgg = new Map<string, EntityAgg & { provider: string; model: string }>()

    const globalSessions = new Set<string>()
    let sumTotal = 0
    let sumInput = 0
    let sumFreshInput = 0
    let sumOutput = 0
    let sumCacheRead = 0
    let sumCacheWrite = 0
    let sumReasoning = 0
    let sumRequests = 0
    let sumCost = 0
    let sumSpeedTokens = 0
    let sumSpeedSec = 0
    let globalPeakSpeed = 0
    let outputHasEstimate = false

    for (const ev of filtered) {
      sumTotal += ev.totalTokens
      sumInput += ev.inputTokens
      sumFreshInput += ev.freshInputTokens
      sumOutput += ev.outputTokens
      sumCacheRead += ev.cacheReadTokens
      sumCacheWrite += ev.cacheWriteTokens
      sumReasoning += ev.reasoningTokens
      sumRequests += ev.requests
      sumCost += ev.costUsd
      if (ev.outputEstimated) outputHasEstimate = true
      if (ev.sessionId) globalSessions.add(ev.sessionId)

      let evTps = 0
      if (isReasonableDuration(ev.durationMs, ev.outputTokens)) {
        const sec = ev.durationMs / 1000
        evTps = ev.outputTokens / sec
        sumSpeedTokens += ev.outputTokens
        sumSpeedSec += sec
        if (evTps > globalPeakSpeed) globalPeakSpeed = evTps
      }

      const targetMap = ev.entityKind === 'bot' ? botAgg : projAgg
      let agg = targetMap.get(ev.entityId)
      if (!agg) {
        agg = makeAgg()
        targetMap.set(ev.entityId, agg)
      }
      this.accumulateEntity(agg, ev, evTps)

      const mKey = `${ev.provider}::${ev.model}`
      let mAgg = modelAgg.get(mKey)
      if (!mAgg) {
        mAgg = Object.assign(makeAgg(), { provider: ev.provider, model: ev.model })
        modelAgg.set(mKey, mAgg)
      }
      this.accumulateEntity(mAgg, ev, evTps)
    }

    // Build Bot rows (include all known Orca bots even if 0 in selected range, unless agentFilter excludes them)
    const botRows: BotUsageRow[] = []
    const seenBotIds = new Set<string>()

    for (const bot of this.botsById.values()) {
      if (agentFilter !== 'all' && bot.agent !== agentFilter && !botAgg.has(bot.id)) continue
      seenBotIds.add(bot.id)
      const agg = botAgg.get(bot.id)
      const live = activeByBot.get(bot.id)
      const wsId = bot.folderWorkspaceId ? `folder:${bot.folderWorkspaceId}` : null
      const isRunning = Boolean(live?.active || (wsId && this.hostRunningWorkspaces.has(wsId)))
      const sparkKey = `bot:${bot.id}`
      const histPeak = Math.max(agg?.peakSpeedTps ?? 0, this.entityPeakSpeed.get(sparkKey) ?? 0, live?.live ?? 0)
      const topModel = agg ? this.pickTopModel(agg.models) : bot.model

      botRows.push({
        id: bot.id,
        name: bot.name,
        agent: bot.agent || 'antigravity',
        model: topModel ?? bot.model,
        hostId: bot.hostId,
        workspaceId: wsId,
        paused: bot.paused,
        active: isRunning,
        liveSpeedTps: Math.round((live?.live ?? 0) * 10) / 10,
        liveOutputSpeedTps: Math.round((live?.liveOut ?? 0) * 10) / 10,
        avgSpeedTps: agg && agg.speedSec > 0 ? Math.round((agg.speedTokens / agg.speedSec) * 10) / 10 : 0,
        peakSpeedTps: Math.round(histPeak * 10) / 10,
        totalTokens: agg?.totalTokens ?? 0,
        inputTokens: agg?.inputTokens ?? 0,
        freshInputTokens: agg?.freshInputTokens ?? 0,
        outputTokens: agg?.outputTokens ?? 0,
        cacheReadTokens: agg?.cacheReadTokens ?? 0,
        cacheWriteTokens: agg?.cacheWriteTokens ?? 0,
        reasoningTokens: agg?.reasoningTokens ?? 0,
        requests: agg?.requests ?? 0,
        sessions: agg?.sessions.size ?? 0,
        costUsd: agg?.costUsd ?? 0,
        cacheHitRate: agg
          ? computeCacheHitRate(agg.freshInputTokens, agg.cacheWriteTokens, agg.cacheReadTokens)
          : 0,
        lastActiveAt: agg?.lastActiveAt ?? null,
        sparkline: (this.entitySparklines.get(sparkKey) ?? []).slice(),
        outputEstimated: agg?.outputEstimated ?? false
      })
    }

    // Any bot IDs found only in usage logs
    for (const [id, agg] of botAgg.entries()) {
      if (seenBotIds.has(id)) continue
      const live = activeByBot.get(id)
      const sparkKey = `bot:${id}`
      botRows.push({
        id,
        name: id.replace(/^bot:/, ''),
        agent: Array.from(agg.agents)[0] ?? 'codex',
        model: this.pickTopModel(agg.models),
        hostId: 'local',
        workspaceId: null,
        paused: false,
        active: Boolean(live?.active),
        liveSpeedTps: Math.round((live?.live ?? 0) * 10) / 10,
        liveOutputSpeedTps: Math.round((live?.liveOut ?? 0) * 10) / 10,
        avgSpeedTps: agg.speedSec > 0 ? Math.round((agg.speedTokens / agg.speedSec) * 10) / 10 : 0,
        peakSpeedTps: Math.round(Math.max(agg.peakSpeedTps, live?.live ?? 0) * 10) / 10,
        totalTokens: agg.totalTokens,
        inputTokens: agg.inputTokens,
        freshInputTokens: agg.freshInputTokens,
        outputTokens: agg.outputTokens,
        cacheReadTokens: agg.cacheReadTokens,
        cacheWriteTokens: agg.cacheWriteTokens,
        reasoningTokens: agg.reasoningTokens,
        requests: agg.requests,
        sessions: agg.sessions.size,
        costUsd: agg.costUsd,
        cacheHitRate: computeCacheHitRate(agg.freshInputTokens, agg.cacheWriteTokens, agg.cacheReadTokens),
        lastActiveAt: agg.lastActiveAt,
        sparkline: (this.entitySparklines.get(sparkKey) ?? []).slice(),
        outputEstimated: agg.outputEstimated
      })
    }

    botRows.sort((a, b) => {
      if (a.liveSpeedTps !== b.liveSpeedTps && (a.liveSpeedTps > 0 || b.liveSpeedTps > 0)) {
        return b.liveSpeedTps - a.liveSpeedTps
      }
      return b.totalTokens - a.totalTokens || a.name.localeCompare(b.name)
    })

    // Build Project rows
    const projectRows: ProjectUsageRow[] = []
    const seenProjIds = new Set<string>()

    for (const proj of this.projectsById.values()) {
      seenProjIds.add(proj.id)
      const agg = projAgg.get(proj.id)
      if (agentFilter !== 'all' && !agg) continue
      const live = activeByProj.get(proj.id)
      const isRunning = Boolean(
        live?.active || (proj.workspaceId && this.hostRunningWorkspaces.has(proj.workspaceId))
      )
      const sparkKey = `project:${proj.id}`
      const histPeak = Math.max(agg?.peakSpeedTps ?? 0, this.entityPeakSpeed.get(sparkKey) ?? 0, live?.live ?? 0)

      projectRows.push({
        id: proj.id,
        name: proj.name,
        kind: proj.kind,
        path: proj.path,
        hostId: proj.hostId,
        workspaceId: proj.workspaceId,
        agents: agg ? Array.from(agg.agents).sort() : [],
        active: isRunning,
        liveSpeedTps: Math.round((live?.live ?? 0) * 10) / 10,
        liveOutputSpeedTps: Math.round((live?.liveOut ?? 0) * 10) / 10,
        avgSpeedTps: agg && agg.speedSec > 0 ? Math.round((agg.speedTokens / agg.speedSec) * 10) / 10 : 0,
        peakSpeedTps: Math.round(histPeak * 10) / 10,
        totalTokens: agg?.totalTokens ?? 0,
        inputTokens: agg?.inputTokens ?? 0,
        freshInputTokens: agg?.freshInputTokens ?? 0,
        outputTokens: agg?.outputTokens ?? 0,
        cacheReadTokens: agg?.cacheReadTokens ?? 0,
        cacheWriteTokens: agg?.cacheWriteTokens ?? 0,
        reasoningTokens: agg?.reasoningTokens ?? 0,
        requests: agg?.requests ?? 0,
        sessions: agg?.sessions.size ?? 0,
        costUsd: agg?.costUsd ?? 0,
        cacheHitRate: agg
          ? computeCacheHitRate(agg.freshInputTokens, agg.cacheWriteTokens, agg.cacheReadTokens)
          : 0,
        lastActiveAt: agg?.lastActiveAt ?? null,
        sparkline: (this.entitySparklines.get(sparkKey) ?? []).slice(),
        outputEstimated: agg?.outputEstimated ?? false
      })
    }

    for (const [id, agg] of projAgg.entries()) {
      if (seenProjIds.has(id)) continue
      const live = activeByProj.get(id)
      const sparkKey = `project:${id}`
      const sampleName = id.startsWith('path:')
        ? path.basename(id.slice(5)) || id.slice(5)
        : id.startsWith('label:')
          ? id.slice(6)
          : id
      projectRows.push({
        id,
        name: sampleName,
        kind: 'folder',
        path: id.startsWith('path:') ? id.slice(5) : '',
        hostId: 'local',
        workspaceId: null,
        agents: Array.from(agg.agents).sort(),
        active: Boolean(live?.active),
        liveSpeedTps: Math.round((live?.live ?? 0) * 10) / 10,
        liveOutputSpeedTps: Math.round((live?.liveOut ?? 0) * 10) / 10,
        avgSpeedTps: agg.speedSec > 0 ? Math.round((agg.speedTokens / agg.speedSec) * 10) / 10 : 0,
        peakSpeedTps: Math.round(Math.max(agg.peakSpeedTps, live?.live ?? 0) * 10) / 10,
        totalTokens: agg.totalTokens,
        inputTokens: agg.inputTokens,
        freshInputTokens: agg.freshInputTokens,
        outputTokens: agg.outputTokens,
        cacheReadTokens: agg.cacheReadTokens,
        cacheWriteTokens: agg.cacheWriteTokens,
        reasoningTokens: agg.reasoningTokens,
        requests: agg.requests,
        sessions: agg.sessions.size,
        costUsd: agg.costUsd,
        cacheHitRate: computeCacheHitRate(agg.freshInputTokens, agg.cacheWriteTokens, agg.cacheReadTokens),
        lastActiveAt: agg.lastActiveAt,
        sparkline: (this.entitySparklines.get(sparkKey) ?? []).slice(),
        outputEstimated: agg.outputEstimated
      })
    }

    projectRows.sort((a, b) => {
      if (a.liveSpeedTps !== b.liveSpeedTps && (a.liveSpeedTps > 0 || b.liveSpeedTps > 0)) {
        return b.liveSpeedTps - a.liveSpeedTps
      }
      return b.totalTokens - a.totalTokens || a.name.localeCompare(b.name)
    })

    // Build Model rows
    const liveByModel = new Map<string, number>()
    for (const st of this.activeSessions.values()) {
      if (st.model) {
        const k = `${st.provider}::${st.model}`
        liveByModel.set(k, (liveByModel.get(k) ?? 0) + st.liveSpeedTps)
      }
    }

    const modelRows: ModelUsageRow[] = Array.from(modelAgg.entries())
      .map(([k, agg]) => ({
        model: agg.model,
        provider: agg.provider,
        totalTokens: agg.totalTokens,
        inputTokens: agg.inputTokens,
        freshInputTokens: agg.freshInputTokens,
        outputTokens: agg.outputTokens,
        cacheReadTokens: agg.cacheReadTokens,
        cacheWriteTokens: agg.cacheWriteTokens,
        reasoningTokens: agg.reasoningTokens,
        requests: agg.requests,
        costUsd: agg.costUsd,
        cacheHitRate: computeCacheHitRate(agg.freshInputTokens, agg.cacheWriteTokens, agg.cacheReadTokens),
        liveSpeedTps: Math.round((liveByModel.get(k) ?? 0) * 10) / 10,
        avgSpeedTps: agg.speedSec > 0 ? Math.round((agg.speedTokens / agg.speedSec) * 10) / 10 : 0
      }))
      .sort((a, b) => b.totalTokens - a.totalTokens)

    const summary: TokenSummary = {
      totalTokens: sumTotal,
      inputTokens: sumInput,
      freshInputTokens: sumFreshInput,
      outputTokens: sumOutput,
      cacheReadTokens: sumCacheRead,
      cacheWriteTokens: sumCacheWrite,
      reasoningTokens: sumReasoning,
      requests: sumRequests,
      sessions: globalSessions.size,
      costUsd: sumCost,
      cacheHitRate: computeCacheHitRate(sumFreshInput, sumCacheWrite, sumCacheRead),
      liveSpeedTps: Math.round(globalLiveSpeed * 10) / 10,
      liveOutputSpeedTps: Math.round(globalLiveOutputSpeed * 10) / 10,
      avgSpeedTps: sumSpeedSec > 0 ? Math.round((sumSpeedTokens / sumSpeedSec) * 10) / 10 : 0,
      peakSpeedTps: Math.round(Math.max(globalPeakSpeed, globalLiveSpeed) * 10) / 10,
      activeStreams: globalActiveStreams,
      outputHasEstimate
    }

    return {
      availableAgents,
      summary,
      trends: this.buildTrendBuckets(filtered, range, now),
      heatmap: this.buildHeatmapDays(heatmapAllAgent, now),
      speedSeries: this.getSpeedSeries(),
      bots: botRows,
      projects: projectRows,
      models: modelRows,
      activeStreams: this.getActiveStreams().filter(
        (s) => agentFilter === 'all' || s.agent === agentFilter
      )
    }
  }

  private accumulateEntity(
    agg: {
      totalTokens: number
      inputTokens: number
      freshInputTokens: number
      outputTokens: number
      cacheReadTokens: number
      cacheWriteTokens: number
      reasoningTokens: number
      requests: number
      sessions: Set<string>
      costUsd: number
      lastActiveAt: number | null
      speedTokens: number
      speedSec: number
      peakSpeedTps: number
      agents: Set<string>
      models: Map<string, number>
      outputEstimated: boolean
    },
    ev: TokenEventRecord,
    evTps: number
  ): void {
    agg.totalTokens += ev.totalTokens
    agg.inputTokens += ev.inputTokens
    agg.freshInputTokens += ev.freshInputTokens
    agg.outputTokens += ev.outputTokens
    agg.cacheReadTokens += ev.cacheReadTokens
    agg.cacheWriteTokens += ev.cacheWriteTokens
    agg.reasoningTokens += ev.reasoningTokens
    agg.requests += ev.requests
    if (ev.sessionId) agg.sessions.add(ev.sessionId)
    agg.costUsd += ev.costUsd
    if (ev.outputEstimated) agg.outputEstimated = true
    agg.agents.add(ev.provider)
    agg.models.set(ev.model, (agg.models.get(ev.model) ?? 0) + ev.totalTokens)
    if (agg.lastActiveAt === null || ev.timestamp > agg.lastActiveAt) {
      agg.lastActiveAt = ev.timestamp
    }
    if (evTps > 0 && ev.durationMs) {
      agg.speedTokens += ev.outputTokens
      agg.speedSec += ev.durationMs / 1000
      if (evTps > agg.peakSpeedTps) agg.peakSpeedTps = evTps
    }
  }

  private pickTopModel(models: Map<string, number>): string | null {
    let best: string | null = null
    let bestVal = -1
    for (const [m, v] of models.entries()) {
      if (v > bestVal) {
        bestVal = v
        best = m
      }
    }
    return best
  }

  private buildTrendBuckets(events: TokenEventRecord[], range: RangePreset, now: number): TrendBucket[] {
    const hourly = range === 'today' || range === '24h'
    const buckets = new Map<
      number,
      {
        timestamp: number
        label: string
        tokens: number
        inputTokens: number
        freshInputTokens: number
        outputTokens: number
        cacheReadTokens: number
        cacheWriteTokens: number
        requests: number
        costUsd: number
        speedTokens: number
        speedSec: number
      }
    >()

    // Pre-seed contiguous time buckets so chart always has a smooth x-axis
    if (hourly) {
      const start =
        range === 'today'
          ? startOfLocalDay(now)
          : Math.floor((now - 23 * HOUR_MS) / HOUR_MS) * HOUR_MS
      const end = Math.floor(now / HOUR_MS) * HOUR_MS
      for (let t = start; t <= end; t += HOUR_MS) {
        const d = new Date(t)
        const label = `${String(d.getHours()).padStart(2, '0')}:00`
        buckets.set(t, {
          timestamp: t,
          label,
          tokens: 0,
          inputTokens: 0,
          freshInputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          requests: 0,
          costUsd: 0,
          speedTokens: 0,
          speedSec: 0
        })
      }
    } else {
      const daysBack = range === '7d' ? 6 : range === '14d' ? 13 : range === '30d' ? 29 : 29
      let startDay = startOfLocalDay(now) - daysBack * DAY_MS
      if (range === 'all' && events.length > 0) {
        let minTs = now
        for (const ev of events) if (ev.timestamp < minTs) minTs = ev.timestamp
        startDay = Math.min(startDay, startOfLocalDay(minTs))
        // Cap at 90 days for chart legibility
        const cap = startOfLocalDay(now) - 89 * DAY_MS
        if (startDay < cap) startDay = cap
      }
      const endDay = startOfLocalDay(now)
      for (let t = startDay; t <= endDay; t += DAY_MS) {
        const d = new Date(t)
        const label = `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
        buckets.set(t, {
          timestamp: t,
          label,
          tokens: 0,
          inputTokens: 0,
          freshInputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          requests: 0,
          costUsd: 0,
          speedTokens: 0,
          speedSec: 0
        })
      }
    }

    for (const ev of events) {
      const key = hourly ? Math.floor(ev.timestamp / HOUR_MS) * HOUR_MS : startOfLocalDay(ev.timestamp)
      let b = buckets.get(key)
      if (!b) {
        const d = new Date(key)
        const label = hourly
          ? `${String(d.getHours()).padStart(2, '0')}:00`
          : `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
        b = {
          timestamp: key,
          label,
          tokens: 0,
          inputTokens: 0,
          freshInputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          requests: 0,
          costUsd: 0,
          speedTokens: 0,
          speedSec: 0
        }
        buckets.set(key, b)
      }
      b.tokens += ev.totalTokens
      b.inputTokens += ev.inputTokens
      b.freshInputTokens += ev.freshInputTokens
      b.outputTokens += ev.outputTokens
      b.cacheReadTokens += ev.cacheReadTokens
      b.cacheWriteTokens += ev.cacheWriteTokens
      b.requests += ev.requests
      b.costUsd += ev.costUsd
      if (isReasonableDuration(ev.durationMs, ev.outputTokens)) {
        b.speedTokens += ev.outputTokens
        b.speedSec += ev.durationMs / 1000
      }
    }

    return Array.from(buckets.values())
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((b) => ({
        timestamp: b.timestamp,
        label: b.label,
        tokens: b.tokens,
        inputTokens: b.inputTokens,
        outputTokens: b.outputTokens,
        cacheReadTokens: b.cacheReadTokens,
        cacheWriteTokens: b.cacheWriteTokens,
        requests: b.requests,
        costUsd: b.costUsd,
        hitRate: computeCacheHitRate(b.freshInputTokens, b.cacheWriteTokens, b.cacheReadTokens),
        avgSpeedTps: b.speedSec > 0 ? Math.round((b.speedTokens / b.speedSec) * 10) / 10 : 0
      }))
  }

  private buildHeatmapDays(events: TokenEventRecord[], now: number): HeatmapDay[] {
    const byDay = new Map<
      string,
      { tokens: number; requests: number; costUsd: number; fresh: number; cWrite: number; cRead: number }
    >()
    const cutoff = startOfLocalDay(now) - 180 * DAY_MS
    for (const ev of events) {
      if (ev.timestamp < cutoff) continue
      const dk = localDateKey(ev.timestamp)
      const cur = byDay.get(dk) ?? { tokens: 0, requests: 0, costUsd: 0, fresh: 0, cWrite: 0, cRead: 0 }
      cur.tokens += ev.totalTokens
      cur.requests += ev.requests
      cur.costUsd += ev.costUsd
      cur.fresh += ev.freshInputTokens
      cur.cWrite += ev.cacheWriteTokens
      cur.cRead += ev.cacheReadTokens
      byDay.set(dk, cur)
    }

    return Array.from(byDay.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, d]) => ({
        date,
        tokens: d.tokens,
        requests: d.requests,
        costUsd: d.costUsd,
        hitRate: computeCacheHitRate(d.fresh, d.cWrite, d.cRead)
      }))
  }

  // ---------------------------------------------------------------------------
  // 1. Registry Loading (Bots & Projects)
  // ---------------------------------------------------------------------------

  private async loadRegistries(): Promise<void> {
    const profileDb = await getActiveProfileStateDbPath(this.orcaDataDir)
    const botsById = new Map<string, BotMeta>()
    const botByFolderWsId = new Map<string, BotMeta>()
    const botByFolderPath = new Map<string, BotMeta>()
    const botByNameLower = new Map<string, BotMeta>()
    const projectsById = new Map<string, ProjectMeta>()
    const projectByRepoId = new Map<string, ProjectMeta>()

    if (profileDb) {
      const rows = await querySqliteReadonly<{ domain: string; payload: string }>(
        profileDb,
        `SELECT domain, payload FROM profile_state_documents WHERE domain IN ('bots', 'projects', 'repos', 'folderWorkspaces', 'projectHostSetups')`
      )
      const docs = new Map<string, unknown>()
      for (const r of rows) {
        try {
          docs.set(r.domain, JSON.parse(r.payload))
        } catch {
          // ignore bad JSON
        }
      }

      const folderWorkspaces = Array.isArray(docs.get('folderWorkspaces'))
        ? (docs.get('folderWorkspaces') as Array<{ id?: string; name?: string; folderPath?: string }>)
        : []
      const folderPathById = new Map<string, string>()
      for (const fw of folderWorkspaces) {
        if (fw.id && fw.folderPath) {
          folderPathById.set(fw.id, normalizePath(fw.folderPath))
        }
      }

      const rawBots = Array.isArray(docs.get('bots'))
        ? (docs.get('bots') as Array<{
            id?: string
            name?: string
            agent?: string
            hostId?: string
            folder?: string
            folderWorkspaceId?: string
            paused?: boolean
            launch?: { model?: string | null }
          }>)
        : []

      for (const b of rawBots) {
        if (!b.id || !b.name) continue
        const fPath =
          (b.folderWorkspaceId ? folderPathById.get(b.folderWorkspaceId) : null) ??
          (b.folder ? normalizePath(path.join(this.homeDir, '.orca', 'bots', b.folder)) : null)
        const meta: BotMeta = {
          id: b.id,
          name: b.name,
          agent: b.agent || 'antigravity',
          model: b.launch?.model ?? null,
          hostId: b.hostId || 'local',
          folderWorkspaceId: b.folderWorkspaceId ?? null,
          folderPath: fPath,
          paused: Boolean(b.paused)
        }
        botsById.set(meta.id, meta)
        botByNameLower.set(meta.name.toLowerCase(), meta)
        if (meta.folderWorkspaceId) {
          botByFolderWsId.set(meta.folderWorkspaceId, meta)
          botByFolderWsId.set(`folder:${meta.folderWorkspaceId}`, meta)
        }
        if (meta.folderPath) {
          botByFolderPath.set(meta.folderPath, meta)
        }
      }

      const rawRepos = Array.isArray(docs.get('repos'))
        ? (docs.get('repos') as Array<{ id?: string; path?: string; displayName?: string; kind?: string }>)
        : []
      const repoById = new Map<string, { path: string; displayName: string; kind: 'git' | 'folder' }>()
      for (const r of rawRepos) {
        if (r.id) {
          repoById.set(r.id, {
            path: normalizePath(r.path),
            displayName: r.displayName || path.basename(r.path || '') || r.id,
            kind: r.kind === 'folder' ? 'folder' : 'git'
          })
        }
      }

      const rawSetups = Array.isArray(docs.get('projectHostSetups'))
        ? (docs.get('projectHostSetups') as Array<{
            projectId?: string
            hostId?: string
            repoId?: string
            path?: string
          }>)
        : []
      const setupByProject = new Map<string, { hostId: string; path: string; repoId: string | null }>()
      for (const s of rawSetups) {
        if (s.projectId) {
          setupByProject.set(s.projectId, {
            hostId: s.hostId || 'local',
            path: normalizePath(s.path),
            repoId: s.repoId ?? null
          })
        }
      }

      const rawProjects = Array.isArray(docs.get('projects'))
        ? (docs.get('projects') as Array<{
            id?: string
            displayName?: string
            kind?: string
            sourceRepoIds?: string[]
          }>)
        : []

      for (const p of rawProjects) {
        if (!p.id || !p.displayName) continue
        const rids = Array.isArray(p.sourceRepoIds) ? p.sourceRepoIds : []
        const setup = setupByProject.get(p.id)
        const firstRepo = rids.length > 0 ? repoById.get(rids[0]) : undefined
        const pPath = setup?.path || firstRepo?.path || ''
        const primaryRepoId = setup?.repoId || rids[0] || null
        const wsId = primaryRepoId && pPath ? `${primaryRepoId}::${pPath}` : null
        const meta: ProjectMeta = {
          id: p.id,
          name: p.displayName,
          kind: p.kind === 'folder' ? 'folder' : 'git',
          path: pPath,
          hostId: setup?.hostId || 'local',
          sourceRepoIds: rids,
          workspaceId: wsId
        }
        projectsById.set(meta.id, meta)
        for (const rid of rids) {
          projectByRepoId.set(rid, meta)
        }
      }
    }

    // Merge official Host API project.list / workspace.list (handles remote hosts or clean installs)
    if (this.orca?.host) {
      try {
        const res = await this.orca.host.call('project.list')
        for (const p of res.projects ?? []) {
          if (!projectsById.has(p.id)) {
            const normPath = normalizePath(p.path)
            const meta: ProjectMeta = {
              id: p.id,
              name: p.name,
              kind: p.kind,
              path: normPath,
              hostId: p.hostId || 'local',
              sourceRepoIds: [],
              workspaceId: null
            }
            projectsById.set(meta.id, meta)
          }
        }
      } catch {
        // Host API optional in unit tests
      }
      try {
        const wsRes = await this.orca.host.call('workspace.list', { includeStatus: true })
        for (const ws of wsRes.workspaces ?? []) {
          if (ws.projectId && projectsById.has(ws.projectId)) {
            const pm = projectsById.get(ws.projectId)!
            if (!pm.workspaceId) pm.workspaceId = ws.id
          }
          if (ws.status?.state === 'working') {
            this.hostRunningWorkspaces.add(ws.id)
          }
        }
      } catch {
        // ignore
      }
    }

    this.botsById = botsById
    this.botByFolderWsId = botByFolderWsId
    this.botByFolderPath = botByFolderPath
    this.botByNameLower = botByNameLower
    this.projectsById = projectsById
    this.projectByRepoId = projectByRepoId
    // Sort by longest path first (excluding home directory `~` unless exact match)
    this.projectsByPathDesc = Array.from(projectsById.values())
      .filter((p) => p.path.length > 0)
      .sort((a, b) => b.path.length - a.path.length)
  }

  /** Resolves a workspaceId, cwd, or project label to a canonical Orca Bot or Project. */
  private resolveEntity(hints: {
    workspaceId?: string | null
    repoId?: string | null
    cwd?: string | null
    projectLabel?: string | null
  }): { kind: 'bot' | 'project'; id: string; name: string; workspaceId: string | null; botModel?: string | null } {
    const ws = (hints.workspaceId ?? '').trim()
    const repoId = (hints.repoId ?? '').trim()
    const cwd = normalizePath(hints.cwd)
    const label = (hints.projectLabel ?? '').trim()

    // 1. Direct Bot folder workspaceId match (`folder:<uuid>`)
    if (ws) {
      const bot = this.botByFolderWsId.get(ws) ?? this.botByFolderWsId.get(ws.replace(/^folder:/, ''))
      if (bot) {
        return {
          kind: 'bot',
          id: bot.id,
          name: bot.name,
          workspaceId: `folder:${bot.folderWorkspaceId ?? ws.replace(/^folder:/, '')}`,
          botModel: bot.model
        }
      }
    }
    if (repoId) {
      const bot = this.botByFolderWsId.get(repoId) ?? this.botByFolderWsId.get(repoId.replace(/^folder:/, ''))
      if (bot) {
        return {
          kind: 'bot',
          id: bot.id,
          name: bot.name,
          workspaceId: bot.folderWorkspaceId ? `folder:${bot.folderWorkspaceId}` : null,
          botModel: bot.model
        }
      }
    }

    // 2. Direct Bot folder path match (`~/.orca/bots/<folder>`)
    if (cwd) {
      for (const [bPath, bot] of this.botByFolderPath.entries()) {
        if (cwd === bPath || cwd.startsWith(bPath + path.sep)) {
          return {
            kind: 'bot',
            id: bot.id,
            name: bot.name,
            workspaceId: bot.folderWorkspaceId ? `folder:${bot.folderWorkspaceId}` : null,
            botModel: bot.model
          }
        }
      }
    }

    // 3. Project by repoId prefix in workspaceId (`<repoId>::<path>`)
    if (ws.includes('::')) {
      const [wsRepoId, wsPathRaw] = ws.split('::', 2)
      const proj = this.projectByRepoId.get(wsRepoId)
      if (proj) {
        return { kind: 'project', id: proj.id, name: proj.name, workspaceId: ws }
      }
      // Fallback: match embedded path against known projects
      const wsPath = normalizePath(wsPathRaw)
      const byPath = this.matchProjectByPath(wsPath)
      if (byPath) {
        return { kind: 'project', id: byPath.id, name: byPath.name, workspaceId: ws }
      }
    }

    if (repoId) {
      const proj = this.projectByRepoId.get(repoId)
      if (proj) {
        return { kind: 'project', id: proj.id, name: proj.name, workspaceId: proj.workspaceId }
      }
    }

    // 4. Match by cwd path prefix
    if (cwd) {
      const byPath = this.matchProjectByPath(cwd)
      if (byPath) {
        return { kind: 'project', id: byPath.id, name: byPath.name, workspaceId: byPath.workspaceId }
      }
    }

    // 5. Match by label against bot names or project names
    if (label) {
      const botByName = this.botByNameLower.get(label.toLowerCase())
      if (botByName) {
        return {
          kind: 'bot',
          id: botByName.id,
          name: botByName.name,
          workspaceId: botByName.folderWorkspaceId ? `folder:${botByName.folderWorkspaceId}` : null,
          botModel: botByName.model
        }
      }
      for (const proj of this.projectsById.values()) {
        if (proj.name.toLowerCase() === label.toLowerCase()) {
          return { kind: 'project', id: proj.id, name: proj.name, workspaceId: proj.workspaceId }
        }
      }
      return { kind: 'project', id: `label:${label}`, name: label, workspaceId: ws || null }
    }

    if (cwd) {
      const base = path.basename(cwd) || cwd
      // Group ad-hoc Codex scratch folders by basename so identical scratch names don't split across date dirs
      if (cwd.includes(`${path.sep}Documents${path.sep}Codex${path.sep}`)) {
        return { kind: 'project', id: `label:${base}`, name: base, workspaceId: ws || null }
      }
      return { kind: 'project', id: `path:${cwd}`, name: base, workspaceId: ws || null }
    }

    return { kind: 'project', id: 'unassigned', name: 'Other', workspaceId: ws || null }
  }

  private matchProjectByPath(targetPath: string): ProjectMeta | null {
    if (!targetPath) return null
    const homeNorm = normalizePath(this.homeDir)
    for (const proj of this.projectsByPathDesc) {
      if (proj.path === homeNorm) {
        if (targetPath === homeNorm) return proj
        continue
      }
      if (targetPath === proj.path || targetPath.startsWith(proj.path + path.sep)) {
        return proj
      }
    }
    // Also match Orca worktree checkout folders like `~/orca/workspaces/<ProjectName>/<branch>`
    for (const proj of this.projectsByPathDesc) {
      if (proj.name && proj.name !== '~' && targetPath.includes(`/workspaces/${proj.name}/`)) {
        return proj
      }
    }
    if (targetPath === homeNorm) {
      return this.projectsByPathDesc.find((p) => p.path === homeNorm) ?? null
    }
    return null
  }

  // ---------------------------------------------------------------------------
  // 2. Orca agent-session-domain.db (Antigravity + Native Chat Turns)
  // ---------------------------------------------------------------------------

  private async loadOrcaJournalTurns(): Promise<TokenEventRecord[]> {
    const dbPath = path.join(this.orcaDataDir, 'agent-session-domain.db')
    const rows = await querySqliteReadonly<{
      session_id: string
      payload_json: string
      record_json: string | null
    }>(
      dbPath,
      `SELECT i.session_id, i.payload_json, r.record_json
       FROM journal_items i
       LEFT JOIN agent_session_records r ON r.session_id = i.session_id
       WHERE i.kind = 'turn'`
    )
    if (rows.length === 0) return []

    // Also pull aggregate assistant/reasoning block bytes per session to estimate output tokens
    // when providers (like Antigravity ACP) report context inputTokens but omit outputTokens.
    const msgLenRows = await querySqliteReadonly<{ session_id: string; out_chars: number; turn_cnt: number }>(
      dbPath,
      `SELECT session_id,
              SUM(CASE WHEN kind = 'message' AND json_extract(payload_json, '$.body.role') IN ('assistant', 'reasoning')
                       THEN COALESCE(length(json_extract(payload_json, '$.body.blocks')), 0)
                       ELSE 0 END) AS out_chars,
              SUM(CASE WHEN kind = 'turn' THEN 1 ELSE 0 END) AS turn_cnt
       FROM journal_items
       WHERE kind IN ('message', 'turn')
       GROUP BY session_id`
    )
    const estOutPerTurnBySession = new Map<string, number>()
    for (const r of msgLenRows) {
      const turns = Math.max(1, Number(r.turn_cnt) || 1)
      const chars = Math.max(0, Number(r.out_chars) || 0)
      // Block array JSON overhead ~15%, average ~3.5 chars/token across mixed CJK/code/English
      const netChars = chars * 0.85
      estOutPerTurnBySession.set(r.session_id, Math.round(netChars / 3.5 / turns))
    }

    const events: TokenEventRecord[] = []
    for (const row of rows) {
      let rec: {
        provider?: string
        location?: { workspaceId?: string }
        updatedAt?: number
        createdAt?: number
      } = {}
      if (row.record_json) {
        try {
          rec = JSON.parse(row.record_json)
        } catch {
          // ignore
        }
      }

      let payload: {
        itemId?: string
        body?: {
          turnId?: string
          state?: string
          startedAt?: number
          completedAt?: number
          durationMs?: number
          contextUsage?: {
            used?: {
              kind?: string
              model?: string
              usedTokens?: number
              capturedAt?: number
              usage?: {
                inputTokens?: number
                outputTokens?: number
                cacheReadInputTokens?: number
                cacheCreationInputTokens?: number
              }
            }
          }
        }
      }
      try {
        payload = JSON.parse(row.payload_json)
      } catch {
        continue
      }

      const body = payload.body
      if (!body) continue
      const used = body.contextUsage?.used
      if (!used) continue

      const provider = rec.provider || 'antigravity'
      const wsId = rec.location?.workspaceId ?? null
      const entity = this.resolveEntity({ workspaceId: wsId })

      let freshInput = 0
      let outputTokens = 0
      let cacheRead = 0
      let cacheWrite = 0
      let outputEstimated = false

      if (used.kind === 'estimate' && used.usage) {
        freshInput = Math.max(0, Number(used.usage.inputTokens) || 0)
        outputTokens = Math.max(0, Number(used.usage.outputTokens) || 0)
        cacheRead = Math.max(0, Number(used.usage.cacheReadInputTokens) || 0)
        cacheWrite = Math.max(0, Number(used.usage.cacheCreationInputTokens) || 0)
        if (outputTokens === 0 && freshInput > 0) {
          const est = estOutPerTurnBySession.get(row.session_id) ?? 0
          if (est > 0) {
            outputTokens = est
            outputEstimated = true
          }
        }
      } else if (used.kind === 'report') {
        freshInput = Math.max(0, Number(used.usedTokens) || 0)
        const est = estOutPerTurnBySession.get(row.session_id) ?? 0
        if (est > 0) {
          outputTokens = est
          outputEstimated = true
        }
      } else {
        continue
      }

      const inputTokens = freshInput + cacheRead + cacheWrite
      const totalTokens = inputTokens + outputTokens
      if (totalTokens <= 0) continue

      const ts =
        Number(body.completedAt) ||
        Number(used.capturedAt) ||
        Number(body.startedAt) ||
        Number(rec.updatedAt) ||
        Date.now()

      let durationMs: number | null = null
      if (typeof body.durationMs === 'number' && body.durationMs > 0) {
        durationMs = body.durationMs
      } else if (body.startedAt && (body.completedAt || used.capturedAt)) {
        const end = body.completedAt || used.capturedAt || 0
        if (end > body.startedAt) durationMs = end - body.startedAt
      }

      const rawModel =
        used.model && used.model !== 'unknown'
          ? used.model
          : entity.botModel || (provider === 'antigravity' ? 'gemini-4-neon' : provider)

      const costUsd = estimateCostUsd({
        model: rawModel,
        provider,
        freshInputTokens: freshInput,
        outputTokens,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite
      })

      events.push({
        id: payload.itemId || `${row.session_id}:${body.turnId || ts}`,
        source: 'orca-journal',
        timestamp: ts,
        durationMs,
        provider,
        model: rawModel,
        entityKind: entity.kind,
        entityId: entity.id,
        entityName: entity.name,
        workspaceId: entity.workspaceId ?? wsId,
        sessionId: row.session_id,
        inputTokens,
        freshInputTokens: freshInput,
        outputTokens,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        reasoningTokens: 0,
        totalTokens,
        requests: 1,
        costUsd,
        outputEstimated,
        running: body.state === 'running'
      })
    }

    return events
  }

  // ---------------------------------------------------------------------------
  // 3. Orca orca-codex-usage.json + ~/.codex/sessions/**/*.jsonl
  // ---------------------------------------------------------------------------

  private async loadOrcaCodexUsageJson(): Promise<{ events: TokenEventRecord[]; lastScanCompletedAt: number }> {
    const filePath = path.join(this.orcaDataDir, 'orca-codex-usage.json')
    try {
      const raw = await fs.readFile(filePath, 'utf8')
      const data = JSON.parse(raw) as {
        scanState?: { lastScanCompletedAt?: number }
        sessions?: Array<{
          sessionId: string
          firstTimestamp?: string
          lastTimestamp?: string
          primaryModel?: string
          primaryProjectLabel?: string
          primaryWorktreeId?: string
          primaryRepoId?: string
          eventCount?: number
          totalInputTokens?: number
          totalCachedInputTokens?: number
          totalOutputTokens?: number
          totalReasoningOutputTokens?: number
          totalTokens?: number
        }>
      }

      const events: TokenEventRecord[] = []
      for (const s of data.sessions ?? []) {
        const totalInput = Math.max(0, Number(s.totalInputTokens) || 0)
        const cachedInput = Math.max(0, Number(s.totalCachedInputTokens) || 0)
        const freshInput = Math.max(0, totalInput - cachedInput)
        const outputTokens = Math.max(0, Number(s.totalOutputTokens) || 0)
        const reasoningTokens = Math.max(0, Number(s.totalReasoningOutputTokens) || 0)
        const totalTokens = Math.max(totalInput + outputTokens, Number(s.totalTokens) || 0)
        if (totalTokens <= 0) continue

        const firstTs = s.firstTimestamp ? Date.parse(s.firstTimestamp) : NaN
        const lastTs = s.lastTimestamp ? Date.parse(s.lastTimestamp) : NaN
        const ts = Number.isFinite(lastTs) ? lastTs : Number.isFinite(firstTs) ? firstTs : Date.now()
        const durationMs =
          Number.isFinite(firstTs) && Number.isFinite(lastTs) && lastTs > firstTs ? lastTs - firstTs : null

        const entity = this.resolveEntity({
          workspaceId: s.primaryWorktreeId,
          repoId: s.primaryRepoId,
          projectLabel: s.primaryProjectLabel
        })
        const model = s.primaryModel || 'codex'
        const costUsd = estimateCostUsd({
          model,
          provider: 'codex',
          freshInputTokens: freshInput,
          outputTokens,
          cacheReadTokens: cachedInput,
          cacheWriteTokens: 0
        })

        events.push({
          id: `codex-json:${s.sessionId}`,
          source: 'orca-codex-json',
          timestamp: ts,
          durationMs,
          provider: 'codex',
          model,
          entityKind: entity.kind,
          entityId: entity.id,
          entityName: entity.name,
          workspaceId: entity.workspaceId ?? s.primaryWorktreeId ?? null,
          sessionId: s.sessionId,
          inputTokens: totalInput,
          freshInputTokens: freshInput,
          outputTokens,
          cacheReadTokens: cachedInput,
          cacheWriteTokens: 0,
          reasoningTokens,
          totalTokens,
          requests: Math.max(1, Number(s.eventCount) || 1),
          costUsd,
          outputEstimated: false
        })
      }

      return { events, lastScanCompletedAt: data.scanState?.lastScanCompletedAt ?? 0 }
    } catch {
      return { events: [], lastScanCompletedAt: 0 }
    }
  }

  private async scanCodexJsonlFiles(): Promise<{ events: TokenEventRecord[] }> {
    const rootDir = path.join(this.homeDir, '.codex', 'sessions')
    const files = await this.collectJsonlFiles(rootDir, 4, 200)
    const allEvents: TokenEventRecord[] = []

    for (const file of files) {
      try {
        const st = await fs.stat(file)
        const cached = this.codexFileCache.get(file)
        if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
          for (const ev of cached.events) allEvents.push(ev)
          continue
        }

        const parsed = await this.parseCodexJsonlFile(file)
        this.codexFileCache.set(file, {
          mtimeMs: st.mtimeMs,
          size: st.size,
          events: parsed.events,
          latestTotals: parsed.latestTotals
        })
        for (const ev of parsed.events) allEvents.push(ev)
      } catch {
        // skip unreadable file
      }
    }

    return { events: allEvents }
  }

  private async parseCodexJsonlFile(filePath: string): Promise<{
    events: TokenEventRecord[]
    latestTotals?: CachedFileEntry['latestTotals']
  }> {
    const content = await fs.readFile(filePath, 'utf8')
    const lines = content.split('\n')

    let sessionId = path.basename(filePath, '.jsonl')
    let cwd: string | null = null
    let model = 'codex'
    let prevTotal = { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0, total: 0 }
    let prevTs: number | null = null

    // Bucket per-event deltas into individual events (or 5-minute windows if huge) so trends are accurate
    const events: TokenEventRecord[] = []
    let latestTotals: CachedFileEntry['latestTotals'] | undefined

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim()
      if (!line) continue
      if (
        !line.includes('"token_count"') &&
        !line.includes('"session_meta"') &&
        !line.includes('"turn_context"')
      ) {
        continue
      }

      let obj: {
        timestamp?: string
        type?: string
        payload?: {
          id?: string
          cwd?: string
          model?: string
          type?: string
          info?: {
            total_token_usage?: {
              input_tokens?: number
              cached_input_tokens?: number
              cache_write_input_tokens?: number
              output_tokens?: number
              reasoning_output_tokens?: number
              total_tokens?: number
            }
            last_token_usage?: {
              input_tokens?: number
              cached_input_tokens?: number
              cache_write_input_tokens?: number
              output_tokens?: number
              reasoning_output_tokens?: number
              total_tokens?: number
            }
          }
        }
      }
      try {
        obj = JSON.parse(line)
      } catch {
        continue
      }

      if (obj.type === 'session_meta' && obj.payload) {
        if (obj.payload.id) sessionId = obj.payload.id
        if (obj.payload.cwd) cwd = obj.payload.cwd
        if (obj.payload.model) model = obj.payload.model
        continue
      }
      if (obj.type === 'turn_context' && obj.payload) {
        if (obj.payload.cwd) cwd = obj.payload.cwd
        if (obj.payload.model) model = obj.payload.model
        continue
      }
      if (obj.type !== 'event_msg' || obj.payload?.type !== 'token_count') continue

      const tot = obj.payload.info?.total_token_usage
      const last = obj.payload.info?.last_token_usage
      if (!tot && !last) continue

      const ts = obj.timestamp ? Date.parse(obj.timestamp) : Date.now()
      const validTs = Number.isFinite(ts) ? ts : Date.now()

      let dInput = 0
      let dCached = 0
      let dCacheWrite = 0
      let dOutput = 0
      let dReasoning = 0

      if (tot) {
        const curIn = Number(tot.input_tokens) || 0
        const curCached = Number(tot.cached_input_tokens) || 0
        const curCW = Number(tot.cache_write_input_tokens) || 0
        const curOut = Number(tot.output_tokens) || 0
        const curReas = Number(tot.reasoning_output_tokens) || 0
        const curTotal = Number(tot.total_tokens) || curIn + curOut

        if (curTotal === prevTotal.total && curIn === prevTotal.input && curOut === prevTotal.output) {
          // Duplicate repeated token_count notification with no delta
          continue
        }

        if (curIn >= prevTotal.input && curOut >= prevTotal.output) {
          dInput = curIn - prevTotal.input
          dCached = Math.max(0, curCached - prevTotal.cached)
          dCacheWrite = Math.max(0, curCW - prevTotal.cacheWrite)
          dOutput = curOut - prevTotal.output
          dReasoning = Math.max(0, curReas - prevTotal.reasoning)
        } else if (last) {
          dInput = Number(last.input_tokens) || 0
          dCached = Number(last.cached_input_tokens) || 0
          dCacheWrite = Number(last.cache_write_input_tokens) || 0
          dOutput = Number(last.output_tokens) || 0
          dReasoning = Number(last.reasoning_output_tokens) || 0
        }

        prevTotal = {
          input: curIn,
          cached: curCached,
          cacheWrite: curCW,
          output: curOut,
          reasoning: curReas,
          total: curTotal
        }
        latestTotals = {
          sessionId,
          timestamp: validTs,
          totalTokens: curTotal,
          outputTokens: curOut,
          cwd,
          model,
          provider: 'codex'
        }
      } else if (last) {
        dInput = Number(last.input_tokens) || 0
        dCached = Number(last.cached_input_tokens) || 0
        dCacheWrite = Number(last.cache_write_input_tokens) || 0
        dOutput = Number(last.output_tokens) || 0
        dReasoning = Number(last.reasoning_output_tokens) || 0
      }

      const dTotal = dInput + dOutput
      if (dTotal <= 0) {
        prevTs = validTs
        continue
      }

      const freshInput = Math.max(0, dInput - dCached - dCacheWrite)
      const entity = this.resolveEntity({ cwd })
      const durationMs = prevTs !== null && validTs > prevTs && validTs - prevTs < 120_000 ? validTs - prevTs : null
      prevTs = validTs

      const costUsd = estimateCostUsd({
        model,
        provider: 'codex',
        freshInputTokens: freshInput,
        outputTokens: dOutput,
        cacheReadTokens: dCached,
        cacheWriteTokens: dCacheWrite
      })

      events.push({
        id: `codex:${sessionId}:${i}`,
        source: 'codex-jsonl',
        timestamp: validTs,
        durationMs,
        provider: 'codex',
        model,
        entityKind: entity.kind,
        entityId: entity.id,
        entityName: entity.name,
        workspaceId: entity.workspaceId,
        sessionId,
        inputTokens: dInput,
        freshInputTokens: freshInput,
        outputTokens: dOutput,
        cacheReadTokens: dCached,
        cacheWriteTokens: dCacheWrite,
        reasoningTokens: dReasoning,
        totalTokens: dTotal,
        requests: 1,
        costUsd,
        outputEstimated: false
      })
    }

    return { events, latestTotals }
  }

  // ---------------------------------------------------------------------------
  // 4. Local ~/.claude/projects/*/*.jsonl
  // ---------------------------------------------------------------------------

  private async scanClaudeJsonlFiles(): Promise<TokenEventRecord[]> {
    const rootDir = path.join(this.homeDir, '.claude', 'projects')
    const files = await this.collectJsonlFiles(rootDir, 3, 250)
    const allEvents: TokenEventRecord[] = []

    for (const file of files) {
      try {
        const st = await fs.stat(file)
        const cached = this.claudeFileCache.get(file)
        if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
          for (const ev of cached.events) allEvents.push(ev)
          continue
        }
        const parsed = await this.parseClaudeJsonlFile(file)
        this.claudeFileCache.set(file, {
          mtimeMs: st.mtimeMs,
          size: st.size,
          events: parsed.events,
          latestTotals: parsed.latestTotals
        })
        for (const ev of parsed.events) allEvents.push(ev)
      } catch {
        // skip
      }
    }
    return allEvents
  }

  private async parseClaudeJsonlFile(filePath: string): Promise<{
    events: TokenEventRecord[]
    latestTotals?: CachedFileEntry['latestTotals']
  }> {
    const content = await fs.readFile(filePath, 'utf8')
    const lines = content.split('\n')
    const sessionId = path.basename(filePath, '.jsonl')

    // Deduplicate streaming assistant chunks by message.id (keep final / highest output_tokens entry)
    const byMsgId = new Map<
      string,
      {
        timestamp: number
        firstTimestamp: number
        model: string
        cwd: string | null
        freshInput: number
        output: number
        cacheRead: number
        cacheWrite: number
      }
    >()

    let lastCwd: string | null = null
    let lastModel = 'claude'

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim()
      if (!line || !line.includes('"usage"')) continue
      let obj: {
        timestamp?: string
        cwd?: string
        message?: {
          id?: string
          model?: string
          usage?: {
            input_tokens?: number
            output_tokens?: number
            cache_read_input_tokens?: number
            cache_creation_input_tokens?: number
          }
        }
      }
      try {
        obj = JSON.parse(line)
      } catch {
        continue
      }

      const usage = obj.message?.usage
      if (!usage) continue
      const msgId = obj.message?.id || `line-${i}`
      const ts = obj.timestamp ? Date.parse(obj.timestamp) : Date.now()
      const validTs = Number.isFinite(ts) ? ts : Date.now()
      if (obj.cwd) lastCwd = obj.cwd
      const model = obj.message?.model || lastModel
      lastModel = model

      const freshInput = Math.max(0, Number(usage.input_tokens) || 0)
      const output = Math.max(0, Number(usage.output_tokens) || 0)
      const cacheRead = Math.max(0, Number(usage.cache_read_input_tokens) || 0)
      const cacheWrite = Math.max(0, Number(usage.cache_creation_input_tokens) || 0)

      const existing = byMsgId.get(msgId)
      if (!existing) {
        byMsgId.set(msgId, {
          timestamp: validTs,
          firstTimestamp: validTs,
          model,
          cwd: lastCwd,
          freshInput,
          output,
          cacheRead,
          cacheWrite
        })
      } else {
        existing.timestamp = Math.max(existing.timestamp, validTs)
        existing.firstTimestamp = Math.min(existing.firstTimestamp, validTs)
        existing.freshInput = Math.max(existing.freshInput, freshInput)
        existing.output = Math.max(existing.output, output)
        existing.cacheRead = Math.max(existing.cacheRead, cacheRead)
        existing.cacheWrite = Math.max(existing.cacheWrite, cacheWrite)
        if (lastCwd) existing.cwd = lastCwd
      }
    }

    const events: TokenEventRecord[] = []
    let cumTotal = 0
    let cumOut = 0
    let latestTs = 0

    for (const [msgId, m] of byMsgId.entries()) {
      const inputTokens = m.freshInput + m.cacheRead + m.cacheWrite
      const totalTokens = inputTokens + m.output
      if (totalTokens <= 0) continue

      cumTotal += totalTokens
      cumOut += m.output
      if (m.timestamp > latestTs) latestTs = m.timestamp

      const entity = this.resolveEntity({ cwd: m.cwd })
      const durationMs = m.timestamp > m.firstTimestamp ? m.timestamp - m.firstTimestamp : null
      const costUsd = estimateCostUsd({
        model: m.model,
        provider: 'claude',
        freshInputTokens: m.freshInput,
        outputTokens: m.output,
        cacheReadTokens: m.cacheRead,
        cacheWriteTokens: m.cacheWrite
      })

      events.push({
        id: `claude:${sessionId}:${msgId}`,
        source: 'claude-jsonl',
        timestamp: m.timestamp,
        durationMs,
        provider: 'claude',
        model: m.model,
        entityKind: entity.kind,
        entityId: entity.id,
        entityName: entity.name,
        workspaceId: entity.workspaceId,
        sessionId,
        inputTokens,
        freshInputTokens: m.freshInput,
        outputTokens: m.output,
        cacheReadTokens: m.cacheRead,
        cacheWriteTokens: m.cacheWrite,
        reasoningTokens: 0,
        totalTokens,
        requests: 1,
        costUsd,
        outputEstimated: false
      })
    }

    const latestTotals =
      cumTotal > 0
        ? {
            sessionId,
            timestamp: latestTs,
            totalTokens: cumTotal,
            outputTokens: cumOut,
            cwd: lastCwd,
            model: lastModel,
            provider: 'claude'
          }
        : undefined

    return { events, latestTotals }
  }

  // ---------------------------------------------------------------------------
  // 5. Orca Host API agent.listSessions Fallback (Gemini CLI, OpenCode, Pi, etc.)
  // ---------------------------------------------------------------------------

  private async loadHostSessionsFallback(existing: TokenEventRecord[]): Promise<TokenEventRecord[]> {
    if (!this.orca?.host) return []
    const existingIds = new Set(existing.map((e) => e.sessionId))
    try {
      const res = await this.orca.host.call('agent.listSessions', { limit: 200 })
      const extras: TokenEventRecord[] = []
      for (const s of res.sessions ?? []) {
        if (existingIds.has(s.sessionId)) continue
        if (s.agent === 'codex' || s.agent === 'claude' || s.agent === 'antigravity') continue
        if (!s.totalTokens || s.totalTokens <= 0) continue

        const entity = this.resolveEntity({ workspaceId: s.workspaceId })
        const estOutput = Math.round(s.totalTokens * 0.15)
        const estInput = Math.max(0, s.totalTokens - estOutput)
        const costUsd = estimateCostUsd({
          model: s.agent,
          provider: s.agent,
          freshInputTokens: estInput,
          outputTokens: estOutput,
          cacheReadTokens: 0,
          cacheWriteTokens: 0
        })

        extras.push({
          id: `host-session:${s.sessionId}`,
          source: 'host-sessions',
          timestamp: s.updatedAt || Date.now(),
          durationMs:
            s.createdAt && s.updatedAt > s.createdAt ? s.updatedAt - s.createdAt : null,
          provider: s.agent,
          model: s.agent,
          entityKind: entity.kind,
          entityId: entity.id,
          entityName: entity.name,
          workspaceId: entity.workspaceId ?? s.workspaceId,
          sessionId: s.sessionId,
          inputTokens: estInput,
          freshInputTokens: estInput,
          outputTokens: estOutput,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          reasoningTokens: 0,
          totalTokens: s.totalTokens,
          requests: Math.max(1, s.messageCount || 1),
          costUsd,
          outputEstimated: true,
          running: s.running
        })
      }
      return extras
    } catch {
      return []
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Fast-Path Real-Time Velocity Sampling (runs every 2s)
  // ---------------------------------------------------------------------------

  private async sampleActiveJournalSessions(now: number): Promise<void> {
    const dbPath = path.join(this.orcaDataDir, 'agent-session-domain.db')
    const recentCutoff = now - 90_000

    // Query currently running turns or chats updated within the last 90s.
    // Measure ONLY assistant & reasoning output blocks (never user prompts, context windows, or tool outputs).
    const rows = await querySqliteReadonly<{
      session_id: string
      last_activity_at: number
      record_json: string | null
      turn_json: string | null
      out_chars: number | null
    }>(
      dbPath,
      `SELECT c.session_id,
              c.last_activity_at,
              r.record_json,
              (SELECT i.payload_json FROM journal_items i
               WHERE i.session_id = c.session_id AND i.kind = 'turn'
               ORDER BY i.rowid DESC LIMIT 1) AS turn_json,
              (SELECT SUM(COALESCE(length(json_extract(i.payload_json, '$.body.blocks')), 0)) FROM journal_items i
               WHERE i.session_id = c.session_id
                 AND i.kind = 'message'
                 AND json_extract(i.payload_json, '$.body.role') IN ('assistant', 'reasoning')) AS out_chars
       FROM journal_chat_state c
       LEFT JOIN agent_session_records r ON r.session_id = c.session_id
       WHERE c.last_activity_at >= ${recentCutoff}
       ORDER BY c.last_activity_at DESC
       LIMIT 20`
    )

    for (const row of rows) {
      let rec: { provider?: string; location?: { workspaceId?: string } } = {}
      if (row.record_json) {
        try {
          rec = JSON.parse(row.record_json)
        } catch {
          // ignore
        }
      }
      let turnBody: {
        state?: string
        startedAt?: number
        completedAt?: number
        contextUsage?: {
          used?: {
            kind?: string
            model?: string
            usedTokens?: number
            usage?: {
              inputTokens?: number
              outputTokens?: number
              cacheReadInputTokens?: number
              cacheCreationInputTokens?: number
            }
          }
        }
      } | null = null
      if (row.turn_json) {
        try {
          turnBody = (JSON.parse(row.turn_json) as { body?: typeof turnBody }).body ?? null
        } catch {
          // ignore
        }
      }

      const provider = rec.provider || 'antigravity'
      const wsId = rec.location?.workspaceId ?? null
      const entity = this.resolveEntity({ workspaceId: wsId })
      const isRunning = turnBody?.state === 'running' || now - Number(row.last_activity_at) < 12_000

      let contextTokens = 0
      const used = turnBody?.contextUsage?.used
      if (used?.kind === 'estimate' && used.usage) {
        contextTokens =
          (Number(used.usage.inputTokens) || 0) +
          (Number(used.usage.outputTokens) || 0) +
          (Number(used.usage.cacheReadInputTokens) || 0) +
          (Number(used.usage.cacheCreationInputTokens) || 0)
      } else if (used?.kind === 'report') {
        contextTokens = Number(used.usedTokens) || 0
      }

      const estOutTokens = Math.round(((Number(row.out_chars) || 0) * 0.85) / 3.5)
      const key = `journal:${row.session_id}`
      const vel = this.recordLiveObservation(key, now, estOutTokens)

      const model =
        used?.model && used.model !== 'unknown'
          ? used.model
          : entity.botModel || (provider === 'antigravity' ? 'gemini-4-neon' : provider)

      this.activeSessions.set(key, {
        sessionId: row.session_id,
        entityKind: entity.kind,
        entityId: entity.id,
        entityName: entity.name,
        provider,
        model,
        workspaceId: entity.workspaceId ?? wsId,
        startedAt: Number(turnBody?.startedAt) || Number(row.last_activity_at) || now,
        updatedAt: vel.deltaOutputTokens > 0 ? now : Math.max(Number(row.last_activity_at) || 0, this.activeSessions.get(key)?.updatedAt ?? 0),
        turnTokens: contextTokens || estOutTokens,
        state: isRunning ? 'running' : 'recent',
        liveSpeedTps: vel.outputTps,
        liveOutputSpeedTps: vel.outputTps
      })
    }
  }

  private async sampleActiveCodexAndClaudeFiles(now: number): Promise<void> {
    const hotCutoff = now - 90_000
    const checkDirs = [
      { dir: path.join(this.homeDir, '.codex', 'sessions'), kind: 'codex' as const, depth: 4 },
      { dir: path.join(this.homeDir, '.claude', 'projects'), kind: 'claude' as const, depth: 3 }
    ]

    for (const cfg of checkDirs) {
      const files = await this.collectRecentJsonlFiles(cfg.dir, cfg.depth, hotCutoff, 12)
      for (const file of files) {
        try {
          const st = await fs.stat(file)
          const cache = cfg.kind === 'codex' ? this.codexFileCache : this.claudeFileCache
          const prev = cache.get(file)
          let latest = prev?.latestTotals
          if (!prev || prev.mtimeMs !== st.mtimeMs || prev.size !== st.size) {
            const parsed =
              cfg.kind === 'codex'
                ? await this.parseCodexJsonlFile(file)
                : await this.parseClaudeJsonlFile(file)
            cache.set(file, {
              mtimeMs: st.mtimeMs,
              size: st.size,
              events: parsed.events,
              latestTotals: parsed.latestTotals
            })
            latest = parsed.latestTotals
          }
          if (!latest) continue

          const entity = this.resolveEntity({ cwd: latest.cwd })
          const key = `${cfg.kind}:${latest.sessionId}`
          const vel = this.recordLiveObservation(key, now, latest.outputTokens)
          const isRunning = now - st.mtimeMs < 15_000 || vel.outputTps > 0

          this.activeSessions.set(key, {
            sessionId: latest.sessionId,
            entityKind: entity.kind,
            entityId: entity.id,
            entityName: entity.name,
            provider: latest.provider,
            model: latest.model,
            workspaceId: entity.workspaceId,
            startedAt: this.activeSessions.get(key)?.startedAt ?? latest.timestamp,
            updatedAt: vel.deltaOutputTokens > 0 ? now : st.mtimeMs,
            turnTokens: latest.totalTokens,
            state: isRunning ? 'running' : 'recent',
            liveSpeedTps: vel.outputTps,
            liveOutputSpeedTps: vel.outputTps
          })
        } catch {
          // ignore
        }
      }
    }
  }

  private async sampleHostRunningAgents(): Promise<void> {
    if (!this.orca?.host) return
    try {
      const res = await this.orca.host.call('agents.list')
      const working = (res.agents ?? []).filter((a) => a.state === 'working')
      this.hostActiveAgentsCount = working.length
    } catch {
      // ignore
    }
  }

  private recordLiveObservation(
    key: string,
    now: number,
    outputTokens: number
  ): { outputTps: number; deltaOutputTokens: number } {
    const cleanOut = Math.max(0, Number(outputTokens) || 0)
    const arr = this.sessionObs.get(key) ?? []
    const last = arr.length > 0 ? arr[arr.length - 1] : null

    // Reset baseline if counter decreased (new turn/reset) or session returned after a long idle gap
    if (last && (cleanOut < last.outputTokens || now - last.timestamp > 30_000)) {
      this.sessionObs.set(key, [{ timestamp: now, outputTokens: cleanOut }])
      return { outputTps: 0, deltaOutputTokens: 0 }
    }

    const deltaOutputTokens = last ? Math.max(0, cleanOut - last.outputTokens) : 0
    arr.push({ timestamp: now, outputTokens: cleanOut })

    // Retain sliding window of observations within LIVE_WINDOW_MS
    const minTs = now - LIVE_WINDOW_MS
    while (arr.length > 2 && arr[0].timestamp < minTs) {
      arr.shift()
    }
    this.sessionObs.set(key, arr)

    if (arr.length < 2) {
      return { outputTps: 0, deltaOutputTokens: 0 }
    }
    const oldest = arr[0]
    const newest = arr[arr.length - 1]
    const dtSec = (newest.timestamp - oldest.timestamp) / 1000
    if (dtSec < 1.2) {
      return { outputTps: 0, deltaOutputTokens }
    }
    const dOut = Math.max(0, newest.outputTokens - oldest.outputTokens)
    const rawTps = dOut / dtSec

    // Guard against bulk log backfill/sync flushes exceeding physical single-stream LLM generation limits
    if (rawTps > MAX_SINGLE_STREAM_OUTPUT_TPS) {
      this.sessionObs.set(key, [{ timestamp: now, outputTokens: cleanOut }])
      return { outputTps: 0, deltaOutputTokens: 0 }
    }

    return {
      outputTps: rawTps,
      deltaOutputTokens
    }
  }

  private async collectJsonlFiles(dir: string, maxDepth: number, limit: number): Promise<string[]> {
    const results: Array<{ file: string; mtimeMs: number }> = []
    const walk = async (cur: string, depth: number): Promise<void> => {
      if (depth < 0) return
      let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>
      try {
        entries = await fs.readdir(cur, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        const full = path.join(cur, e.name)
        if (e.isDirectory()) {
          await walk(full, depth - 1)
        } else if (e.isFile() && e.name.endsWith('.jsonl')) {
          try {
            const st = await fs.stat(full)
            results.push({ file: full, mtimeMs: st.mtimeMs })
          } catch {
            // ignore
          }
        }
      }
    }
    await walk(dir, maxDepth)
    results.sort((a, b) => b.mtimeMs - a.mtimeMs)
    return results.slice(0, limit).map((r) => r.file)
  }

  private async collectRecentJsonlFiles(
    dir: string,
    maxDepth: number,
    mtimeAfter: number,
    limit: number
  ): Promise<string[]> {
    const results: Array<{ file: string; mtimeMs: number }> = []
    const walk = async (cur: string, depth: number): Promise<void> => {
      if (depth < 0) return
      let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>
      try {
        entries = await fs.readdir(cur, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        const full = path.join(cur, e.name)
        if (e.isDirectory()) {
          await walk(full, depth - 1)
        } else if (e.isFile() && e.name.endsWith('.jsonl')) {
          try {
            const st = await fs.stat(full)
            if (st.mtimeMs >= mtimeAfter) {
              results.push({ file: full, mtimeMs: st.mtimeMs })
            }
          } catch {
            // ignore
          }
        }
      }
    }
    await walk(dir, maxDepth)
    results.sort((a, b) => b.mtimeMs - a.mtimeMs)
    return results.slice(0, limit).map((r) => r.file)
  }
}
