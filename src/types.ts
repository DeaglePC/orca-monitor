// Shared telemetry types for Orca Monitor (worker & UI).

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

export interface BotUsageRow {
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

export interface MachineMetrics {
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
  linkedDeviceId?: string | null
}

export interface FleetSummary {
  totalMachines: number
  onlineMachines: number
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
  peerTelemetryPort: number
  peerTelemetryToken: string | null
}

export interface TokenSourceInfo {
  id: string // 'local' or remote machine id (e.g. 'paired:...', 'custom:...', 'env:...')
  name: string
  kind: 'local' | 'lan-http'
  status: 'online' | 'offline' | 'unknown'
  endpoint: string | null
  hostname: string | null
}

export interface PeerTokenSnapshot {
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
}

export interface DashboardSnapshot {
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
  customMachines: CustomMachineConfig[]
  settings: MonitorSettingsSnapshot
  wideUrl: string | null
}

export interface LiveTickPayload {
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
  botLive: Array<{
    id: string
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
}
