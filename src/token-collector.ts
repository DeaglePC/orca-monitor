// Multi-source token consumption & real-time generation speed collector for Pulse Monitor for Orca.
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
import { estimateCostUsd, resolveModelPricing } from './pricing'
import { querySqliteReadonly, SqliteReadError } from './sqlite-reader'
import {
  AutomationTotals, JournalLinks, journalColumns, parseAutomationRun, readJournalTurns,
  type AutomationRun, type JournalTurnCache
} from './automation-usage'
import { botSignal, emptyBotHistory, readBotHistory, sameSchedule, workspaceSignal, type BotHistory, type WorkspaceSignal } from './bot-monitor'
import { JournalContent, type SessionContentStats } from './journal-content'
import { compareCosts } from './cost-comparison'
import { usageBoundary, usageLines } from './usage-lines'
import type {
  ActiveStreamItem,
  BotUsageRow,
  CostComparison,
  HeatmapDay,
  ModelUsageRow,
  ProjectUsageRow,
  RangePreset,
  SessionUsageRow,
  SpeedSample,
  TokenBreakdownSummary,
  TokenComposition,
  TokenSummary,
  ToolUsageItem,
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
  automation?: AutomationRun
  providerTurnId?: string
  providerSessionId?: string
  /** Local parser cache only. Never sent to a panel or peer. */
  originCwd?: string | null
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

interface LiveTotals {
  from: number
  until: number
  summary: TokenSummary
  bots: Map<string, number>
  projects: Map<string, number>
}

interface AlertUsage {
  dailyTokens: number
  dailyCostUsd: number
  monthlyTokens: number
  monthlyCostUsd: number
  bots: Array<{ id: string; name: string; today: number; yesterday: number }>
}

function streamKey(st: ActiveSessionState): string {
  return st.provider + ':' + st.entityKind + ':' + st.entityId
}

interface ClaudeMessageUsage {
  providerTurnId?: string
  providerSessionId?: string
  timestamp: number
  firstTimestamp: number
  model: string
  cwd: string | null
  freshInput: number
  output: number
  cacheRead: number
  cacheWrite: number
}

type UsageCursor = { line: number; model: string; cwd: string | null; toolNames: Map<string,string> } & (
  | { kind: 'claude'; byMsgId: Map<string, ClaudeMessageUsage>; seenToolUseIds: Set<string> }
  | { kind: 'codex'; sessionId: string; providerTurnId?: string; prevTs: number | null
      prevTotal: { input: number; cached: number; cacheWrite: number; output: number; reasoning: number; total: number } }
)

interface CachedFileEntry {
  mtimeMs: number
  size: number
  ino: number
  boundary?: string
  cursor?: UsageCursor
  settled?: boolean
  events: TokenEventRecord[]
  contentStats?: SessionContentStats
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

// Use calendar arithmetic for dates (including 23/25-hour days), elapsed time for rolling windows.
function shiftLocalDays(ms: number, delta: number): number {
  const d = new Date(ms)
  d.setDate(d.getDate() + delta)
  return d.getTime()
}

function localDayFromKey(key: string | null | undefined, now: number): number | null {
  if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null
  const ms = new Date(key + 'T00:00:00').getTime()
  return ms <= now && localDateKey(ms) === key ? ms : null
}

function startOfLocalHour(ms: number): number {
  const d = new Date(ms)
  return ms - d.getMinutes() * 60000 - d.getSeconds() * 1000 - d.getMilliseconds()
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

function summarizeUsage(
  events: TokenEventRecord[],
  liveSpeed = 0,
  liveOutputSpeed = 0,
  activeStreams = 0
): TokenSummary {
  const summary: TokenSummary = {
    totalTokens: 0, inputTokens: 0, freshInputTokens: 0, outputTokens: 0, cacheReadTokens: 0,
    cacheWriteTokens: 0, reasoningTokens: 0, requests: 0, sessions: 0, costUsd: 0, cacheHitRate: 0,
    liveSpeedTps: Math.round(liveSpeed * 10) / 10,
    liveOutputSpeedTps: Math.round(liveOutputSpeed * 10) / 10,
    avgSpeedTps: 0, peakSpeedTps: 0, activeStreams, outputHasEstimate: false
  }
  const sessions = new Set<string>()
  const discounts = new Map<string, number>()
  let savings = 0
  let speedTokens = 0
  let speedMs = 0
  let peak = liveSpeed
  for (const ev of events) {
    summary.totalTokens += ev.totalTokens
    summary.inputTokens += ev.inputTokens
    summary.freshInputTokens += ev.freshInputTokens
    summary.outputTokens += ev.outputTokens
    summary.cacheReadTokens += ev.cacheReadTokens
    summary.cacheWriteTokens += ev.cacheWriteTokens
    summary.reasoningTokens += ev.reasoningTokens
    summary.requests += ev.requests
    summary.costUsd += ev.costUsd
    summary.outputHasEstimate ||= ev.outputEstimated
    if (ev.sessionId) sessions.add(ev.provider + ':' + ev.sessionId)
    if (ev.cacheReadTokens > 0) {
      // What the cache hits would have cost at ordinary input rates, less their read cost.
      const key = ev.provider + ':' + ev.model
      let discount = discounts.get(key)
      if (discount === undefined) {
        const rate = resolveModelPricing(ev.model, ev.provider)
        discount = rate.inputPerM - rate.cacheReadPerM
        discounts.set(key, discount)
      }
      savings += ev.cacheReadTokens * discount
    }
    if (isReasonableDuration(ev.durationMs, ev.outputTokens)) {
      speedTokens += ev.outputTokens
      speedMs += ev.durationMs
      peak = Math.max(peak, ev.outputTokens * 1000 / ev.durationMs)
    }
  }
  summary.sessions = sessions.size
  summary.cacheSavingsUsd = savings / 1_000_000
  summary.cacheHitRate = computeCacheHitRate(summary.freshInputTokens, summary.cacheWriteTokens, summary.cacheReadTokens)
  summary.avgSpeedTps = speedMs > 0 ? Math.round(speedTokens * 10000 / speedMs) / 10 : 0
  summary.peakSpeedTps = Math.round(peak * 10) / 10
  return summary
}

function appendSpeedSample(history: SpeedSample[], timestamp: number, speed: number, activeStreams: number): SpeedSample {
  const totalTps = Math.round(speed * 10) / 10
  const tail = history.slice(-4)
  const sum = tail.reduce((v, p) => v + p.totalTps, totalTps)
  const outputTps = Math.round(sum * 10 / (tail.length + 1)) / 10
  const sample = { timestamp, totalTps, outputTps, activeStreams }
  history.push(sample)
  if (history.length > SPEED_HISTORY_MAX) history.shift()
  return sample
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
  private readonly journalContent = new JournalContent()
  private readonly journalTurns: JournalTurnCache = new Map()
  private sessionContentStats = new Map<string, SessionContentStats>()
  private liveTotals = new Map<string, LiveTotals>()
  private alertTotals: { from: number; until: number; usage: AlertUsage } | null = null
  private lastFullRefreshAt = 0
  private historyReadFailed = false
  private refreshingFull: Promise<void> | null = null
  private samplingLive: Promise<SpeedSample> | null = null

  // Incremental file caches for Codex & Claude JSONL
  private codexFileCache = new Map<string, CachedFileEntry>()
  private claudeFileCache = new Map<string, CachedFileEntry>()
  private fileReads = new Map<string, Promise<CachedFileEntry>>()

  // Real-time velocity tracking
  private sessionObs = new Map<string, LiveObservation[]>()
  private activeSessions = new Map<string, ActiveSessionState>()
  private speedHistory: SpeedSample[] = []
  private speedByAgent = new Map<string, SpeedSample[]>()
  private entitySparklines = new Map<string, number[]>() // key: `${agent}:${kind}:${id}`
  private entityPeakSpeed = new Map<string, number>()

  // Live agent running workspaces signaled via events / agents.list
  private workspaceSignals = new Map<string, WorkspaceSignal>()
  private paneSignals = new Map<string, Map<string, WorkspaceSignal>>()
  private botHistory = emptyBotHistory()
  private botProfile: string | null = null
  private botSampleAt = 0
  private scheduleVersion = 0
  private hostActiveAgentsCount = 0

  constructor(deps?: TokenCollectorDeps) {
    this.orcaDataDir = deps?.orcaDataDir ?? getOrcaDataDir()
    this.homeDir = deps?.homeDir ?? os.homedir()
    this.orca = deps?.orca
  }

  getActiveAgentsCount(): number {
    return Math.max(this.hostActiveAgentsCount, this.getActiveStreams().filter((s) => s.state === 'running').length)
  }

  getBotHistory() {
    return this.botHistory
  }

  get taskRevision(): number {
    return this.scheduleVersion
  }

  private acceptBotHistory(profile: string | null, history: BotHistory, now: number) {
    if (this.botProfile !== profile || !sameSchedule(this.botHistory, history)) this.scheduleVersion++
    this.botProfile = profile
    this.botHistory = history
    this.botSampleAt = now
  }

  /** Refresh only chat status and the scheduler. Never re-index token logs on a live tick. */
  async sampleBotHistory(now = Date.now()): Promise<void> {
    const profile = this.botProfile
    const bots = this.botsById
    // The first history scan may run for minutes, but the registry is already
    // usable. Defer only when a later refresh might be replacing that registry.
    if (!profile || !bots.size || (this.refreshingFull && !this.initialScanPending) || now - this.botSampleAt < 5000) return
    if (await getActiveProfileStateDbPath(this.orcaDataDir) !== profile) return
    let history: BotHistory
    try {
      history = await readBotHistory(profile, this.orcaDataDir, bots, now)
    } catch (error) {
      if (!(error instanceof SqliteReadError)) throw error
      // Keep the complete sample and schedule a full retry on the next tick.
      // Don't mark a newer refresh stale if this read finished out of order.
      if (bots === this.botsById && this.botSampleAt < now) this.historyReadFailed = true
      return
    }
    // A manual refresh or profile change can have completed during the read.
    if (bots !== this.botsById || this.botSampleAt >= now || (this.refreshingFull && !this.initialScanPending)) return
    this.acceptBotHistory(profile, history, now)
  }

  get initialScanPending(): boolean {
    return this.lastFullRefreshAt === 0
  }

  get historyUnavailable(): boolean { return this.historyReadFailed }

  private hostRunning(workspaceId: string): boolean {
    const signal = this.workspaceSignals.get(workspaceId)
    if (signal?.state !== 'working') return false
    const bot = this.botByFolderWsId.get(workspaceId)
    const chat = bot && this.botHistory.chats.get(bot.id)
    return !chat?.lastOutcome || !!chat.openChats || signal.at >= (chat.lastActivityAt ?? 0)
  }

  getBotSignal(id: string, active: boolean, now = Date.now()) {
    const bot = this.botsById.get(id)
    const key = bot?.folderWorkspaceId ? 'folder:' + bot.folderWorkspaceId : null
    let latest = 0
    if (active) {
      for (const stream of this.activeSessions.values()) {
        if (stream.entityKind === 'bot' && stream.entityId === id && stream.state === 'running') {
          latest = Math.max(latest, stream.updatedAt)
        }
      }
    }
    return botSignal(this.botHistory, id, Boolean(bot?.paused), active, key ? this.workspaceSignals.get(key) : undefined, now, latest)
  }

  getBotPulse(now = Date.now()) {
    const active = new Set(this.getActiveStreams().filter(s=>s.entityKind==='bot' && s.state==='running').map(s=>s.entityId))
    const waiting: Array<{id:string; name:string; since:number}> = []
    let running = 0
    for (const bot of this.botsById.values()) {
      const signal = this.getBotSignal(bot.id,active.has(bot.id),now)
      if (signal.state === 'running') running++
      if (signal.state === 'waiting' && signal.since !== null) waiting.push({ id:bot.id, name:bot.name, since:signal.since })
    }
    return {running,waiting}
  }

  notifyAgentStatus(workspaceId: string | null, state: string, at = Date.now(), outcome?: string, started?: number, paneKey = ''): void {
    if (!workspaceId) return
    const key = this.botByFolderWsId.has(workspaceId) && !workspaceId.startsWith('folder:') ? 'folder:' + workspaceId : workspaceId
    const current = this.workspaceSignals.get(key)
    if (current && !current.event && current.at > at) return
    const panes = this.paneSignals.get(key) ?? new Map<string, WorkspaceSignal>()
    const prior = panes.get(paneKey)
    if (prior && prior.at > at) return
    const next = state === 'working' ? 'working' : state === 'blocked' || state === 'waiting' ? 'waiting'
      : outcome === 'failure' ? 'failed' : 'done'
    const since = next === prior?.state ? prior.since ?? prior.at : started && started <= at && started > 0 ? started : at
    panes.set(paneKey, {state: next, at, since, event:true,
      outcome: outcome === 'failure' || outcome === 'success' ? outcome
        : outcome === 'cancellation' || outcome === 'interruption' ? 'interrupted' : null })
    for (const [id, pane] of panes) {
      if ((pane.state === 'done' || pane.state === 'failed') && at - pane.at > DAY_MS) panes.delete(id)
    }
    this.paneSignals.set(key, panes)
    this.workspaceSignals.set(key, workspaceSignal(panes)!)
  }

  /** Full refresh of registries + historical token records (runs on startup and every ~20s or on demand). */
  async refreshAll(force = false): Promise<void> {
    const now = Date.now()
    if (!force && !this.historyReadFailed && now - this.lastFullRefreshAt < 15_000) {
      return
    }
    if (this.refreshingFull) return this.refreshingFull

    this.refreshingFull = (async () => {
      try {
        // Do the required database read before replacing any registry. A
        // transient lock must leave the previous coherent sample intact.
        const columns = await journalColumns(path.join(this.orcaDataDir,'agent-session-domain.db'))
        await this.loadRegistries()

        const [codexJsonResult, codexJsonlResult, claudeResult, journalResult] = await Promise.all([
          this.loadOrcaCodexUsageJson(),
          this.scanCodexJsonlFiles(),
          this.scanClaudeJsonlFiles(),
          this.loadOrcaJournalTurns(columns,force)
        ])

        // Provider deltas replace only the journal estimates whose turn IDs
        // match. Never mutate a cached event with the current task metadata.
        const mergedEvents: TokenEventRecord[] = []
        const coveredCodexSessionIds = new Set<string>()
        const codexSummaries = new Set<string>()
        const mergedContentStats = new Map<string, SessionContentStats>()

        for (const [sid, st] of journalResult.contentStats.entries()) {
          mergedContentStats.set(sid, st)
        }
        for (const [sid, st] of claudeResult.contentStats.entries()) {
          mergedContentStats.set(sid, st)
        }
        for (const [sid, st] of codexJsonlResult.contentStats.entries()) {
          mergedContentStats.set(sid, st)
        }

        for (const source of [codexJsonlResult, claudeResult]) {
          for (const ev of source.events) {
            if (ev.provider === 'codex') coveredCodexSessionIds.add(ev.sessionId)
            const run = journalResult.links.match(ev)
            mergedEvents.push(run ? this.withAutomation(ev, run) : ev)
          }
        }
        for (const ev of codexJsonResult.events) {
          if (coveredCodexSessionIds.has(ev.sessionId)) continue
          coveredCodexSessionIds.add(ev.sessionId)
          codexSummaries.add(ev.sessionId)
          mergedEvents.push(ev)
        }

        for (const ev of journalResult.events) {
          if (journalResult.links.covered(ev, codexSummaries)) continue
          mergedEvents.push(ev)
        }

        // Optional Host API agent.listSessions enrichment (for Gemini CLI / OpenCode / Pi etc.)
        const extraHostEvents = await this.loadHostSessionsFallback(mergedEvents)
        for (const ev of extraHostEvents) {
          mergedEvents.push(ev)
        }

        this.events = mergedEvents
        this.liveTotals.clear()
        this.alertTotals = null
        this.sessionContentStats = mergedContentStats
        this.lastFullRefreshAt = Date.now()
        this.historyReadFailed = false
      } catch (error) {
        if (!(error instanceof SqliteReadError)) throw error
        this.historyReadFailed = true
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
    // Ensure initial load has occurred
    if (this.lastFullRefreshAt === 0 || this.historyReadFailed) {
      await this.refreshAll(false)
    } else if (Date.now() - this.lastFullRefreshAt > 25_000) {
      // Background refresh of full historical data
      void this.refreshAll(false).catch(() => { /* Preserve the last complete sample. */ })
    }

    // The first history pass can take longer than the live window.
    const now = Date.now()
    await Promise.all([
      this.sampleBotHistory(now),
      this.sampleActiveJournalSessions(now),
      this.sampleActiveCodexAndClaudeFiles(now),
      this.sampleHostRunningAgents()
    ])

    // Prune stale active sessions & compute global speed
    const byAgent = new Map<string, { speed: number; count: number }>()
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
    }
    const sessions = this.liveSessions('all')
    for (const st of sessions) {
      const group = byAgent.get(st.provider) ?? { speed: 0, count: 0 }
      group.speed += st.liveOutputSpeedTps
      outputTps += st.liveOutputSpeedTps
      if (st.state === 'running' || st.liveSpeedTps > 0) {
        runningCount++
        group.count++
      }
      byAgent.set(st.provider, group)
    }

    // Keep a common time axis, including quiet periods before and after an engine's activity.
    for (const provider of byAgent.keys()) {
      if (!this.speedByAgent.has(provider)) this.speedByAgent.set(provider, this.getSpeedSeries(provider))
    }
    for (const [provider, history] of this.speedByAgent) {
      const group = byAgent.get(provider)
      appendSpeedSample(history, now, group?.speed ?? 0, group?.count ?? 0)
    }
    const sample = appendSpeedSample(this.speedHistory, now, outputTps, runningCount)

    // Update per-entity sparklines (deduplicated per entity)
    const entitySpeeds = new Map<string, number>()
    for (const st of sessions) {
      const key = st.entityKind + ':' + st.entityId
      for (const k of ['all:' + key, streamKey(st)]) {
        entitySpeeds.set(k, (entitySpeeds.get(k) ?? 0) + st.liveSpeedTps)
      }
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

  // Only deduplicate the same engine and entity. Two engines can share one project.
  private liveSessions(agentFilter: string): ActiveSessionState[] {
    const exact = new Set<string>()
    for (const [key, st] of this.activeSessions) {
      if (key.startsWith('codex:') || key.startsWith('claude:')) exact.add(streamKey(st))
    }
    const sessions: ActiveSessionState[] = []
    for (const [key, st] of this.activeSessions) {
      if (agentFilter !== 'all' && st.provider !== agentFilter) continue
      if (key.startsWith('journal:') && exact.has(streamKey(st))) continue
      const host = st.workspaceId && this.workspaceSignals.get(st.workspaceId)
      const chat = st.entityKind === 'bot' && this.botHistory.chats.get(st.entityId)
      const finished = host && host.event && (host.state === 'failed' || host.state === 'done') && host.at >= st.updatedAt
      const settledChat = chat && !chat.openChats && chat.lastOutcome && (chat.lastActivityAt ?? 0) >= st.updatedAt
      sessions.push(finished || settledChat ? {...st, state:'recent', liveSpeedTps:0, liveOutputSpeedTps:0} : st)
    }
    return sessions
  }

  getActiveStreams(agentFilter = 'all'): ActiveStreamItem[] {
    const now = Date.now()
    // Group by entity so each Bot / Project appears once with its combined live speed
    const byEntity = new Map<string, ActiveStreamItem>()
    for (const s of this.liveSessions(agentFilter)) {
      if (!(s.state === 'running' || s.liveSpeedTps > 0 || now - s.updatedAt < 45_000)) continue
      const ek = `${s.entityKind}:${s.entityId}`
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

  getSpeedSeries(agentFilter = 'all'): SpeedSample[] {
    if (agentFilter === 'all') return this.speedHistory.slice()
    return this.speedByAgent.get(agentFilter)?.slice() ?? this.speedHistory.map(({ timestamp }) => ({
      timestamp, totalTps: 0, outputTps: 0, activeStreams: 0
    }))
  }

  /** Machine-wide alert counters use local calendar boundaries, independent of open panel filters. */
  getAlertUsage(now = Date.now()): AlertUsage {
    const cached = this.alertTotals
    if (cached && now >= cached.from && now < cached.until) return cached.usage
    const day = startOfLocalDay(now)
    let until = shiftLocalDays(day, 1)
    const yesterday = shiftLocalDays(day, -1)
    const d = new Date(day)
    const month = new Date(d.getFullYear(), d.getMonth(), 1).getTime()
    const bots = new Map<string, { id: string; name: string; today: number; yesterday: number }>()
    let dailyTokens = 0
    let dailyCostUsd = 0
    let monthlyTokens = 0
    let monthlyCostUsd = 0
    for (const ev of this.events) {
      if (ev.timestamp > now) {
        until = Math.min(until, ev.timestamp)
        continue
      }
      if (ev.timestamp >= month) {
        monthlyTokens += ev.totalTokens
        monthlyCostUsd += ev.costUsd
      }
      if (ev.timestamp >= day) {
        dailyTokens += ev.totalTokens
        dailyCostUsd += ev.costUsd
      }
      if (ev.timestamp < yesterday || ev.entityKind !== 'bot') continue
      const bot = bots.get(ev.entityId) ?? { id: ev.entityId, name: ev.entityName, today: 0, yesterday: 0 }
      if (ev.timestamp >= day) bot.today += ev.totalTokens
      else bot.yesterday += ev.totalTokens
      bots.set(ev.entityId, bot)
    }
    const usage = { dailyTokens, dailyCostUsd, monthlyTokens, monthlyCostUsd, bots: Array.from(bots.values()) }
    this.alertTotals = { from: now, until, usage }
    return usage
  }

  private liveMetrics(agentFilter: string, historicalFocus: boolean) {
    const activeByBot = new Map<string, { live: number; liveOut: number; active: boolean }>()
    const activeByProj = new Map<string, { live: number; liveOut: number; active: boolean }>()
    const activeByModel = new Map<string, Pick<ModelUsageRow, 'provider' | 'model' | 'liveSpeedTps'>>()
    let globalLiveSpeed = 0
    let globalLiveOutputSpeed = 0
    let globalActiveStreams = 0

    for (const st of this.liveSessions(agentFilter)) {
      const isLive = st.state === 'running' || st.liveSpeedTps > 0
      if (isLive) globalActiveStreams++
      globalLiveSpeed += st.liveSpeedTps
      globalLiveOutputSpeed += st.liveOutputSpeedTps
      if (historicalFocus) continue
      // One bot may run several models at once. Attribute speed before grouping streams by entity.
      if (st.model) {
        const key = `${st.provider}::${st.model}`
        const row = activeByModel.get(key) ?? { provider: st.provider, model: st.model, liveSpeedTps: 0 }
        row.liveSpeedTps += st.liveSpeedTps
        activeByModel.set(key, row)
      }
      const map = st.entityKind === 'bot' ? activeByBot : activeByProj
      const cur = map.get(st.entityId) ?? { live: 0, liveOut: 0, active: false }
      cur.live += st.liveSpeedTps
      cur.liveOut += st.liveOutputSpeedTps
      if (st.state === 'running') cur.active = true
      map.set(st.entityId, cur)
    }

    for (const row of activeByModel.values()) row.liveSpeedTps = Math.round(row.liveSpeedTps * 10) / 10
    return { activeByBot, activeByProj, activeByModel, globalLiveSpeed, globalLiveOutputSpeed, globalActiveStreams }
  }

  // Live pushes do not need the chart, tool attribution, session lists or rankings. Cache only
  // historical counters, expiring at the next event boundary or full refresh, never the speeds.
  buildLiveView(range: RangePreset, agentFilter = 'all', focusDate?: string | null, now = Date.now()) {
    const focusStart = localDayFromKey(focusDate, now)
    const day = startOfLocalDay(now)
    const historicalFocus = focusStart !== null && focusStart < day
    const key = JSON.stringify([range, agentFilter, focusStart])
    let totals = this.liveTotals.get(key)
    if (!totals || now < totals.from || now >= totals.until) {
      const cutoff = rangeWindowMs(range, now)
      const focusEnd = focusStart === null ? null : shiftLocalDays(focusStart, 1)
      const events: TokenEventRecord[] = []
      const bots = new Map<string, number>()
      const projects = new Map<string, number>()
      let until = shiftLocalDays(day, 1)
      if (focusStart === null) {
        for (const bot of this.botsById.values()) {
          if (agentFilter === 'all' || bot.agent === agentFilter) bots.set(bot.id, 0)
        }
        if (agentFilter === 'all') {
          for (const id of this.projectsById.keys()) projects.set(id, 0)
        }
      }
      for (const ev of this.events) {
        if (agentFilter !== 'all' && ev.provider !== agentFilter) continue
        if (!Number.isFinite(ev.timestamp)) continue
        if (ev.timestamp > now) {
          until = Math.min(until, ev.timestamp)
          continue
        }
        if (ev.timestamp >= cutoff) {
          events.push(ev)
          if (range !== 'all' && range !== 'today') until = Math.min(until, ev.timestamp + (now - cutoff) + 1)
        }
        if (ev.timestamp < (focusStart ?? cutoff) || (focusEnd !== null && ev.timestamp >= focusEnd)) continue
        const map = ev.entityKind === 'bot' ? bots : projects
        map.set(ev.entityId, (map.get(ev.entityId) ?? 0) + ev.totalTokens)
      }
      totals = { summary: summarizeUsage(events), bots, projects, from: now, until }
      // Bound memory even for a LAN client cycling many distinct queries.
      if (this.liveTotals.size >= 16 && !this.liveTotals.has(key)) {
        const oldest = this.liveTotals.keys().next()
        if (!oldest.done) this.liveTotals.delete(oldest.value)
      }
      this.liveTotals.set(key, totals)
    }

    const { activeByBot, activeByProj, activeByModel, globalLiveSpeed, globalLiveOutputSpeed, globalActiveStreams } =
      this.liveMetrics(agentFilter, historicalFocus)
    const rows = (kind: 'bot' | 'project', counts: Map<string, number>, liveById: typeof activeByBot) =>
      Array.from(counts, ([id, totalTokens]) => {
        const live = liveById.get(id)
        const folder = this.botsById.get(id)?.folderWorkspaceId
        const workspace = kind === 'bot' ? (folder ? 'folder:' + folder : null) : this.projectsById.get(id)?.workspaceId
        const sparkKey = agentFilter + ':' + kind + ':' + id
        return {
          id, totalTokens,
          active: !historicalFocus && Boolean(live?.active || (agentFilter === 'all' && workspace && this.hostRunning(workspace))),
          liveSpeedTps: Math.round((live?.live ?? 0) * 10) / 10,
          liveOutputSpeedTps: Math.round((live?.liveOut ?? 0) * 10) / 10,
          sparkline: historicalFocus ? [] : (this.entitySparklines.get(sparkKey) ?? []).slice()
        }
      })
    return {
      summary: {
        ...totals.summary,
        liveSpeedTps: Math.round(globalLiveSpeed * 10) / 10,
        liveOutputSpeedTps: Math.round(globalLiveOutputSpeed * 10) / 10,
        peakSpeedTps: Math.max(totals.summary.peakSpeedTps, Math.round(globalLiveSpeed * 10) / 10),
        activeStreams: globalActiveStreams
      },
      speedSeries: this.getSpeedSeries(agentFilter),
      activeStreams: this.getActiveStreams(agentFilter),
      bots: rows('bot', totals.bots, activeByBot),
      projects: rows('project', totals.projects, activeByProj),
      models: Array.from(activeByModel.values())
    }
  }

  /** Aggregate snapshot for a given time range and agent filter. */
  buildUsageView(range: RangePreset, agentFilter = 'all', focusDate?: string | null, now = Date.now()): {
    availableAgents: string[]
    sourceToday: string
    sourceTimeZone: string
    summary: TokenSummary
    focusDate: string | null
    focusSummary: TokenSummary | null
    previousSummary: TokenSummary | null
    costComparison: CostComparison | null
    sessions: SessionUsageRow[]
    heatmapStart: string | null
    breakdown: TokenBreakdownSummary
    trends: TrendBucket[]
    heatmap: HeatmapDay[]
    speedSeries: SpeedSample[]
    bots: BotUsageRow[]
    projects: ProjectUsageRow[]
    models: ModelUsageRow[]
    activeStreams: ActiveStreamItem[]
  } {
    const cutoff = rangeWindowMs(range, now)

    const focusStart = localDayFromKey(focusDate, now)
    const focusEnd = focusStart === null ? null : shiftLocalDays(focusStart, 1)
    const historicalFocus = focusStart !== null && focusStart < startOfLocalDay(now)
    // "Today" compares like-for-like wall clock hours. Other ranges are rolling, half-open windows.
    const previousStart = range === 'today' ? shiftLocalDays(cutoff, -1) : cutoff - (now - cutoff)
    const previousEnd = range === 'today' ? shiftLocalDays(now, -1) + 1 : cutoff
    const today = new Date(now)
    const heatmapCutoff = shiftLocalDays(startOfLocalDay(now), -52 * 7 - (today.getDay() + 6) % 7)
    let earliest = Infinity
    const agentSet = new Set<string>()
    const rangeEvents: TokenEventRecord[] = []
    const previousEvents: TokenEventRecord[] = []
    const beforeFocus: TokenEventRecord[] = []
    const previousDay = focusStart === null ? null : shiftLocalDays(focusStart, -1)
    const beforeFocusEnd = historicalFocus ? focusStart! : shiftLocalDays(now, -1) + 1
    const filtered: TokenEventRecord[] = focusStart === null ? rangeEvents : []
    const heatmapEvents: TokenEventRecord[] = []
    const allTokensBySession = new Map<string, number>()
    for (const ev of this.events) {
      agentSet.add(ev.provider)
      if (agentFilter !== 'all' && ev.provider !== agentFilter) continue
      if (!Number.isFinite(ev.timestamp) || ev.timestamp > now) continue
      if (ev.sessionId) {
        allTokensBySession.set(ev.sessionId, (allTokensBySession.get(ev.sessionId) ?? 0) + ev.totalTokens)
      }
      earliest = Math.min(earliest, ev.timestamp)
      if (ev.timestamp >= heatmapCutoff) heatmapEvents.push(ev)
      if (ev.timestamp >= cutoff) rangeEvents.push(ev)
      else if (range !== 'all' && ev.timestamp >= previousStart && ev.timestamp < previousEnd) previousEvents.push(ev)
      // Heatmap clicks can intentionally select a day outside the current overview range.
      if (focusStart !== null && focusEnd !== null && ev.timestamp >= focusStart && ev.timestamp < focusEnd) {
        filtered.push(ev)
      }
      if (previousDay !== null && ev.timestamp >= previousDay && ev.timestamp < beforeFocusEnd) beforeFocus.push(ev)
    }
    for (const b of this.botsById.values()) if (b.agent) agentSet.add(b.agent)
    const availableAgents = Array.from(agentSet).sort()

    const { activeByBot, activeByProj, activeByModel, globalLiveSpeed, globalLiveOutputSpeed, globalActiveStreams } =
      this.liveMetrics(agentFilter, historicalFocus)

    // Aggregate per Bot
    interface EntityAgg {
      automationTotals?: AutomationTotals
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
      compTool: number
      compReasoning: number
      compLlm: number
      compUser: number
      compSystem: number
      compToolCalls: number
      compAttributed: number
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
      outputEstimated: false,
      compTool: 0,
      compReasoning: 0,
      compLlm: 0,
      compUser: 0,
      compSystem: 0,
      compToolCalls: 0,
      compAttributed: 0
    })

    const summary = summarizeUsage(rangeEvents, globalLiveSpeed, globalLiveOutputSpeed, globalActiveStreams)
    const previousSummary = range === 'all' ? null : summarizeUsage(previousEvents)
    const focusSummary = focusStart === null ? null : historicalFocus
      ? summarizeUsage(filtered)
      : summarizeUsage(filtered, globalLiveSpeed, globalLiveOutputSpeed, globalActiveStreams)
    const {
      totalTokens: sumTotal, inputTokens: sumInput, freshInputTokens: sumFreshInput, outputTokens: sumOutput,
      cacheReadTokens: sumCacheRead, cacheWriteTokens: sumCacheWrite, reasoningTokens: sumReasoning
    } = focusSummary ?? summary

    const globalComp = { tool: 0, reasoning: 0, llm: 0, user: 0, system: 0, toolCalls: 0, attributed: 0 }
    const globalTools = new Map<string, { calls: number; tokens: number }>()
    const countedSessionCalls = new Set<string>()
    const countedEntitySessionCalls = new Set<string>()
    const filteredTokensBySession = new Map<string, number>()
    for (const ev of filtered) {
      if (ev.sessionId) {
        filteredTokensBySession.set(ev.sessionId, (filteredTokensBySession.get(ev.sessionId) ?? 0) + ev.totalTokens)
      }
    }

    const botAgg = new Map<string, EntityAgg>()
    const projAgg = new Map<string, EntityAgg>()
    const modelAgg = new Map<string, EntityAgg & { provider: string; model: string }>()

    for (const ev of filtered) {
      const evTps = isReasonableDuration(ev.durationMs, ev.outputTokens)
        ? ev.outputTokens * 1000 / ev.durationMs : 0
      const targetMap = ev.entityKind === 'bot' ? botAgg : projAgg
      let agg = targetMap.get(ev.entityId)
      if (!agg) {
        agg = makeAgg()
        targetMap.set(ev.entityId, agg)
      }
      this.accumulateEntity(agg, ev, evTps)
      if (ev.automation && ev.entityKind === 'bot') {
        agg.automationTotals ??= new AutomationTotals()
        agg.automationTotals.add(ev)
      }

      // Proportional semantic content attribution (Tool Calls / Reasoning / LLM Output / User Prompt / System)
      const cStats = ev.sessionId ? this.sessionContentStats.get(ev.sessionId) : undefined
      if (cStats) {
        const sumBytes =
          cStats.toolBytes + cStats.reasoningBytes + cStats.llmBytes + cStats.userBytes + cStats.systemBytes
        if (sumBytes > 0) {
          const evTool = ev.totalTokens * (cStats.toolBytes / sumBytes)
          const evReas = ev.totalTokens * (cStats.reasoningBytes / sumBytes)
          const evLlm = ev.totalTokens * (cStats.llmBytes / sumBytes)
          const evUser = ev.totalTokens * (cStats.userBytes / sumBytes)
          const evSys = ev.totalTokens * (cStats.systemBytes / sumBytes)

          globalComp.tool += evTool
          globalComp.reasoning += evReas
          globalComp.llm += evLlm
          globalComp.user += evUser
          globalComp.system += evSys
          globalComp.attributed += ev.totalTokens

          agg.compTool += evTool
          agg.compReasoning += evReas
          agg.compLlm += evLlm
          agg.compUser += evUser
          agg.compSystem += evSys
          agg.compAttributed += ev.totalTokens

          const ratio = Math.min(
            1,
            (filteredTokensBySession.get(ev.sessionId) ?? ev.totalTokens) /
              Math.max(1, allTokensBySession.get(ev.sessionId) ?? ev.totalTokens)
          )

          if (!countedSessionCalls.has(ev.sessionId)) {
            countedSessionCalls.add(ev.sessionId)
            globalComp.toolCalls += Math.round(cStats.toolCalls * ratio)
          }
          const entSessKey = `${ev.entityKind}:${ev.entityId}:${ev.sessionId}`
          if (!countedEntitySessionCalls.has(entSessKey)) {
            countedEntitySessionCalls.add(entSessKey)
            agg.compToolCalls += Math.round(cStats.toolCalls * ratio)
          }

          if (cStats.tools.length > 0 && evTool > 0) {
            const totalNamedToolBytes = cStats.tools.reduce((acc, item) => acc + item.bytes, 0)
            if (totalNamedToolBytes > 0) {
              for (const tool of cStats.tools) {
                const cur = globalTools.get(tool.name) ?? { calls: 0, tokens: 0 }
                cur.tokens += evTool * (tool.bytes / totalNamedToolBytes)
                globalTools.set(tool.name, cur)
              }
            }
          }
        }
      }

      const mKey = `${ev.provider}::${ev.model}`
      let mAgg = modelAgg.get(mKey)
      if (!mAgg) {
        mAgg = Object.assign(makeAgg(), { provider: ev.provider, model: ev.model })
        modelAgg.set(mKey, mAgg)
      }
      this.accumulateEntity(mAgg, ev, evTps)
    }

    // Populate per-tool call counts once per filtered session (scaled cleanly to active time range)
    for (const sid of countedSessionCalls) {
      const cStats = this.sessionContentStats.get(sid)
      if (!cStats || cStats.tools.length === 0) continue
      const ratio = Math.min(
        1,
        (filteredTokensBySession.get(sid) ?? 0) / Math.max(1, allTokensBySession.get(sid) ?? 1)
      )
      for (const tool of cStats.tools) {
        const cur = globalTools.get(tool.name)
        if (cur) cur.calls += Math.max(1, Math.round(tool.calls * ratio))
      }
    }

    const scaleCompositionToTarget = (
      raw: [number, number, number, number, number],
      targetTotal: number,
      toolCallCount: number
    ): TokenComposition => {
      const rawSum = raw[0] + raw[1] + raw[2] + raw[3] + raw[4]
      const target = Math.max(0, Math.round(targetTotal))
      if (rawSum <= 0 || target <= 0) {
        return {
          toolCalls: 0,
          reasoning: 0,
          llmOutput: 0,
          userPrompt: 0,
          systemContext: 0,
          totalAttributed: 0,
          toolCallCount,
          estimated: true
        }
      }
      const exact = raw.map((v) => (Math.max(0, v) / rawSum) * target)
      const floored = exact.map((v) => Math.floor(v))
      let rem = target - floored.reduce((a, b) => a + b, 0)
      const order = exact
        .map((v, idx) => ({ idx, frac: v - floored[idx] }))
        .sort((a, b) => b.frac - a.frac)
      for (let i = 0; i < rem && i < order.length; i++) {
        floored[order[i].idx] += 1
      }
      return {
        toolCalls: floored[0],
        reasoning: floored[1],
        llmOutput: floored[2],
        userPrompt: floored[3],
        systemContext: floored[4],
        totalAttributed: target,
        toolCallCount,
        estimated: true
      }
    }

    const buildEntityComposition = (agg: EntityAgg | undefined): TokenComposition | null => {
      if (!agg || agg.totalTokens <= 0) return null
      if (agg.compAttributed > 0) {
        return scaleCompositionToTarget(
          [agg.compTool, agg.compReasoning, agg.compLlm, agg.compUser, agg.compSystem],
          agg.totalTokens,
          agg.compToolCalls
        )
      }
      return null
    }

    // Build Bot rows (include all known Orca bots even if 0 in selected range, unless agentFilter excludes them)
    const botRows: BotUsageRow[] = []
    const seenBotIds = new Set<string>()

    for (const bot of this.botsById.values()) {
      if (focusStart !== null && !botAgg.has(bot.id)) continue
      if (agentFilter !== 'all' && bot.agent !== agentFilter && !botAgg.has(bot.id)) continue
      seenBotIds.add(bot.id)
      const agg = botAgg.get(bot.id)
      const live = activeByBot.get(bot.id)
      const wsId = bot.folderWorkspaceId ? `folder:${bot.folderWorkspaceId}` : null
      const isRunning = !historicalFocus && Boolean(live?.active || (agentFilter === 'all' && wsId && this.hostRunning(wsId)))
      const sparkKey = `${agentFilter}:bot:${bot.id}`
      const histPeak = Math.max(agg?.peakSpeedTps ?? 0, historicalFocus ? 0 : this.entityPeakSpeed.get(sparkKey) ?? 0, live?.live ?? 0)
      const topModel = agg ? this.pickTopModel(agg.models) : bot.model

      botRows.push({
        id: bot.id,
        automations: agg?.automationTotals?.rows(),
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
        sparkline: historicalFocus ? [] : (this.entitySparklines.get(sparkKey) ?? []).slice(),
        outputEstimated: agg?.outputEstimated ?? false,
        composition: buildEntityComposition(agg)
      })
    }

    // Any bot IDs found only in usage logs
    for (const [id, agg] of botAgg.entries()) {
      if (seenBotIds.has(id)) continue
      const live = activeByBot.get(id)
      const sparkKey = `${agentFilter}:bot:${id}`
      botRows.push({
        id,
        automations: agg.automationTotals?.rows(),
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
        sparkline: historicalFocus ? [] : (this.entitySparklines.get(sparkKey) ?? []).slice(),
        outputEstimated: agg.outputEstimated,
        composition: buildEntityComposition(agg)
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
      if ((focusStart !== null || agentFilter !== 'all') && !agg) continue
      const live = activeByProj.get(proj.id)
      const isRunning = !historicalFocus && Boolean(
        live?.active || (agentFilter === 'all' && proj.workspaceId && this.hostRunning(proj.workspaceId))
      )
      const sparkKey = `${agentFilter}:project:${proj.id}`
      const histPeak = Math.max(agg?.peakSpeedTps ?? 0, historicalFocus ? 0 : this.entityPeakSpeed.get(sparkKey) ?? 0, live?.live ?? 0)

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
        sparkline: historicalFocus ? [] : (this.entitySparklines.get(sparkKey) ?? []).slice(),
        outputEstimated: agg?.outputEstimated ?? false,
        composition: buildEntityComposition(agg)
      })
    }

    for (const [id, agg] of projAgg.entries()) {
      if (seenProjIds.has(id)) continue
      const live = activeByProj.get(id)
      const sparkKey = `${agentFilter}:project:${id}`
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
        sparkline: historicalFocus ? [] : (this.entitySparklines.get(sparkKey) ?? []).slice(),
        outputEstimated: agg.outputEstimated,
        composition: buildEntityComposition(agg)
      })
    }

    projectRows.sort((a, b) => {
      if (a.liveSpeedTps !== b.liveSpeedTps && (a.liveSpeedTps > 0 || b.liveSpeedTps > 0)) {
        return b.liveSpeedTps - a.liveSpeedTps
      }
      return b.totalTokens - a.totalTokens || a.name.localeCompare(b.name)
    })

    // Build Model rows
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
        liveSpeedTps: activeByModel.get(k)?.liveSpeedTps ?? 0,
        avgSpeedTps: agg.speedSec > 0 ? Math.round((agg.speedTokens / agg.speedSec) * 10) / 10 : 0
      }))
      .sort((a, b) => b.totalTokens - a.totalTokens)

    let globalComposition: TokenComposition
    if (globalComp.attributed > 0 && sumTotal > 0) {
      globalComposition = scaleCompositionToTarget(
        [globalComp.tool, globalComp.reasoning, globalComp.llm, globalComp.user, globalComp.system],
        sumTotal,
        globalComp.toolCalls
      )
    } else {
      // Fallback when no transcript payload weights exist (e.g. minimal archived usage only)
      const reasoning = sumReasoning
      const llmOutput = Math.max(0, sumOutput - sumReasoning)
      const systemContext = sumInput
      globalComposition = {
        toolCalls: 0,
        reasoning,
        llmOutput,
        userPrompt: 0,
        systemContext,
        totalAttributed: reasoning + llmOutput + systemContext,
        toolCallCount: 0,
        estimated: true
      }
    }

    const totalToolTokensRaw = Array.from(globalTools.values()).reduce((acc, x) => acc + x.tokens, 0)
    const toolScale =
      totalToolTokensRaw > 0 && globalComposition.toolCalls > 0
        ? globalComposition.toolCalls / totalToolTokensRaw
        : 1
    const topTools: ToolUsageItem[] = Array.from(globalTools.entries())
      .map(([name, info]) => {
        const scaledTok = Math.round(info.tokens * toolScale)
        return {
          name,
          calls: info.calls,
          tokens: scaledTok,
          sharePercent:
            totalToolTokensRaw > 0 ? Math.round((info.tokens / totalToolTokensRaw) * 1000) / 10 : 0
        }
      })
      .filter((x) => x.tokens > 0)
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 8)

    const breakdown: TokenBreakdownSummary = {
      composition: globalComposition,
      billing: {
        cacheRead: sumCacheRead,
        freshInput: sumFreshInput,
        output: sumOutput,
        cacheWrite: sumCacheWrite
      },
      topTools
    }

    return {
      availableAgents,
      sourceToday: localDateKey(now),
      sourceTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      summary,
      breakdown,
      previousSummary,
      costComparison: focusStart !== null ? compareCosts(filtered, beforeFocus)
        : range === 'all' ? null : compareCosts(rangeEvents, previousEvents),
      focusDate: focusStart !== null ? localDateKey(focusStart) : null,
      focusSummary,
      sessions: focusStart !== null ? this.buildSessionRows(filtered) : [],
      trends: this.buildTrendBuckets(rangeEvents, range, now),
      heatmap: this.buildHeatmapDays(heatmapEvents),
      heatmapStart: Number.isFinite(earliest) ? localDateKey(Math.max(earliest, heatmapCutoff)) : null,
      speedSeries: this.getSpeedSeries(agentFilter),
      bots: botRows,
      projects: projectRows,
      models: modelRows,
      activeStreams: this.getActiveStreams(agentFilter)
    }
  }

  /** One row per session on the source's local day. Expose metadata only, never transcript payloads. */
  private buildSessionRows(events: TokenEventRecord[]): SessionUsageRow[] {
    const sessions = new Map<string, TokenEventRecord[]>()
    for (const ev of events) {
      const id = ev.provider + ':' + (ev.sessionId || ev.id)
      const group = sessions.get(id)
      if (group) group.push(ev)
      else sessions.set(id,[ev])
    }
    return Array.from(sessions, ([id, records]) => {
      const stats = this.sessionContentStats.get(records[0].sessionId)
      const tools = (stats?.tools ?? []).slice().sort((a,b) => b.bytes - a.bytes).slice(0,8).map(t => t.name)
      const aggregate = (items: TokenEventRecord[]): SessionUsageRow => {
        const first = items[0]
        const row: SessionUsageRow = {
          id, sessionId:first.sessionId || null, workspaceId:first.workspaceId,
          entityKind:first.entityKind, entityId:first.entityId, entityName:first.entityName,
          provider:first.provider, model:first.model, totalTokens:0, requests:0, costUsd:0,
          firstActiveAt:first.timestamp, lastActiveAt:first.timestamp, tools
        }
        const models = new Map<string, number>()
        let tasks: AutomationTotals | undefined
        for (const ev of items) {
          if (ev.automation) {
            tasks ??= new AutomationTotals()
            tasks.add(ev)
          }
          row.totalTokens += ev.totalTokens
          row.requests += ev.requests
          row.costUsd += ev.costUsd
          row.firstActiveAt = Math.min(row.firstActiveAt, ev.timestamp)
          row.lastActiveAt = Math.max(row.lastActiveAt, ev.timestamp)
          row.workspaceId ??= ev.workspaceId
          models.set(ev.model, (models.get(ev.model) ?? 0) + ev.totalTokens)
        }
        if (tasks) row.automations = tasks.rows()
        row.model = this.pickTopModel(models) ?? row.model
        return row
      }
      const row = aggregate(records)
      if (records.some(ev => ev.entityKind !== row.entityKind || ev.entityId !== row.entityId)) {
        // Keep one unfiltered session, with per-Bot totals only for mixed
        // ownership. Both the native drill-down and CSV use the same slices.
        const bots = new Map<string, TokenEventRecord[]>()
        for (const ev of records) {
          if (ev.entityKind !== 'bot') continue
          const group = bots.get(ev.entityId)
          if (group) group.push(ev)
          else bots.set(ev.entityId,[ev])
        }
        if (bots.size) row.botShares = Array.from(bots.values(),aggregate)
        row.entityName = [...new Set(records.map(ev=>ev.entityName))].join(' · ')
      }
      return row
    }).sort((a, b) => b.totalTokens - a.totalTokens || b.lastActiveAt - a.lastActiveAt)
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
    if (ev.sessionId) agg.sessions.add(ev.provider + ':' + ev.sessionId)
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
          : startOfLocalHour(now - 23 * HOUR_MS)
      const end = startOfLocalHour(now)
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
      let startDay = shiftLocalDays(startOfLocalDay(now), -daysBack)
      if (range === 'all' && events.length > 0) {
        let minTs = now
        for (const ev of events) if (ev.timestamp < minTs) minTs = ev.timestamp
        startDay = Math.min(startDay, startOfLocalDay(minTs))
        // Keep the full heatmap period contiguous, plus any earlier active dates.
        const cap = shiftLocalDays(startOfLocalDay(now), -370)
        if (startDay < cap) startDay = cap
      }
      const endDay = startOfLocalDay(now)
      for (let t = startDay; t <= endDay; t = shiftLocalDays(t, 1)) {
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
      const key = hourly ? startOfLocalHour(ev.timestamp) : startOfLocalDay(ev.timestamp)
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
        date: localDateKey(b.timestamp),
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

  private buildHeatmapDays(events: TokenEventRecord[]): HeatmapDay[] {
    const byDay = new Map<
      string,
      { tokens: number; requests: number; costUsd: number; fresh: number; cWrite: number; cRead: number }
    >()
    for (const ev of events) {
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
        `SELECT domain, payload FROM profile_state_documents WHERE domain IN ('bots', 'projects', 'repos', 'folderWorkspaces', 'projectHostSetups')`,
        'required'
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
        if (typeof fw?.id === 'string' && typeof fw.folderPath === 'string' && fw.folderPath) {
          folderPathById.set(fw.id.replace(/^folder:/,''), normalizePath(fw.folderPath))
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
        if (typeof b?.id !== 'string' || !b.id || typeof b.name !== 'string' || !b.name) continue
        const workspace = typeof b.folderWorkspaceId === 'string' ? b.folderWorkspaceId.replace(/^folder:/,'') : null
        const fPath =
          (workspace ? folderPathById.get(workspace) : null) ??
          (typeof b.folder === 'string' && b.folder ? normalizePath(path.join(this.homeDir, '.orca', 'bots', b.folder)) : null)
        const meta: BotMeta = {
          id: b.id,
          name: b.name,
          agent: b.agent || 'antigravity',
          model: b.launch?.model ?? null,
          hostId: b.hostId || 'local',
          folderWorkspaceId: workspace,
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

    const botHistory = await readBotHistory(profileDb, this.orcaDataDir, botsById)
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
        const requested = Date.now()
        const wsRes = await this.orca.host.call('workspace.list', { includeStatus: true })
        const seen = new Set<string>()
        for (const ws of wsRes.workspaces ?? []) {
          if (ws.projectId && projectsById.has(ws.projectId)) {
            const pm = projectsById.get(ws.projectId)!
            if (!pm.workspaceId) pm.workspaceId = ws.id
          }
          seen.add(ws.id)
          if (!ws.status) continue
          const prior = this.workspaceSignals.get(ws.id)
          // Keep newer event updates and never let a stale "working" survive an idle snapshot.
          if (prior && prior.at >= requested) continue
          const state = ws.status.state === 'working' ? 'working' : ws.status.state === 'permission' ? 'waiting' : 'done'
          if (state === 'done' && prior?.state === 'failed' && requested-prior.at < 86400_000) continue
          if (state !== prior?.state) {
            this.paneSignals.delete(ws.id)
            this.workspaceSignals.set(ws.id, { state, at: requested })
          }
        }
        if (!wsRes.truncated && !wsRes.statusTruncated) {
          for (const [id, signal] of this.workspaceSignals) {
            if (!seen.has(id) && signal.at < requested) {
              this.workspaceSignals.delete(id)
              this.paneSignals.delete(id)
            }
          }
        }
      } catch {
        // ignore
      }
    }

    this.acceptBotHistory(profileDb, botHistory, Date.now())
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

  private withAutomation(event: TokenEventRecord, automation: AutomationRun): TokenEventRecord {
    const bot = automation.botId && this.botsById.get(automation.botId)
    return {
      ...event, automation,
      ...(bot ? {
        entityKind: 'bot' as const, entityId: bot.id, entityName: bot.name,
        workspaceId: bot.folderWorkspaceId ? 'folder:' + bot.folderWorkspaceId : event.workspaceId
      } : {})
    }
  }

  private async loadOrcaJournalTurns(columns:Set<string>, refresh = false): Promise<{
    events: TokenEventRecord[]
    contentStats: Map<string, SessionContentStats>
    links: JournalLinks
  }> {
    const dbPath = path.join(this.orcaDataDir, 'agent-session-domain.db')
    const links = new JournalLinks()
    const rows = await readJournalTurns(dbPath,{ columns, cache:this.journalTurns, refresh })
    const ids = new Set(rows.map(row => row.session_id))
    const { contentStats, estOutPerTurnBySession } = await this.journalContent.read(dbPath, ids, refresh)

    const events: TokenEventRecord[] = []
    for (const row of rows) {
      let payload: {
        itemId?: string
        body?: {
          turnId?: string
          providerTurnId?: string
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
      const automation = parseAutomationRun(row.automation_json)
      const provider = row.provider || 'antigravity'
      const turn = (provider === 'codex' && row.codex_turn_id) || row.provider_turn_id || body.providerTurnId || body.turnId
      const link = links.link(provider, row, turn, automation)
      const used = body.contextUsage?.used
      if (!used) continue

      if (provider === 'codex' && used.kind === 'report') continue
      const wsId = row.workspace_id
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
        Number(row.updated_at) ||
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

      const event: TokenEventRecord = {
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
      }
      const estimate = automation ? this.withAutomation(event, automation) : event
      if (link) link.estimate = estimate
      events.push(estimate)
    }

    return { events, contentStats, links }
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

  private scanCodexJsonlFiles() {
    return this.scanFiles('codex',path.join(this.homeDir,'.codex','sessions'),4)
  }

  private scanClaudeJsonlFiles() {
    return this.scanFiles('claude',path.join(this.homeDir,'.claude','projects'),3)
  }

  private async scanFiles(kind:'codex'|'claude', dir:string, depth:number) {
    const files = await this.collectJsonlFiles(dir, depth)
    const bindings = new Map<string | null, ReturnType<TokenCollector['resolveEntity']>>()
    const events:TokenEventRecord[] = []
    const contentStats = new Map<string,SessionContentStats>()
    const cache = kind === 'codex' ? this.codexFileCache : this.claudeFileCache
    const keep = new Set(files.map(entry => entry.file))
    for (const file of cache.keys()) if (!keep.has(file)) cache.delete(file)
    for (const {file, stat} of files) {
      try {
        const parsed = await this.readUsageFile(kind,file,stat)
        for (const ev of parsed.events) {
          // A registry rename/move need not reparse gigabytes of transcripts.
          // Keep the original cwd only in the local cache, rebind once per cwd.
          const cwd = ev.originCwd ?? null
          let entity = bindings.get(cwd)
          if (!entity) {
            entity = this.resolveEntity({cwd})
            bindings.set(cwd,entity)
          }
          if (entity.id === ev.entityId && entity.kind === ev.entityKind &&
              entity.name === ev.entityName && entity.workspaceId === ev.workspaceId) events.push(ev)
          else events.push({...ev,entityKind:entity.kind,entityId:entity.id,entityName:entity.name,workspaceId:entity.workspaceId})
        }
        if (parsed.contentStats) contentStats.set(parsed.contentStats.sessionId,parsed.contentStats)
      } catch {
        // A provider may rotate or remove a file during the scan.
      }
    }
    return { events, contentStats }
  }

  private async readUsageFile(kind:'codex'|'claude', file:string, st:{size:number;ino:number;mtimeMs:number}) {
    const cache = kind === 'codex' ? this.codexFileCache : this.claudeFileCache
    const old = cache.get(file)
    if (old && old.ino === st.ino && old.size === st.size && old.mtimeMs === st.mtimeMs) {
      if (Date.now()-st.mtimeMs > 5*60_000) old.cursor = undefined
      return old
    }
    const pending = this.fileReads.get(file)
    if (pending) return pending
    const read = (async ():Promise<CachedFileEntry> => {
      const resume = old?.cursor && old.boundary && st.ino === old.ino && st.size > old.size &&
        await usageBoundary(file,old.size) === old.boundary ? old : undefined
      const parsed = kind === 'codex' ? await this.parseCodexJsonlFile(file,st.size,resume)
        : await this.parseClaudeJsonlFile(file,st.size,resume)
      const boundary = Date.now()-st.mtimeMs <= 5*60_000 ? await usageBoundary(file,st.size) : undefined
      const result = { ...parsed, size:st.size, ino:st.ino, mtimeMs:st.mtimeMs, boundary,
        cursor:boundary ? parsed.cursor : undefined }
      cache.set(file,result)
      return result
    })()
    this.fileReads.set(file,read)
    try { return await read } finally { this.fileReads.delete(file) }
  }

  private async parseCodexJsonlFile(filePath:string, size:number, resume?: CachedFileEntry) {
    const cursor = resume?.cursor?.kind === 'codex' ? resume.cursor : undefined
    let sessionId = cursor?.sessionId ?? path.basename(filePath,'.jsonl')
    let providerTurnId = cursor?.providerTurnId
    let settled = resume?.settled ?? false
    let cwd = cursor?.cwd ?? null
    let model = cursor?.model ?? 'codex'
    let prevTotal = cursor?.prevTotal ?? { input:0, cached:0, cacheWrite:0, output:0, reasoning:0, total:0 }
    let prevTs = cursor?.prevTs ?? null
    const callIdToTool = new Map(cursor?.toolNames)
    // Keep the original delta events immutable while the next sample is read.
    const events = resume?.events.slice() ?? []
    let latestTotals = resume?.latestTotals
    const base = resume?.contentStats
    let toolBytes = base?.toolBytes ?? 0
    let reasoningBytes = base?.reasoningBytes ?? 0
    let llmBytes = base?.llmBytes ?? 0
    let userBytes = base?.userBytes ?? 0
    let systemBytes = base?.systemBytes ?? 0
    let toolCallsCount = base?.toolCalls ?? 0
    const toolMap = new Map(base?.tools.map(t => [t.name, {calls:t.calls, bytes:t.bytes}]))

    let lineNumber = cursor?.line ?? 0
    for await (const line of usageLines(filePath,resume?.size ?? 0,size)) {
      const i = lineNumber++
      if (!line) continue
      const isMetaOrToken =
        line.includes('"token_count"') ||
        line.includes('"task_started"') ||
        line.includes('"task_complete"') ||
        line.includes('"turn_aborted"') ||
        line.includes('"session_meta"') ||
        line.includes('"turn_context"')
      const isContentItem =
        line.includes('"response_item"') ||
        line.includes('"compacted"') ||
        line.includes('"world_state"')
      if (!isMetaOrToken && !isContentItem) {
        continue
      }

      let obj: {
        timestamp?: string
        type?: string
        payload?: {
          id?: string
          turn_id?: string
          cwd?: string
          model?: string
          type?: string
          role?: string
          name?: string
          call_id?: string
          arguments?: unknown
          input?: unknown
          output?: unknown
          content?: unknown
          summary?: unknown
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
        providerTurnId = undefined
        settled = false
        if (obj.payload.id) sessionId = obj.payload.id
        if (obj.payload.cwd) cwd = obj.payload.cwd
        if (obj.payload.model) model = obj.payload.model
        continue
      }
      if (obj.type === 'event_msg' && ['task_started', 'task_complete', 'turn_aborted'].includes(obj.payload?.type || '')) {
        // Delayed accounting records after task_complete are not new work.
        if (obj.payload?.type !== 'task_started' && obj.payload?.turn_id && providerTurnId &&
            obj.payload.turn_id !== providerTurnId) continue
        settled = obj.payload?.type !== 'task_started'
        providerTurnId = obj.payload?.type === 'task_started' ? obj.payload.turn_id : undefined
        continue
      }
      if (obj.type === 'turn_context' && obj.payload) {
        settled = false
        providerTurnId = obj.payload.turn_id
        if (obj.payload.cwd) cwd = obj.payload.cwd
        if (obj.payload.model) model = obj.payload.model
        continue
      }
      if (obj.type === 'compacted' || obj.type === 'world_state') {
        systemBytes += Math.max(0, line.length - 80)
        continue
      }
      if (obj.type === 'response_item' && obj.payload) {
        const p = obj.payload
        const pType = p.type || ''
        if (pType === 'custom_tool_call' || pType === 'function_call' || pType === 'web_search_call') {
          const tName = p.name || (pType === 'web_search_call' ? 'web_search' : 'tool')
          const sz = Math.max(
            20,
            typeof p.arguments === 'string'
              ? p.arguments.length
              : typeof p.input === 'string'
                ? p.input.length
                : line.length
          )
          toolBytes += sz
          toolCallsCount += 1
          if (p.call_id) callIdToTool.set(p.call_id, tName)
          const cur = toolMap.get(tName) ?? { calls: 0, bytes: 0 }
          cur.calls += 1
          cur.bytes += sz
          toolMap.set(tName, cur)
        } else if (pType === 'custom_tool_call_output' || pType === 'function_call_output') {
          const tName = (p.call_id && callIdToTool.get(p.call_id)) || 'tool'
          const sz = Math.max(
            10,
            typeof p.output === 'string' ? p.output.length : Math.max(0, line.length - 120)
          )
          toolBytes += sz
          const cur = toolMap.get(tName) ?? { calls: 0, bytes: 0 }
          cur.bytes += sz
          toolMap.set(tName, cur)
        } else if (pType === 'reasoning') {
          reasoningBytes += Math.max(0, line.length - 100)
        } else if (pType === 'agent_message') {
          llmBytes += Math.max(0, line.length - 80)
        } else if (pType === 'additional_tools') {
          systemBytes += Math.max(0, line.length - 80)
        } else if (pType === 'message') {
          const sz = Math.max(0, line.length - 100)
          if (p.role === 'assistant') llmBytes += sz
          else if (p.role === 'user') userBytes += sz
          else systemBytes += sz
        }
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
        originCwd: cwd,
        providerTurnId,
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

    const contentStats: SessionContentStats | undefined =
      toolBytes + reasoningBytes + llmBytes + userBytes + systemBytes > 0
        ? {
            sessionId,
            toolBytes,
            reasoningBytes,
            llmBytes,
            userBytes,
            systemBytes,
            toolCalls: toolCallsCount,
            tools: Array.from(toolMap.entries()).map(([name, v]) => ({ name, calls: v.calls, bytes: v.bytes }))
          }
        : undefined

    const next: UsageCursor = { kind:'codex', line:lineNumber, sessionId, providerTurnId, cwd, model,
      prevTotal, prevTs, toolNames:callIdToTool }
    return { events, contentStats, latestTotals, cursor:next, settled }
  }

  private async parseClaudeJsonlFile(filePath:string, size:number, resume?: CachedFileEntry) {
    const cursor = resume?.cursor?.kind === 'claude' ? resume.cursor : undefined
    const sessionId = path.basename(filePath, '.jsonl')
    // A final assistant chunk can replace an earlier chunk across an append.
    const byMsgId = new Map<string,ClaudeMessageUsage>()
    for (const [id,entry] of cursor?.byMsgId ?? []) byMsgId.set(id,{...entry})
    let lastCwd = cursor?.cwd ?? null
    let lastModel = cursor?.model ?? 'claude'
    const toolUseIdToName = new Map(cursor?.toolNames)
    const seenToolUseIds = new Set(cursor?.seenToolUseIds)
    const base = resume?.contentStats
    let toolBytes = base?.toolBytes ?? 0
    let reasoningBytes = base?.reasoningBytes ?? 0
    let llmBytes = base?.llmBytes ?? 0
    let userBytes = base?.userBytes ?? 0
    let systemBytes = base?.systemBytes ?? 0
    let toolCallsCount = base?.toolCalls ?? 0
    const toolMap = new Map(base?.tools.map(t => [t.name, {calls:t.calls, bytes:t.bytes}]))

    let lineNumber = cursor?.line ?? 0
    for await (const line of usageLines(filePath,resume?.size ?? 0,size)) {
      const i = lineNumber++
      if (!line) continue
      if (!line.includes('"usage"') && !line.includes('"content"')) continue
      let obj: {
        sessionId?: string
        timestamp?: string
        type?: string
        cwd?: string
        message?: {
          id?: string
          role?: string
          model?: string
          content?:
            | string
            | Array<{
                type?: string
                id?: string
                name?: string
                tool_use_id?: string
                text?: string
                thinking?: string
                input?: unknown
                content?: unknown
              }>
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

      if (obj.cwd) lastCwd = obj.cwd

      // Track semantic content blocks (tool_use, tool_result, thinking, assistant text, user text, system)
      const msgRole = obj.message?.role || obj.type || ''
      const msgContent = obj.message?.content
      if (typeof msgContent === 'string' && msgContent.length > 0) {
        if (msgRole === 'user') userBytes += msgContent.length
        else if (msgRole === 'assistant') llmBytes += msgContent.length
        else systemBytes += msgContent.length
      } else if (Array.isArray(msgContent)) {
        for (const blk of msgContent) {
          const bType = blk?.type || ''
          if (bType === 'tool_use') {
            const tId = blk.id || `line-${i}`
            if (!seenToolUseIds.has(tId)) {
              seenToolUseIds.add(tId)
              const tName = blk.name || 'tool'
              const sz = Math.max(20, blk.input ? JSON.stringify(blk.input).length : 40)
              toolBytes += sz
              toolCallsCount += 1
              if (blk.id) toolUseIdToName.set(blk.id, tName)
              const cur = toolMap.get(tName) ?? { calls: 0, bytes: 0 }
              cur.calls += 1
              cur.bytes += sz
              toolMap.set(tName, cur)
            }
          } else if (bType === 'tool_result') {
            const tName = (blk.tool_use_id && toolUseIdToName.get(blk.tool_use_id)) || 'tool'
            const sz =
              typeof blk.content === 'string'
                ? blk.content.length
                : blk.content
                  ? JSON.stringify(blk.content).length
                  : 0
            if (sz > 0) {
              toolBytes += sz
              const cur = toolMap.get(tName) ?? { calls: 0, bytes: 0 }
              cur.bytes += sz
              toolMap.set(tName, cur)
            }
          } else if (bType === 'thinking') {
            reasoningBytes += (blk.thinking || blk.text || '').length
          } else if (bType === 'text') {
            const sz = (blk.text || '').length
            if (msgRole === 'assistant') llmBytes += sz
            else if (msgRole === 'user') userBytes += sz
            else systemBytes += sz
          }
        }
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
          providerTurnId: obj.message?.id,
          providerSessionId: obj.sessionId,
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
        originCwd: m.cwd,
        providerTurnId: m.providerTurnId,
        providerSessionId: m.providerSessionId,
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

    const contentStats: SessionContentStats | undefined =
      toolBytes + reasoningBytes + llmBytes + userBytes + systemBytes > 0
        ? {
            sessionId,
            toolBytes,
            reasoningBytes,
            llmBytes,
            userBytes,
            systemBytes,
            toolCalls: toolCallsCount,
            tools: Array.from(toolMap.entries()).map(([name, v]) => ({ name, calls: v.calls, bytes: v.bytes }))
          }
        : undefined

    const next: UsageCursor = { kind:'claude', line:lineNumber, model:lastModel, cwd:lastCwd,
      toolNames:toolUseIdToName, byMsgId, seenToolUseIds }
    return { events, contentStats, latestTotals, cursor:next }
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
      provider: string | null
      workspace_id: string | null
      turn_json: string | null
      out_chars: number | null
    }>(
      dbPath,
      `SELECT c.session_id,
              c.last_activity_at,
              json_extract(r.record_json,'$.provider') provider,
              json_extract(r.record_json,'$.location.workspaceId') workspace_id,
              (SELECT json_object('state',json_extract(i.payload_json,'$.body.state'),
                    'startedAt',json_extract(i.payload_json,'$.body.startedAt'),
                    'used',json_extract(i.payload_json,'$.body.contextUsage.used'))
               FROM journal_items i
               WHERE i.session_id = c.session_id AND i.kind = 'turn' AND json_valid(i.payload_json)
               ORDER BY i.rowid DESC LIMIT 1) AS turn_json,
              (SELECT SUM(COALESCE(length(json_extract(i.payload_json, '$.body.blocks')), 0)) FROM journal_items i
               WHERE i.session_id = c.session_id
                 AND i.kind = 'message' AND json_valid(i.payload_json)
                 AND json_extract(i.payload_json, '$.body.role') IN ('assistant', 'reasoning')) AS out_chars
       FROM journal_chat_state c
       LEFT JOIN agent_session_records r ON r.session_id = c.session_id AND json_valid(r.record_json)
       WHERE c.last_activity_at >= ${recentCutoff}
       ORDER BY c.last_activity_at DESC
       LIMIT 20`
    )

    for (const row of rows) {
      type TurnBody = {
        state?: string
        startedAt?: number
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
      let turnBody: TurnBody | null = null
      if (row.turn_json) {
        try {
          turnBody = JSON.parse(row.turn_json) as TurnBody
        } catch {
          // ignore
        }
      }

      const provider = row.provider || 'antigravity'
      const wsId = row.workspace_id ?? null
      const entity = this.resolveEntity({ workspaceId: wsId })
      const isRunning = turnBody?.state === 'running' || (!turnBody?.state && now - Number(row.last_activity_at) < 12_000)

      let contextTokens = 0
      const used = turnBody?.used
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
      const files = await this.collectJsonlFiles(cfg.dir, cfg.depth, hotCutoff)
      for (const {file,stat:st} of files) {
        try {
          const parsed = await this.readUsageFile(cfg.kind,file,st)
          if (parsed.contentStats) this.sessionContentStats.set(parsed.contentStats.sessionId,parsed.contentStats)
          const latest = parsed.latestTotals
          if (!latest) continue

          const entity = this.resolveEntity({ cwd: latest.cwd })
          const key = `${cfg.kind}:${latest.sessionId}`
          const vel = this.recordLiveObservation(key, now, latest.outputTokens)
          const isRunning = !parsed.settled && (now - st.mtimeMs < 15_000 || vel.outputTps > 0)
          if (parsed.settled) this.sessionObs.delete(key)

          this.activeSessions.set(key, {
            sessionId: latest.sessionId,
            entityKind: entity.kind,
            entityId: entity.id,
            entityName: entity.name,
            provider: latest.provider,
            model: latest.model,
            workspaceId: entity.workspaceId,
            startedAt: this.activeSessions.get(key)?.state === 'running' ? this.activeSessions.get(key)!.startedAt : latest.timestamp,
            updatedAt: vel.deltaOutputTokens > 0 ? now : st.mtimeMs,
            turnTokens: latest.totalTokens,
            state: isRunning ? 'running' : 'recent',
            liveSpeedTps: isRunning ? vel.outputTps : 0,
            liveOutputSpeedTps: isRunning ? vel.outputTps : 0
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

  private async collectJsonlFiles(
    dir: string,
    maxDepth: number,
    mtimeAfter = 0
  ) {
    const results: Array<{ file: string; stat: { ino: number; size: number; mtimeMs: number } }> = []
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
              results.push({ file: full, stat: st })
            }
          } catch {
            // ignore
          }
        }
      }
    }
    await walk(dir, maxDepth)
    return results.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
  }
}
