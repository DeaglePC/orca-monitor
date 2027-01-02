// Shared telemetry types for Pulse Monitor for Orca (worker & UI).

export type RangePreset = 'today' | '24h' | '7d' | '14d' | '30d' | 'all'
export type UsageMetric = 'tokens' | 'speed' | 'cost' | 'requests' | 'hitRate'
export type CurrencyCode = 'USD' | 'CNY'
export type UiLanguage = 'auto' | 'en' | 'zh-CN' | 'zh-TW' | 'ja' | 'ko' | 'de' | 'fr' | 'es' | 'zh'

export interface TokenSummary {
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
  /** Estimated discount on cache reads at each model's normal input rate, excluding cache writes. */
  cacheSavingsUsd?: number
  cacheHitRate: number // 0..1
  liveSpeedTps: number // tokens/sec right now across all active streams
  liveOutputSpeedTps: number
  avgSpeedTps: number // average tokens/sec across completed turns in range
  peakSpeedTps: number
  activeStreams: number
  outputHasEstimate: boolean
}

export interface TokenComposition {
  toolCalls: number // Tool call arguments + tool execution results
  reasoning: number // Chain-of-thought / reasoning tokens
  llmOutput: number // Direct assistant text responses
  userPrompt: number // User prompts & pasted context
  systemContext: number // System prompts, skills, developer instructions & tool schemas
  totalAttributed: number
  toolCallCount: number
  estimated: boolean
}

export interface ToolUsageItem {
  name: string
  calls: number
  tokens: number
  sharePercent: number // 0..100 share among all tool tokens
}

export interface TokenBreakdownSummary {
  composition: TokenComposition
  billing: {
    cacheRead: number
    freshInput: number
    output: number
    cacheWrite: number
  }
  topTools: ToolUsageItem[]
}

/** A subset of the existing usage totals, grouped by task and trigger. */
export interface AutomationUsageRow {
  id: string
  name: string
  trigger: 'scheduled' | 'manual' | 'other'
  runs: number
  totalTokens: number
  requests: number
  costUsd: number
  lastActiveAt?: number
}

export type BotState = 'running' | 'waiting' | 'paused' | 'idle' | 'failed' | 'unknown'
export interface BotSignal {
  state: BotState
  since: number | null
  lastActivityAt: number | null
  lastOutcome: 'success' | 'failure' | 'interrupted' | null
  openChats: number
}

export type RunState = 'completed' | 'failed' | 'skipped' | 'cancelled' | 'pending' | 'running' | 'unknown'
export type RunCounts = Record<RunState, number>

/** Run log and token attribution have different coverage. Do not add their counts together. */
export interface TaskSummary {
  id: string
  name: string
  botId: string
  botName: string
  enabled: boolean | null
  nextRunAt: number | null
  lastActiveAt: number | null
  totalTokens: number
  costUsd: number
  requests: number
  attributed: Record<AutomationUsageRow['trigger'], number>
  counts: RunCounts | null
  recent: Array<{ time: number; state: RunState; trigger: AutomationUsageRow['trigger'] }>
}

export interface CostChange {
  id: string
  name: string
  current: number
  previous: number
}

export interface CostComparison {
  previousCostUsd: number
  currentCostUsd: number
  bots: CostChange[]
  projects: CostChange[]
  models: CostChange[]
}

export interface BotUsageRow {
  automations?: AutomationUsageRow[]
  /** Local health signals never go to the LAN endpoint. */
  signal?: BotSignal
  id: string
  name: string
  agent: string
  model: string | null
  hostId: string
  workspaceId: string | null
  paused: boolean
  active: boolean
  liveSpeedTps: number
  liveOutputSpeedTps: number
  avgSpeedTps: number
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
  cacheHitRate: number
  lastActiveAt: number | null
  sparkline: number[]
  outputEstimated: boolean
  composition: TokenComposition | null
}

export interface ProjectUsageRow {
  id: string
  name: string
  kind: 'git' | 'folder'
  path: string
  hostId: string
  workspaceId: string | null
  agents: string[]
  active: boolean
  liveSpeedTps: number
  liveOutputSpeedTps: number
  avgSpeedTps: number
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
  cacheHitRate: number
  lastActiveAt: number | null
  sparkline: number[]
  outputEstimated: boolean
  composition: TokenComposition | null
}

export interface ModelUsageRow {
  model: string
  provider: string
  totalTokens: number
  inputTokens: number
  freshInputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  requests: number
  costUsd: number
  cacheHitRate: number
  liveSpeedTps: number
  avgSpeedTps: number
}

export interface ActiveStreamItem {
  id: string
  entityKind: 'bot' | 'project'
  entityId: string
  entityName: string
  agent: string
  model: string | null
  liveSpeedTps: number
  liveOutputSpeedTps: number
  turnTokens: number
  elapsedSec: number
  startedAt: number
  updatedAt: number
  state: 'running' | 'recent'
  workspaceId: string | null
}

export interface TrendBucket {
  timestamp: number
  label: string
  /** Source machine's calendar day. Omitted for buckets spanning multiple dates. */
  date?: string
  tokens: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  requests: number
  costUsd: number
  hitRate: number
  avgSpeedTps: number
}

export interface HeatmapDay {
  date: string // YYYY-MM-DD
  tokens: number
  requests: number
  costUsd: number
  hitRate: number
}

/** Usage on a selected day. Never includes user messages, titles, tool arguments or results. */
export interface SessionUsageRow {
  automations?: AutomationUsageRow[]
  /** Only present on sessions shared by several owners. Drill into a Bot
   * without counting the other participants' usage or exposing run IDs. */
  botShares?: SessionUsageRow[]
  id: string
  sessionId: string | null
  workspaceId: string | null
  entityKind: 'bot' | 'project'
  entityId: string
  entityName: string
  provider: string
  model: string // Highest-token model on the selected day
  totalTokens: number
  costUsd: number
  requests: number
  firstActiveAt: number
  lastActiveAt: number
  tools: string[] // Session-wide tool names, ordered by payload size
}

/** Fields are optional for LAN compatibility with pre-drilldown clients. */
interface UsageContext {
  /** Calendar date and IANA time zone used by the source, which may differ from the viewer's. */
  sourceToday?: string
  sourceTimeZone?: string
  heatmapStart?: string | null
  focusDate?: string | null
  focusSummary?: TokenSummary | null
  previousSummary?: TokenSummary | null
  sessions?: SessionUsageRow[]
  costComparison?: CostComparison | null
}

export interface SpeedSample {
  timestamp: number
  totalTps: number
  outputTps: number
  activeStreams: number
}

export interface DiskVolume {
  mountPoint: string
  filesystem: string
  totalBytes: number
  usedBytes: number
  availableBytes: number
  usagePercent: number
}

export interface WorktreeResourceItem {
  worktreeId: string
  name: string
  repoName: string
  cpuPercent: number
  memoryBytes: number
  sessionsCount: number
}

export interface MachineHistory {
  timestamps: number[]
  cpu: number[]
  mem: number[]
  netRx: number[]
  netTx: number[]
  diskIo: number[]
}

export type MachineKind = 'local' | 'ssh' | 'wsl' | 'environment' | 'paired' | 'custom'
export type MachineStatus = 'online' | 'degraded' | 'offline' | 'paired-only'

export type HiddenMachine = {
  id: string
  name: string
  kind: Exclude<MachineKind, 'local' | 'custom'>
}

export interface MachineMetrics {
  viaTunnel?: boolean
  id: string
  name: string
  kind: MachineKind
  status: MachineStatus
  platform: string
  arch: string
  cpuModel: string
  cpuCores: number
  uptimeSec: number | null
  ipAddress: string | null
  lastSeenAt: number
  collectedAt: number
  probeTarget: string | null
  probeMode: 'local' | 'ssh' | 'wsl' | 'http' | 'orca-env' | 'none'
  probeNote: string | null
  cpu: {
    usagePercent: number
    userPercent: number
    sysPercent: number
    loadAvg: [number, number, number]
    orcaCpuPercent: number | null
  }
  memory: {
    totalBytes: number
    usedBytes: number
    availableBytes: number
    usagePercent: number
    swapUsedBytes: number
    orcaMemoryBytes: number | null
  }
  network: {
    interfaceName: string
    rxBytesPerSec: number
    txBytesPerSec: number
    totalRxBytes: number
    totalTxBytes: number
  }
  disk: {
    mountPoint: string
    totalBytes: number
    usedBytes: number
    availableBytes: number
    usagePercent: number
    readBytesPerSec: number
    writeBytesPerSec: number
    ioTotalBytesPerSec: number
    iops: number
    volumes: DiskVolume[]
  }
  orca: {
    appMainMemBytes: number | null
    appRendererMemBytes: number | null
    appOtherMemBytes: number | null
    appTotalMemBytes: number | null
    appCpuPercent: number | null
    activeAgents: number
    worktreeCount: number
    topWorktrees: WorktreeResourceItem[]
  }
  history: MachineHistory
  customConfigId?: string | null
}

export interface CustomMachineConfig {
  id: string
  name: string
  mode: 'ssh' | 'http'
  target: string // ssh target e.g. user@host or ssh alias; or http://ip:port/telemetry
  token?: string
  signed?: boolean
  linkedDeviceId?: string | null
}

export interface LanCandidate {
  name: string
  target: string
  linkedDeviceId?: string
}

export interface LanPairingRequest {
  action: 'state' | 'open' | 'close' | 'approve' | 'deny' | 'revoke' | 'find' | 'connect' | 'poll' | 'cancel'
  id?: string
  target?: string
  alias?: string
  linkedDeviceId?: string
}

export interface LanViewer {
  id: string
  name: string
  code: string
}

export interface LanPairingState {
  openUntil: number
  pending: LanViewer[]
  approved: LanViewer[]
  candidates?: LanCandidate[]
  code?: string
  status?: 'waiting' | 'connected' | 'denied'
  error?: 'disabled' | 'unavailable' | 'expired' | 'keychain' | 'conflict' | 'unreachable' | 'discovery'
}

export interface FleetSummary {
  totalMachines: number
  onlineMachines: number
  fullMetricsMachines: number
  pairedOnlyMachines: number
  totalCpuCores: number
  avgCpuPercent: number
  totalMemBytes: number
  usedMemBytes: number
  memPercent: number
  totalDiskBytes: number
  usedDiskBytes: number
  diskPercent: number
  totalNetRxBps: number
  totalNetTxBps: number
}

export interface MonitorSettingsSnapshot {
  language: UiLanguage
  refreshIntervalSec: number
  currency: CurrencyCode
  remoteProbeEnabled: boolean
  remoteProbeTimeoutSec: number
  enablePeerTelemetryServer: boolean
  peerTelemetryLoopbackOnly: boolean
  peerTelemetryPort: number
  peerTelemetryToken: string | null
  peerTelemetryReady: boolean
  peerTelemetryError: string | null
}

export interface TokenSourceInfo {
  id: string // 'local' or remote machine id (e.g. 'paired:...', 'custom:...', 'env:...')
  name: string
  kind: 'local' | 'lan-http'
  status: 'online' | 'offline' | 'unknown'
  endpoint: string | null
  hostname: string | null
}

export interface PeerTokenSnapshot extends UsageContext {
  schemaVersion: 1
  generatedAt: number
  hostname: string
  range: RangePreset
  agentFilter: string
  availableAgents: string[]
  summary: TokenSummary
  breakdown?: TokenBreakdownSummary | null
  trends: TrendBucket[]
  heatmap: HeatmapDay[]
  speedSeries: SpeedSample[]
  bots: BotUsageRow[]
  projects: ProjectUsageRow[]
  models: ModelUsageRow[]
  activeStreams: ActiveStreamItem[]
}

export interface PeerTokenTickResponse {
  schemaVersion: 1
  generatedAt: number
  hostname: string
  summary: LiveTickPayload['summary']
  speedPoint: SpeedSample
  activeStreams: ActiveStreamItem[]
  botLive: LiveTickPayload['botLive']
  projectLive: LiveTickPayload['projectLive']
  modelLive?: LiveTickPayload['modelLive']
}

export interface BudgetSnapshot {
  dailyCostUsd: number
  monthlyCostUsd: number
  dailyTokens: number
  monthlyTokens: number
  dailyCostLimitUsd: number
  monthlyCostLimitUsd: number
  dailyTokenLimit: number
  monthlyTokenLimit: number
}

export interface DashboardSnapshot extends UsageContext {
  taskRevision?: number
  /** True only while a native panel is waiting for the first accounting scan. */
  loadingHistory?: boolean
  tasks?: TaskSummary[]
  hasRunHistory?: boolean
  budgets?: BudgetSnapshot | null
  generatedAt: number
  sourceId: string
  sourceName: string
  sourceKind: 'local' | 'lan-http'
  sourceError: string | null
  tokenSources: TokenSourceInfo[]
  range: RangePreset
  agentFilter: string // 'all' | 'antigravity' | 'codex' | 'claude' | ...
  availableAgents: string[]
  summary: TokenSummary
  breakdown: TokenBreakdownSummary | null
  trends: TrendBucket[]
  heatmap: HeatmapDay[]
  speedSeries: SpeedSample[]
  bots: BotUsageRow[]
  projects: ProjectUsageRow[]
  models: ModelUsageRow[]
  activeStreams: ActiveStreamItem[]
  fleet: FleetSummary
  machines: MachineMetrics[]
  hiddenMachines: HiddenMachine[]
  customMachines: CustomMachineConfig[]
  settings: MonitorSettingsSnapshot
  wideUrl: string | null
}

export interface DashboardQuery {
  source?: string
  range?: RangePreset
  agent?: string
  focusDate?: string | null
  forceRefresh?: boolean
}

export interface WideOptions extends DashboardQuery {
  locale?: string
  view?: string
  tab?: string
  metric?: string
  chart?: string
  style?: string
  comp?: string
  layout?: string
  sort?: string
  expand?: string
}

export interface PageOptions extends WideOptions {
  botId?: string
  machineId?: string
  taskId?: string
  sessionKey?: string
  search?: string
  filter?: string
}

export interface CsvQuery extends DashboardQuery {
  kind: 'bots' | 'projects' | 'models' | 'sessions' | 'machines' | 'automations' | 'botHealth'
  search?: string
  /** Exact ids for filtered monitor lists. Never trust display names as identifiers. */
  ids?: string[]
  botId?: string
  taskId?: string
}

export type ProbeInput = Pick<CustomMachineConfig, 'mode' | 'target' | 'token' | 'signed'>
export interface ProbeResult {
  ok: boolean
  code: 'ok' | 'invalid_target' | 'unauthorized' | 'timeout' | 'unreachable' | 'disabled' | 'invalid_response'
  message: string
  latencyMs: number
  hostname?: string
}

export interface LiveTickPayload {
  taskRevision?: number
  range: RangePreset
  agentFilter: string
  focusDate: string | null
  sourceError: string | null
  generatedAt: number
  sourceId: string
  summary: Pick<
    TokenSummary,
    | 'totalTokens'
    | 'liveSpeedTps'
    | 'liveOutputSpeedTps'
    | 'avgSpeedTps'
    | 'peakSpeedTps'
    | 'activeStreams'
    | 'costUsd'
    | 'requests'
    | 'cacheHitRate'
  >
  speedPoint: SpeedSample
  activeStreams: ActiveStreamItem[]
  /** Older peers only include model speeds on full refresh. */
  modelLive?: Array<Pick<ModelUsageRow, 'provider' | 'model' | 'liveSpeedTps'>> | null
  botLive: Array<{
    id: string
    signal?: BotSignal
    active: boolean
    liveSpeedTps: number
    liveOutputSpeedTps: number
    totalTokens: number
    sparkline: number[]
  }>
  projectLive: Array<{
    id: string
    active: boolean
    liveSpeedTps: number
    liveOutputSpeedTps: number
    totalTokens: number
    sparkline: number[]
  }>
  fleet: FleetSummary
  machines: MachineMetrics[]
  hiddenMachines: HiddenMachine[]
}
