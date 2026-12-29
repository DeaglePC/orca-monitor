// Multi-machine aggregation ("All" view) for Pulse Monitor for Orca.
// Combines local live data + non-hidden remote peers (live or persisted cache)
// without double-counting and while preserving per-machine attribution.

import type {
  ActiveStreamItem,
  AllAggregationMeta,
  BotUsageRow,
  HeatmapDay,
  LiveTickPayload,
  MachineUsageRow,
  ModelUsageRow,
  PeerTokenSnapshot,
  PeerTokenTickResponse,
  ProjectUsageRow,
  RangePreset,
  SessionUsageRow,
  SourceCoverageItem,
  SpeedSample,
  TokenBreakdownSummary,
  TokenComposition,
  TokenSummary,
  ToolUsageItem,
  TrendBucket
} from './types'

export interface AggregatableSource {
  id: string
  name: string
  state: 'live' | 'cached' | 'offline'
  lastSyncedAt: number | null
  snapshot: PeerTokenSnapshot | null
}

export interface AggregatedTokenData {
  generatedAt: number
  availableAgents: string[]
  summary: TokenSummary
  previousSummary: TokenSummary | null
  focusDate: string | null
  focusSummary: TokenSummary | null
  sourceToday?: string
  sourceTimeZone?: string
  heatmapStart: string | null
  breakdown: TokenBreakdownSummary | null
  trends: TrendBucket[]
  heatmap: HeatmapDay[]
  speedSeries: SpeedSample[]
  bots: BotUsageRow[]
  projects: ProjectUsageRow[]
  models: ModelUsageRow[]
  machineUsage: MachineUsageRow[]
  sessions: SessionUsageRow[]
  activeStreams: ActiveStreamItem[]
  aggregation: AllAggregationMeta
}

function computeCacheHitRate(freshInput: number, cacheWrite: number, cacheRead: number): number {
  const denom = freshInput + cacheWrite + cacheRead
  return denom > 0 ? Math.min(1, Math.max(0, cacheRead / denom)) : 0
}

function emptySummary(): TokenSummary {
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

export function mergeTokenSummaries(
  entries: Array<{ summary: TokenSummary; isLive: boolean }>
): TokenSummary {
  const out = emptySummary()
  let hasSavings = false
  let savingsSum = 0
  let avgWeightedSum = 0
  let avgWeight = 0
  let liveSpeed = 0
  let liveOutputSpeed = 0
  let activeStreams = 0
  let peakSpeed = 0

  for (const { summary: s, isLive } of entries) {
    out.totalTokens += s.totalTokens || 0
    out.inputTokens += s.inputTokens || 0
    out.freshInputTokens += s.freshInputTokens || 0
    out.outputTokens += s.outputTokens || 0
    out.cacheReadTokens += s.cacheReadTokens || 0
    out.cacheWriteTokens += s.cacheWriteTokens || 0
    out.reasoningTokens += s.reasoningTokens || 0
    out.requests += s.requests || 0
    out.sessions += s.sessions || 0
    out.costUsd += s.costUsd || 0
    out.outputHasEstimate ||= Boolean(s.outputHasEstimate)
    if (Number.isFinite(s.cacheSavingsUsd)) {
      hasSavings = true
      savingsSum += s.cacheSavingsUsd!
    }
    if (s.avgSpeedTps > 0) {
      const w = Math.max(1, s.outputTokens || s.requests || 1)
      avgWeightedSum += s.avgSpeedTps * w
      avgWeight += w
    }
    if (s.peakSpeedTps > peakSpeed) peakSpeed = s.peakSpeedTps
    if (isLive) {
      liveSpeed += s.liveSpeedTps || 0
      liveOutputSpeed += s.liveOutputSpeedTps || 0
      activeStreams += s.activeStreams || 0
    }
  }

  if (hasSavings) out.cacheSavingsUsd = savingsSum
  out.cacheHitRate = computeCacheHitRate(out.freshInputTokens, out.cacheWriteTokens, out.cacheReadTokens)
  out.liveSpeedTps = Math.round(liveSpeed * 10) / 10
  out.liveOutputSpeedTps = Math.round(liveOutputSpeed * 10) / 10
  out.activeStreams = activeStreams
  out.avgSpeedTps = avgWeight > 0 ? Math.round((avgWeightedSum / avgWeight) * 10) / 10 : 0
  out.peakSpeedTps = Math.round(Math.max(peakSpeed, liveSpeed) * 10) / 10
  return out
}

function mergeCompositions(list: Array<TokenComposition | null | undefined>): TokenComposition | null {
  const valid = list.filter((c): c is TokenComposition => Boolean(c && c.totalAttributed > 0))
  if (!valid.length) return null
  const out: TokenComposition = {
    toolCalls: 0,
    reasoning: 0,
    llmOutput: 0,
    userPrompt: 0,
    systemContext: 0,
    totalAttributed: 0,
    toolCallCount: 0,
    estimated: false
  }
  for (const c of valid) {
    out.toolCalls += c.toolCalls || 0
    out.reasoning += c.reasoning || 0
    out.llmOutput += c.llmOutput || 0
    out.userPrompt += c.userPrompt || 0
    out.systemContext += c.systemContext || 0
    out.totalAttributed += c.totalAttributed || 0
    out.toolCallCount += c.toolCallCount || 0
    out.estimated ||= Boolean(c.estimated)
  }
  return out
}

function mergeBreakdowns(list: Array<TokenBreakdownSummary | null | undefined>): TokenBreakdownSummary | null {
  const valid = list.filter((b): b is TokenBreakdownSummary => Boolean(b))
  if (!valid.length) return null

  const composition = mergeCompositions(valid.map((b) => b.composition)) ?? {
    toolCalls: 0,
    reasoning: 0,
    llmOutput: 0,
    userPrompt: 0,
    systemContext: 0,
    totalAttributed: 0,
    toolCallCount: 0,
    estimated: true
  }

  const billing = { cacheRead: 0, freshInput: 0, output: 0, cacheWrite: 0 }
  const toolsMap = new Map<string, { name: string; calls: number; tokens: number }>()
  for (const b of valid) {
    billing.cacheRead += b.billing?.cacheRead || 0
    billing.freshInput += b.billing?.freshInput || 0
    billing.output += b.billing?.output || 0
    billing.cacheWrite += b.billing?.cacheWrite || 0
    for (const tool of b.topTools || []) {
      const cur = toolsMap.get(tool.name) ?? { name: tool.name, calls: 0, tokens: 0 }
      cur.calls += tool.calls || 0
      cur.tokens += tool.tokens || 0
      toolsMap.set(tool.name, cur)
    }
  }

  const totalToolTokens = Array.from(toolsMap.values()).reduce((sum, t) => sum + t.tokens, 0)
  const topTools: ToolUsageItem[] = Array.from(toolsMap.values())
    .sort((a, b) => b.tokens - a.tokens || b.calls - a.calls)
    .slice(0, 12)
    .map((t) => ({
      name: t.name,
      calls: t.calls,
      tokens: t.tokens,
      sharePercent: totalToolTokens > 0 ? Math.round((t.tokens / totalToolTokens) * 1000) / 10 : 0
    }))

  return { composition, billing, topTools }
}

function mergeTrends(sources: AggregatableSource[], range: RangePreset): TrendBucket[] {
  const hourly = range === 'today' || range === '24h'
  const buckets = new Map<
    string,
    {
      timestamp: number
      label: string
      date?: string
      tokens: number
      inputTokens: number
      outputTokens: number
      cacheReadTokens: number
      cacheWriteTokens: number
      requests: number
      costUsd: number
      speedWeighted: number
      speedWeight: number
    }
  >()

  for (const src of sources) {
    for (const b of src.snapshot?.trends || []) {
      const hourSlot = Math.floor(b.timestamp / 3_600_000) * 3_600_000
      const key = hourly ? String(hourSlot) : b.date || b.label || String(b.timestamp)
      let cur = buckets.get(key)
      if (!cur) {
        cur = {
          timestamp: hourly ? hourSlot : b.timestamp,
          label: b.label,
          date: b.date,
          tokens: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          requests: 0,
          costUsd: 0,
          speedWeighted: 0,
          speedWeight: 0
        }
        buckets.set(key, cur)
      } else if (!hourly && b.timestamp < cur.timestamp) {
        cur.timestamp = b.timestamp
      }
      cur.tokens += b.tokens || 0
      cur.inputTokens += b.inputTokens || 0
      cur.outputTokens += b.outputTokens || 0
      cur.cacheReadTokens += b.cacheReadTokens || 0
      cur.cacheWriteTokens += b.cacheWriteTokens || 0
      cur.requests += b.requests || 0
      cur.costUsd += b.costUsd || 0
      if (b.avgSpeedTps > 0) {
        const w = Math.max(1, b.outputTokens || b.requests || 1)
        cur.speedWeighted += b.avgSpeedTps * w
        cur.speedWeight += w
      }
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((b) => {
      const denom = Math.max(b.inputTokens, b.cacheReadTokens + b.cacheWriteTokens)
      return {
        timestamp: b.timestamp,
        label: b.label,
        ...(b.date ? { date: b.date } : {}),
        tokens: b.tokens,
        inputTokens: b.inputTokens,
        outputTokens: b.outputTokens,
        cacheReadTokens: b.cacheReadTokens,
        cacheWriteTokens: b.cacheWriteTokens,
        requests: b.requests,
        costUsd: b.costUsd,
        hitRate: denom > 0 ? Math.min(1, Math.max(0, b.cacheReadTokens / denom)) : 0,
        avgSpeedTps: b.speedWeight > 0 ? Math.round((b.speedWeighted / b.speedWeight) * 10) / 10 : 0
      }
    })
}

function mergeHeatmaps(sources: AggregatableSource[]): HeatmapDay[] {
  const byDay = new Map<
    string,
    { tokens: number; requests: number; costUsd: number; hitWeighted: number; hitWeight: number }
  >()
  for (const src of sources) {
    for (const day of src.snapshot?.heatmap || []) {
      if (!day.date) continue
      const cur = byDay.get(day.date) ?? { tokens: 0, requests: 0, costUsd: 0, hitWeighted: 0, hitWeight: 0 }
      cur.tokens += day.tokens || 0
      cur.requests += day.requests || 0
      cur.costUsd += day.costUsd || 0
      if (day.tokens > 0) {
        cur.hitWeighted += (day.hitRate || 0) * day.tokens
        cur.hitWeight += day.tokens
      }
      byDay.set(day.date, cur)
    }
  }
  return Array.from(byDay.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, d]) => ({
      date,
      tokens: d.tokens,
      requests: d.requests,
      costUsd: d.costUsd,
      hitRate: d.hitWeight > 0 ? Math.min(1, Math.max(0, d.hitWeighted / d.hitWeight)) : 0
    }))
}

function mergeSpeedSeries(sources: AggregatableSource[]): SpeedSample[] {
  const liveSources = sources.filter((s) => s.state === 'live' && s.snapshot?.speedSeries?.length)
  if (!liveSources.length) return []
  // Use local (or first live source) timestamps as the baseline timeline and add nearest remote sample within 6s
  const base = liveSources.find((s) => s.id === 'local') ?? liveSources[0]
  const baseSeries = base.snapshot!.speedSeries.slice(-60)
  const others = liveSources.filter((s) => s !== base)

  return baseSeries.map((pt) => {
    let totalTps = pt.totalTps || 0
    let outputTps = pt.outputTps || 0
    let activeStreams = pt.activeStreams || 0
    for (const other of others) {
      const series = other.snapshot!.speedSeries
      let best: SpeedSample | null = null
      let bestDiff = 6_000
      for (let i = series.length - 1; i >= 0; i--) {
        const diff = Math.abs(series[i].timestamp - pt.timestamp)
        if (diff <= bestDiff) {
          bestDiff = diff
          best = series[i]
        }
      }
      if (best) {
        totalTps += best.totalTps || 0
        outputTps += best.outputTps || 0
        activeStreams += best.activeStreams || 0
      }
    }
    return {
      timestamp: pt.timestamp,
      totalTps: Math.round(totalTps * 10) / 10,
      outputTps: Math.round(outputTps * 10) / 10,
      activeStreams
    }
  })
}

function mergeSparklines(list: number[][]): number[] {
  const maxLen = list.reduce((m, a) => Math.max(m, a?.length || 0), 0)
  if (!maxLen) return []
  const out = new Array<number>(maxLen).fill(0)
  for (const arr of list) {
    if (!arr || !arr.length) continue
    const offset = maxLen - arr.length
    for (let i = 0; i < arr.length; i++) {
      out[offset + i] += arr[i] || 0
    }
  }
  return out
}

function mergeProjects(sources: AggregatableSource[]): ProjectUsageRow[] {
  interface ProjectAcc {
    id: string
    name: string
    kind: 'git' | 'folder'
    path: string
    workspaceId: string | null
    sourceIds: string[]
    sourceNames: string[]
    allCached: boolean
    agents: Set<string>
    active: boolean
    liveSpeedTps: number
    liveOutputSpeedTps: number
    avgWeighted: number
    avgWeight: number
    peakSpeedTps: number
    totalTokens: number
    inputTokens: number
    freshInputTokens: number
    outputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
    reasoningTokens: number
    requests: number
    sessions: number
    costUsd: number
    lastActiveAt: number | null
    sparklines: number[][]
    outputEstimated: boolean
    compositions: Array<TokenComposition | null>
  }

  const byKey = new Map<string, ProjectAcc>()
  for (const src of sources) {
    const isLive = src.state === 'live'
    const isLocal = src.id === 'local'
    for (const p of src.snapshot?.projects || []) {
      const normName = (p.name || p.id).trim().toLowerCase()
      const key = `${p.kind}:${normName}`
      let acc = byKey.get(key)
      if (!acc) {
        acc = {
          id: `all-project:${key}`,
          name: p.name || p.id,
          kind: p.kind,
          path: isLocal ? p.path : p.path || '',
          workspaceId: isLocal ? p.workspaceId : null,
          sourceIds: [],
          sourceNames: [],
          allCached: true,
          agents: new Set<string>(),
          active: false,
          liveSpeedTps: 0,
          liveOutputSpeedTps: 0,
          avgWeighted: 0,
          avgWeight: 0,
          peakSpeedTps: 0,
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
          lastActiveAt: null,
          sparklines: [],
          outputEstimated: false,
          compositions: []
        }
        byKey.set(key, acc)
      }
      if (isLocal && p.workspaceId) {
        acc.workspaceId = p.workspaceId
        if (p.path) acc.path = p.path
      }
      if (!acc.sourceIds.includes(src.id)) {
        acc.sourceIds.push(src.id)
        acc.sourceNames.push(src.name)
      }
      if (isLive) acc.allCached = false
      for (const a of p.agents || []) acc.agents.add(a)
      if (isLive) {
        acc.active ||= Boolean(p.active)
        acc.liveSpeedTps += p.liveSpeedTps || 0
        acc.liveOutputSpeedTps += p.liveOutputSpeedTps || 0
      }
      if (p.avgSpeedTps > 0) {
        const w = Math.max(1, p.outputTokens || p.requests || 1)
        acc.avgWeighted += p.avgSpeedTps * w
        acc.avgWeight += w
      }
      acc.peakSpeedTps = Math.max(acc.peakSpeedTps, p.peakSpeedTps || 0)
      acc.totalTokens += p.totalTokens || 0
      acc.inputTokens += p.inputTokens || 0
      acc.freshInputTokens += p.freshInputTokens || 0
      acc.outputTokens += p.outputTokens || 0
      acc.cacheReadTokens += p.cacheReadTokens || 0
      acc.cacheWriteTokens += p.cacheWriteTokens || 0
      acc.reasoningTokens += p.reasoningTokens || 0
      acc.requests += p.requests || 0
      acc.sessions += p.sessions || 0
      acc.costUsd += p.costUsd || 0
      if (p.lastActiveAt && (!acc.lastActiveAt || p.lastActiveAt > acc.lastActiveAt)) {
        acc.lastActiveAt = p.lastActiveAt
      }
      if (Array.isArray(p.sparkline) && p.sparkline.length) acc.sparklines.push(p.sparkline)
      acc.outputEstimated ||= Boolean(p.outputEstimated)
      if (p.composition) acc.compositions.push(p.composition)
    }
  }

  return Array.from(byKey.values())
    .map((acc): ProjectUsageRow => ({
      id: acc.id,
      name: acc.name,
      kind: acc.kind,
      path: acc.path,
      hostId: acc.sourceNames.join(' · '),
      workspaceId: acc.workspaceId,
      agents: Array.from(acc.agents),
      active: acc.active,
      liveSpeedTps: Math.round(acc.liveSpeedTps * 10) / 10,
      liveOutputSpeedTps: Math.round(acc.liveOutputSpeedTps * 10) / 10,
      avgSpeedTps: acc.avgWeight > 0 ? Math.round((acc.avgWeighted / acc.avgWeight) * 10) / 10 : 0,
      peakSpeedTps: Math.round(Math.max(acc.peakSpeedTps, acc.liveSpeedTps) * 10) / 10,
      totalTokens: acc.totalTokens,
      inputTokens: acc.inputTokens,
      freshInputTokens: acc.freshInputTokens,
      outputTokens: acc.outputTokens,
      cacheReadTokens: acc.cacheReadTokens,
      cacheWriteTokens: acc.cacheWriteTokens,
      reasoningTokens: acc.reasoningTokens,
      requests: acc.requests,
      sessions: acc.sessions,
      costUsd: acc.costUsd,
      cacheHitRate: computeCacheHitRate(acc.freshInputTokens, acc.cacheWriteTokens, acc.cacheReadTokens),
      lastActiveAt: acc.lastActiveAt,
      sparkline: mergeSparklines(acc.sparklines),
      outputEstimated: acc.outputEstimated,
      composition: mergeCompositions(acc.compositions),
      sourceId: acc.sourceIds.includes('local') ? 'local' : acc.sourceIds[0],
      sourceName: acc.sourceNames.join(' · '),
      sourceNames: acc.sourceNames,
      sourceCached: acc.allCached
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens)
}

function mergeModels(sources: AggregatableSource[]): ModelUsageRow[] {
  const byKey = new Map<
    string,
    ModelUsageRow & { avgWeighted: number; avgWeight: number }
  >()

  for (const src of sources) {
    const isLive = src.state === 'live'
    for (const m of src.snapshot?.models || []) {
      const key = `${(m.provider || '').toLowerCase()}::${(m.model || '').toLowerCase()}`
      let acc = byKey.get(key)
      if (!acc) {
        acc = {
          model: m.model,
          provider: m.provider,
          totalTokens: 0,
          inputTokens: 0,
          freshInputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          reasoningTokens: 0,
          requests: 0,
          costUsd: 0,
          cacheHitRate: 0,
          liveSpeedTps: 0,
          avgSpeedTps: 0,
          avgWeighted: 0,
          avgWeight: 0
        }
        byKey.set(key, acc)
      }
      acc.totalTokens += m.totalTokens || 0
      acc.inputTokens += m.inputTokens || 0
      acc.freshInputTokens += m.freshInputTokens || 0
      acc.outputTokens += m.outputTokens || 0
      acc.cacheReadTokens += m.cacheReadTokens || 0
      acc.cacheWriteTokens += m.cacheWriteTokens || 0
      acc.reasoningTokens += m.reasoningTokens || 0
      acc.requests += m.requests || 0
      acc.costUsd += m.costUsd || 0
      if (isLive) acc.liveSpeedTps += m.liveSpeedTps || 0
      if (m.avgSpeedTps > 0) {
        const w = Math.max(1, m.outputTokens || m.requests || 1)
        acc.avgWeighted += m.avgSpeedTps * w
        acc.avgWeight += w
      }
    }
  }

  return Array.from(byKey.values())
    .map(({ avgWeighted, avgWeight, ...m }): ModelUsageRow => ({
      ...m,
      liveSpeedTps: Math.round(m.liveSpeedTps * 10) / 10,
      avgSpeedTps: avgWeight > 0 ? Math.round((avgWeighted / avgWeight) * 10) / 10 : 0,
      cacheHitRate: computeCacheHitRate(m.freshInputTokens, m.cacheWriteTokens, m.cacheReadTokens)
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens)
}

export function aggregateAllSources(
  sourcesInput: AggregatableSource[],
  range: RangePreset,
  focusDate: string | null = null
): AggregatedTokenData {
  // Deduplicate sources by id so no machine is ever counted twice
  const seen = new Set<string>()
  const sources: AggregatableSource[] = []
  for (const s of sourcesInput) {
    if (!s.id || seen.has(s.id)) continue
    seen.add(s.id)
    sources.push(s)
  }

  const included = sources.filter((s) => s.snapshot !== null)
  const coverageSources: SourceCoverageItem[] = sources.map((s) => ({
    id: s.id,
    name: s.name,
    state: s.snapshot ? s.state : 'offline',
    lastSyncedAt: s.lastSyncedAt
  }))
  const liveSources = coverageSources.filter((s) => s.state === 'live').length
  const cachedSources = coverageSources.filter((s) => s.state === 'cached').length
  const offlineSources = coverageSources.filter((s) => s.state === 'offline').length

  const summary = mergeTokenSummaries(
    included.map((s) => ({ summary: s.snapshot!.summary, isLive: s.state === 'live' }))
  )

  const prevList = included
    .filter((s) => s.snapshot?.previousSummary)
    .map((s) => ({ summary: s.snapshot!.previousSummary!, isLive: false }))
  const previousSummary = prevList.length ? mergeTokenSummaries(prevList) : null

  const focusList = focusDate
    ? included
        .filter((s) => s.snapshot?.focusDate === focusDate && s.snapshot?.focusSummary)
        .map((s) => ({ summary: s.snapshot!.focusSummary!, isLive: false }))
    : []
  const focusSummary = focusList.length ? mergeTokenSummaries(focusList) : null

  const availableAgentsSet = new Set<string>()
  let earliestHeatmapStart: string | null = null
  for (const s of included) {
    for (const a of s.snapshot!.availableAgents || []) availableAgentsSet.add(a)
    const hs = s.snapshot!.heatmapStart
    if (hs && (!earliestHeatmapStart || hs < earliestHeatmapStart)) earliestHeatmapStart = hs
  }

  // Bots keep per-machine attribution (prefixed ID prevents collisions & resolves avatars per machine)
  const bots: BotUsageRow[] = []
  for (const s of included) {
    const isLive = s.state === 'live'
    const isLocal = s.id === 'local'
    for (const b of s.snapshot!.bots || []) {
      bots.push({
        ...b,
        id: `${s.id}::${b.id}`,
        hostId: s.name,
        workspaceId: isLocal ? b.workspaceId : null,
        active: isLive ? Boolean(b.active) : false,
        liveSpeedTps: isLive ? b.liveSpeedTps || 0 : 0,
        liveOutputSpeedTps: isLive ? b.liveOutputSpeedTps || 0 : 0,
        sourceId: s.id,
        sourceName: s.name,
        sourceCached: !isLive
      })
    }
  }
  bots.sort((a, b) => b.totalTokens - a.totalTokens)

  // Sessions concatenate across sources with clear machine attribution and local-only workspace navigation
  const sessions: SessionUsageRow[] = []
  if (focusDate) {
    for (const s of included) {
      if (s.snapshot!.focusDate && s.snapshot!.focusDate !== focusDate) continue
      const isLocal = s.id === 'local'
      const isLive = s.state === 'live'
      for (const row of s.snapshot!.sessions || []) {
        sessions.push({
          ...row,
          id: `${s.id}::${row.id}`,
          entityId: row.entityKind === 'bot' ? `${s.id}::${row.entityId}` : row.entityId,
          workspaceId: isLocal ? row.workspaceId : null,
          sourceId: s.id,
          sourceName: s.name,
          sourceCached: !isLive
        })
      }
    }
    sessions.sort((a, b) => b.totalTokens - a.totalTokens || b.lastActiveAt - a.lastActiveAt)
  }

  // Active streams come strictly from currently live sources
  const activeStreams: ActiveStreamItem[] = []
  for (const s of included) {
    if (s.state !== 'live') continue
    const isLocal = s.id === 'local'
    for (const st of s.snapshot!.activeStreams || []) {
      activeStreams.push({
        ...st,
        id: `${s.id}::${st.id}`,
        entityId: st.entityKind === 'bot' ? `${s.id}::${st.entityId}` : st.entityId,
        workspaceId: isLocal ? st.workspaceId : null,
        sourceId: s.id,
        sourceName: s.name
      })
    }
  }
  activeStreams.sort((a, b) => (b.liveSpeedTps || 0) - (a.liveSpeedTps || 0))

  // Per-machine summary rows for the "Machines" ranking tab in All mode
  const machineUsage: MachineUsageRow[] = sources.map((s): MachineUsageRow => {
    const snap = s.snapshot
    const isLive = s.state === 'live' && snap !== null
    const kind: 'local' | 'lan-http' = s.id === 'local' ? 'local' : 'lan-http'
    if (!snap) {
      return {
        id: s.id,
        name: s.name,
        kind,
        state: 'offline',
        lastSyncedAt: s.lastSyncedAt,
        active: false,
        liveSpeedTps: 0,
        liveOutputSpeedTps: 0,
        avgSpeedTps: 0,
        peakSpeedTps: 0,
        activeStreams: 0,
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
        botCount: 0,
        projectCount: 0,
        topModel: null,
        topProvider: null,
        agents: [],
        lastActiveAt: s.lastSyncedAt,
        sparkline: [],
        outputEstimated: false
      }
    }

    const useFocus = Boolean(focusDate)
    const matchingFocus = useFocus && snap.focusDate === focusDate
    const sum = useFocus
      ? matchingFocus && snap.focusSummary
        ? snap.focusSummary
        : emptySummary()
      : snap.summary

    let topModelRow: ModelUsageRow | null = null
    for (const m of snap.models || []) {
      if (!topModelRow || (m.totalTokens || 0) > (topModelRow.totalTokens || 0)) {
        topModelRow = m
      }
    }

    let lastActiveAt: number | null = null
    for (const b of snap.bots || []) {
      if (b.lastActiveAt && (!lastActiveAt || b.lastActiveAt > lastActiveAt)) lastActiveAt = b.lastActiveAt
    }
    for (const p of snap.projects || []) {
      if (p.lastActiveAt && (!lastActiveAt || p.lastActiveAt > lastActiveAt)) lastActiveAt = p.lastActiveAt
    }
    if (!lastActiveAt) lastActiveAt = s.lastSyncedAt

    const liveSpeedTps = isLive && !useFocus ? Math.round((snap.summary.liveSpeedTps || 0) * 10) / 10 : 0
    const liveOutputSpeedTps = isLive && !useFocus ? Math.round((snap.summary.liveOutputSpeedTps || 0) * 10) / 10 : 0
    const activeStreams = isLive && !useFocus ? snap.summary.activeStreams || 0 : 0
    const active = isLive && !useFocus && (activeStreams > 0 || liveSpeedTps > 0)
    const sparkline = isLive && !useFocus
      ? (snap.speedSeries || []).slice(-12).map((pt) => pt.totalTps || 0)
      : []

    return {
      id: s.id,
      name: s.name,
      kind,
      state: s.state,
      lastSyncedAt: s.lastSyncedAt,
      active,
      liveSpeedTps,
      liveOutputSpeedTps,
      avgSpeedTps: sum.avgSpeedTps || 0,
      peakSpeedTps: Math.max(sum.peakSpeedTps || 0, liveSpeedTps),
      activeStreams,
      totalTokens: sum.totalTokens || 0,
      inputTokens: sum.inputTokens || 0,
      freshInputTokens: sum.freshInputTokens || 0,
      outputTokens: sum.outputTokens || 0,
      cacheReadTokens: sum.cacheReadTokens || 0,
      cacheWriteTokens: sum.cacheWriteTokens || 0,
      reasoningTokens: sum.reasoningTokens || 0,
      requests: sum.requests || 0,
      sessions: sum.sessions || 0,
      costUsd: sum.costUsd || 0,
      cacheHitRate: computeCacheHitRate(sum.freshInputTokens || 0, sum.cacheWriteTokens || 0, sum.cacheReadTokens || 0),
      botCount: (snap.bots || []).length,
      projectCount: (snap.projects || []).length,
      topModel: topModelRow?.model ?? null,
      topProvider: topModelRow?.provider ?? null,
      agents: Array.isArray(snap.availableAgents) ? snap.availableAgents.slice() : [],
      lastActiveAt,
      sparkline,
      outputEstimated: Boolean(sum.outputHasEstimate)
    }
  })
  machineUsage.sort((a, b) =>
    b.totalTokens - a.totalTokens ||
    (b.state === 'live' ? 1 : 0) - (a.state === 'live' ? 1 : 0) ||
    a.name.localeCompare(b.name)
  )

  const localSource = included.find((s) => s.id === 'local') ?? included[0]

  return {
    generatedAt: Date.now(),
    availableAgents: Array.from(availableAgentsSet).sort(),
    summary,
    previousSummary,
    focusDate: focusDate && focusList.length ? focusDate : focusDate && sessions.length ? focusDate : null,
    focusSummary,
    sourceToday: localSource?.snapshot?.sourceToday,
    sourceTimeZone: localSource?.snapshot?.sourceTimeZone,
    heatmapStart: earliestHeatmapStart,
    breakdown: mergeBreakdowns(included.map((s) => s.snapshot!.breakdown)),
    trends: mergeTrends(included, range),
    heatmap: mergeHeatmaps(included),
    speedSeries: mergeSpeedSeries(included),
    bots,
    projects: mergeProjects(included),
    models: mergeModels(included),
    machineUsage,
    sessions,
    activeStreams,
    aggregation: {
      totalSources: coverageSources.length,
      includedSources: included.length,
      liveSources,
      cachedSources,
      offlineSources,
      sources: coverageSources
    }
  }
}

export function mergeLiveTicks(
  ticks: Array<{ sourceId: string; sourceName: string; tick: PeerTokenTickResponse }>
): {
  summary: LiveTickPayload['summary']
  speedPoint: SpeedSample
  activeStreams: ActiveStreamItem[]
  botLive: LiveTickPayload['botLive']
  projectLive: LiveTickPayload['projectLive']
  modelLive: NonNullable<LiveTickPayload['modelLive']>
  machineLive: NonNullable<LiveTickPayload['machineLive']>
} {
  let liveSpeedTps = 0
  let liveOutputSpeedTps = 0
  let activeStreamsCount = 0
  let totalTokens = 0
  let costUsd = 0
  let requests = 0
  let peakSpeedTps = 0
  let avgWeighted = 0
  let avgWeight = 0
  let hitWeighted = 0
  let hitWeight = 0

  const activeStreams: ActiveStreamItem[] = []
  const botLive: LiveTickPayload['botLive'] = []
  const machineLive: NonNullable<LiveTickPayload['machineLive']> = []
  const modelMap = new Map<string, { provider: string; model: string; liveSpeedTps: number }>()

  for (const { sourceId, sourceName, tick } of ticks) {
    const s = tick.summary
    machineLive.push({
      id: sourceId,
      active: (s.activeStreams || 0) > 0 || (s.liveSpeedTps || 0) > 0,
      liveSpeedTps: Math.round((s.liveSpeedTps || 0) * 10) / 10,
      liveOutputSpeedTps: Math.round((s.liveOutputSpeedTps || 0) * 10) / 10,
      totalTokens: s.totalTokens || 0
    })
    liveSpeedTps += s.liveSpeedTps || 0
    liveOutputSpeedTps += s.liveOutputSpeedTps || 0
    activeStreamsCount += s.activeStreams || 0
    totalTokens += s.totalTokens || 0
    costUsd += s.costUsd || 0
    requests += s.requests || 0
    peakSpeedTps = Math.max(peakSpeedTps, s.peakSpeedTps || 0)
    if (s.avgSpeedTps > 0) {
      const w = Math.max(1, s.requests || 1)
      avgWeighted += s.avgSpeedTps * w
      avgWeight += w
    }
    if (s.totalTokens > 0) {
      hitWeighted += (s.cacheHitRate || 0) * s.totalTokens
      hitWeight += s.totalTokens
    }

    for (const st of tick.activeStreams || []) {
      activeStreams.push({
        ...st,
        id: `${sourceId}::${st.id}`,
        entityId: st.entityKind === 'bot' ? `${sourceId}::${st.entityId}` : st.entityId,
        workspaceId: sourceId === 'local' ? st.workspaceId : null,
        sourceId,
        sourceName
      })
    }

    for (const b of tick.botLive || []) {
      botLive.push({
        ...b,
        id: `${sourceId}::${b.id}`
      })
    }

    for (const m of tick.modelLive || []) {
      const key = `${(m.provider || '').toLowerCase()}::${(m.model || '').toLowerCase()}`
      const cur = modelMap.get(key) ?? { provider: m.provider, model: m.model, liveSpeedTps: 0 }
      cur.liveSpeedTps = Math.round((cur.liveSpeedTps + (m.liveSpeedTps || 0)) * 10) / 10
      modelMap.set(key, cur)
    }
  }

  const now = Date.now()
  const roundedLive = Math.round(liveSpeedTps * 10) / 10
  const roundedOut = Math.round(liveOutputSpeedTps * 10) / 10

  return {
    summary: {
      totalTokens,
      liveSpeedTps: roundedLive,
      liveOutputSpeedTps: roundedOut,
      avgSpeedTps: avgWeight > 0 ? Math.round((avgWeighted / avgWeight) * 10) / 10 : 0,
      peakSpeedTps: Math.round(Math.max(peakSpeedTps, roundedLive) * 10) / 10,
      activeStreams: activeStreamsCount,
      costUsd,
      requests,
      cacheHitRate: hitWeight > 0 ? Math.min(1, Math.max(0, hitWeighted / hitWeight)) : 0
    },
    speedPoint: {
      timestamp: now,
      totalTps: roundedLive,
      outputTps: roundedOut,
      activeStreams: activeStreamsCount
    },
    activeStreams: activeStreams.sort((a, b) => (b.liveSpeedTps || 0) - (a.liveSpeedTps || 0)),
    botLive,
    projectLive: [],
    modelLive: Array.from(modelMap.values()),
    machineLive
  }
}
