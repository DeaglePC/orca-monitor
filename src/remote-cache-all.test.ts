import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { aggregateAllSources, mergeLiveTicks, type AggregatableSource } from './aggregator'
import { BotAvatarLoader } from './avatar-loader'
import { MachineCollector } from './machine-collector'
import { OrcaCliRunner } from './orca-paths'
import { RemoteCacheStore } from './remote-cache'
import { TokenCollector } from './token-collector'
import type { MachineMetrics, PeerTokenSnapshot, PeerTokenTickResponse, TokenSummary } from './types'
import { WideDashboardServer } from './wide-server'
import * as workerModule from './worker'

class StaticCli extends OrcaCliRunner {
  constructor(private responses: Record<string, unknown> = {}) {
    super()
  }
  override async runJson<T>(args: readonly string[]): Promise<T | null> {
    return (this.responses[args.join(' ')] as T) ?? null
  }
}

function makeSummary(partial: Partial<TokenSummary> = {}): TokenSummary {
  return {
    totalTokens: 1000,
    inputTokens: 800,
    freshInputTokens: 200,
    outputTokens: 200,
    cacheReadTokens: 500,
    cacheWriteTokens: 100,
    reasoningTokens: 0,
    requests: 4,
    sessions: 1,
    costUsd: 0.25,
    cacheSavingsUsd: 0.05,
    cacheHitRate: 500 / 800,
    liveSpeedTps: 0,
    liveOutputSpeedTps: 0,
    avgSpeedTps: 40,
    peakSpeedTps: 60,
    activeStreams: 0,
    outputHasEstimate: false,
    ...partial
  }
}

function makePeerSnapshot(overrides: Partial<PeerTokenSnapshot> = {}): PeerTokenSnapshot {
  const now = Date.now()
  return {
    schemaVersion: 1,
    generatedAt: now,
    hostname: 'remote-box',
    range: '7d',
    agentFilter: 'all',
    availableAgents: ['claude', 'codex'],
    summary: makeSummary(),
    previousSummary: makeSummary({ totalTokens: 500, costUsd: 0.1 }),
    sourceToday: '2026-12-28',
    sourceTimeZone: 'Asia/Shanghai',
    heatmapStart: '2026-12-01',
    focusDate: null,
    focusSummary: null,
    sessions: [],
    breakdown: {
      composition: {
        toolCalls: 300,
        reasoning: 100,
        llmOutput: 200,
        userPrompt: 150,
        systemContext: 250,
        totalAttributed: 1000,
        toolCallCount: 3,
        estimated: false
      },
      billing: { cacheRead: 500, freshInput: 200, output: 200, cacheWrite: 100 },
      topTools: [{ name: 'Read', calls: 3, tokens: 300, sharePercent: 100 }]
    },
    trends: [
      {
        timestamp: 1798329600000,
        label: '12/27',
        date: '2026-12-27',
        tokens: 400,
        inputTokens: 320,
        outputTokens: 80,
        cacheReadTokens: 200,
        cacheWriteTokens: 40,
        requests: 2,
        costUsd: 0.1,
        hitRate: 200 / 320,
        avgSpeedTps: 35
      },
      {
        timestamp: 1798416000000,
        label: '12/28',
        date: '2026-12-28',
        tokens: 600,
        inputTokens: 480,
        outputTokens: 120,
        cacheReadTokens: 300,
        cacheWriteTokens: 60,
        requests: 2,
        costUsd: 0.15,
        hitRate: 300 / 480,
        avgSpeedTps: 45
      }
    ],
    heatmap: [
      { date: '2026-12-27', tokens: 400, requests: 2, costUsd: 0.1, hitRate: 0.625 },
      { date: '2026-12-28', tokens: 600, requests: 2, costUsd: 0.15, hitRate: 0.625 }
    ],
    speedSeries: [{ timestamp: now, totalTps: 25, outputTps: 25, activeStreams: 1 }],
    bots: [
      {
        id: 'bot-1',
        name: 'Builder',
        agent: 'codex',
        model: 'gpt-5.3-codex',
        hostId: 'remote-box',
        workspaceId: 'ws-remote-1',
        paused: false,
        active: true,
        liveSpeedTps: 25,
        liveOutputSpeedTps: 25,
        avgSpeedTps: 40,
        peakSpeedTps: 60,
        totalTokens: 1000,
        inputTokens: 800,
        freshInputTokens: 200,
        outputTokens: 200,
        cacheReadTokens: 500,
        cacheWriteTokens: 100,
        reasoningTokens: 0,
        requests: 4,
        sessions: 1,
        costUsd: 0.25,
        cacheHitRate: 500 / 800,
        lastActiveAt: now,
        sparkline: [10, 20, 30],
        outputEstimated: false,
        composition: null
      }
    ],
    projects: [
      {
        id: 'proj-1',
        name: 'orca-monitor',
        kind: 'git',
        path: '/Users/dev/orca-monitor',
        hostId: 'remote-box',
        workspaceId: 'ws-remote-proj',
        agents: ['codex'],
        active: true,
        liveSpeedTps: 25,
        liveOutputSpeedTps: 25,
        avgSpeedTps: 40,
        peakSpeedTps: 60,
        totalTokens: 1000,
        inputTokens: 800,
        freshInputTokens: 200,
        outputTokens: 200,
        cacheReadTokens: 500,
        cacheWriteTokens: 100,
        reasoningTokens: 0,
        requests: 4,
        sessions: 1,
        costUsd: 0.25,
        cacheHitRate: 500 / 800,
        lastActiveAt: now,
        sparkline: [5, 15, 25],
        outputEstimated: false,
        composition: null
      }
    ],
    models: [
      {
        model: 'gpt-5.3-codex',
        provider: 'codex',
        totalTokens: 1000,
        inputTokens: 800,
        freshInputTokens: 200,
        outputTokens: 200,
        cacheReadTokens: 500,
        cacheWriteTokens: 100,
        reasoningTokens: 0,
        requests: 4,
        costUsd: 0.25,
        cacheHitRate: 500 / 800,
        liveSpeedTps: 25,
        avgSpeedTps: 40
      }
    ],
    activeStreams: [
      {
        id: 'stream-1',
        entityKind: 'bot',
        entityId: 'bot-1',
        entityName: 'Builder',
        agent: 'codex',
        model: 'gpt-5.3-codex',
        liveSpeedTps: 25,
        liveOutputSpeedTps: 25,
        turnTokens: 500,
        elapsedSec: 20,
        startedAt: now - 20_000,
        updatedAt: now,
        state: 'running',
        workspaceId: 'ws-remote-1'
      }
    ],
    ...overrides
  }
}

function makeMachineMetrics(id: string, name: string, cpuPct: number): MachineMetrics {
  const now = Date.now()
  return {
    id,
    name,
    kind: 'custom',
    status: 'online',
    platform: 'darwin 24',
    arch: 'arm64',
    cpuModel: 'Apple M4',
    cpuCores: 10,
    uptimeSec: 7200,
    ipAddress: '192.168.1.50',
    lastSeenAt: now,
    collectedAt: now,
    probeTarget: 'http://127.0.0.1:19680/telemetry',
    probeMode: 'http',
    probeNote: null,
    cpu: { usagePercent: cpuPct, userPercent: cpuPct * 0.7, sysPercent: cpuPct * 0.3, loadAvg: [1.5, 1.2, 1.0], orcaCpuPercent: 2.1 },
    memory: { totalBytes: 32 * 1024 ** 3, usedBytes: 16 * 1024 ** 3, availableBytes: 16 * 1024 ** 3, usagePercent: 50, swapUsedBytes: 0, orcaMemoryBytes: 512 * 1024 ** 2 },
    network: { interfaceName: 'en0', rxBytesPerSec: 1200, txBytesPerSec: 800, totalRxBytes: 100000, totalTxBytes: 80000 },
    disk: { mountPoint: '/', totalBytes: 500 * 1024 ** 3, usedBytes: 250 * 1024 ** 3, availableBytes: 250 * 1024 ** 3, usagePercent: 50, readBytesPerSec: 0, writeBytesPerSec: 0, ioTotalBytesPerSec: 0, iops: 0, volumes: [] },
    orca: { appMainMemBytes: 200 * 1024 ** 2, appRendererMemBytes: 300 * 1024 ** 2, appOtherMemBytes: 12 * 1024 ** 2, appTotalMemBytes: 512 * 1024 ** 2, appCpuPercent: 2.1, activeAgents: 1, worktreeCount: 2, topWorktrees: [] },
    history: { timestamps: [now], cpu: [cpuPct], mem: [50], netRx: [1200], netTx: [800], diskIo: [0] }
  }
}

afterEach(() => {
  workerModule.setWorkerDepsForTest(null)
})

test('RemoteCacheStore persists token & machine snapshots across restarts and strips transient live rates', async () => {
  const backing = new Map<string, unknown>()
  const storage = {
    get: async (k: string) => (backing.has(k) ? JSON.parse(JSON.stringify(backing.get(k))) : undefined),
    set: async (k: string, v: unknown) => {
      backing.set(k, JSON.parse(JSON.stringify(v)))
    },
    delete: async (k: string) => {
      backing.delete(k)
    },
    keys: async () => Array.from(backing.keys()),
    onDidChange: () => ({ dispose: () => {} })
  }

  const store1 = new RemoteCacheStore(storage as never)
  const snap = makePeerSnapshot({
    summary: makeSummary({ totalTokens: 12345, liveSpeedTps: 88, liveOutputSpeedTps: 88, activeStreams: 2 })
  })
  const syncedAt = 1798416000000
  await store1.saveTokenSnapshot('custom:studio', { range: '7d', agent: 'all' }, snap, syncedAt)
  await store1.saveMachine('custom:studio', makeMachineMetrics('custom:studio', 'Mac Studio', 42.5), syncedAt)

  // Simulate worker restart with a fresh RemoteCacheStore backed by the same storage
  const store2 = new RemoteCacheStore(storage as never)
  const loadedMachines = await store2.loadMachines()
  const cachedMachine = loadedMachines.get('custom:studio')
  assert.ok(cachedMachine)
  assert.equal(cachedMachine.lastSyncedAt, syncedAt)
  assert.equal(cachedMachine.metrics.cpu.usagePercent, 42.5)

  const cachedTok = await store2.getTokenSnapshot('custom:studio', { range: '7d', agent: 'all' })
  assert.ok(cachedTok)
  assert.equal(cachedTok.lastSyncedAt, syncedAt)
  assert.equal(cachedTok.snapshot.summary.totalTokens, 12345)
  // Cached snapshots must never claim live streaming speed
  assert.equal(cachedTok.snapshot.summary.liveSpeedTps, 0)
  assert.equal(cachedTok.snapshot.summary.activeStreams, 0)
  assert.deepEqual(cachedTok.snapshot.activeStreams, [])
  assert.equal(cachedTok.snapshot.bots[0].active, false)
  assert.equal(cachedTok.snapshot.bots[0].liveSpeedTps, 0)
  assert.equal(cachedTok.snapshot.models[0].liveSpeedTps, 0)
})

test('aggregateAllSources combines local, live remote, and cached remote without double counting or remote workspace leaks', () => {
  const now = Date.now()
  const localSnap = makePeerSnapshot({
    hostname: 'MacBook',
    summary: makeSummary({ totalTokens: 2000, costUsd: 0.5, requests: 6, sessions: 2, liveSpeedTps: 30, liveOutputSpeedTps: 30, activeStreams: 1 }),
    focusDate: '2026-12-28',
    focusSummary: makeSummary({ totalTokens: 1200, costUsd: 0.3 }),
    sessions: [
      {
        id: 'sess-local',
        sessionId: 's-1',
        workspaceId: 'ws-local-1',
        entityKind: 'bot',
        entityId: 'bot-1',
        entityName: 'LocalBot',
        provider: 'claude',
        model: 'claude-sonnet-4-5',
        totalTokens: 1200,
        costUsd: 0.3,
        requests: 3,
        firstActiveAt: now - 3600_000,
        lastActiveAt: now - 1000,
        tools: ['Read', 'Edit']
      }
    ],
    bots: [
      {
        ...makePeerSnapshot().bots[0],
        id: 'bot-1',
        name: 'LocalBot',
        agent: 'claude',
        model: 'claude-sonnet-4-5',
        workspaceId: 'ws-local-1',
        active: true,
        liveSpeedTps: 30,
        totalTokens: 2000,
        costUsd: 0.5
      }
    ],
    projects: [
      {
        ...makePeerSnapshot().projects[0],
        id: 'proj-local',
        name: 'orca-monitor',
        kind: 'git',
        workspaceId: 'ws-local-proj',
        agents: ['claude'],
        active: true,
        liveSpeedTps: 30,
        totalTokens: 2000,
        costUsd: 0.5
      }
    ],
    models: [
      {
        model: 'gpt-5.3-codex',
        provider: 'codex',
        totalTokens: 500,
        inputTokens: 400,
        freshInputTokens: 100,
        outputTokens: 100,
        cacheReadTokens: 250,
        cacheWriteTokens: 50,
        reasoningTokens: 0,
        requests: 2,
        costUsd: 0.1,
        cacheHitRate: 250 / 400,
        liveSpeedTps: 10,
        avgSpeedTps: 50
      },
      {
        model: 'claude-sonnet-4-5',
        provider: 'claude',
        totalTokens: 1500,
        inputTokens: 1200,
        freshInputTokens: 300,
        outputTokens: 300,
        cacheReadTokens: 800,
        cacheWriteTokens: 100,
        reasoningTokens: 0,
        requests: 4,
        costUsd: 0.4,
        cacheHitRate: 800 / 1200,
        liveSpeedTps: 20,
        avgSpeedTps: 45
      }
    ]
  })

  const liveRemoteSnap = makePeerSnapshot({
    hostname: 'MacMini',
    summary: makeSummary({ totalTokens: 1000, costUsd: 0.25, requests: 4, sessions: 1, liveSpeedTps: 25, liveOutputSpeedTps: 25, activeStreams: 1 }),
    focusDate: '2026-12-28',
    focusSummary: makeSummary({ totalTokens: 600, costUsd: 0.15 }),
    sessions: [
      {
        id: 'sess-remote',
        sessionId: 's-remote',
        workspaceId: 'ws-remote-should-be-cleared',
        entityKind: 'bot',
        entityId: 'bot-1',
        entityName: 'Builder',
        provider: 'codex',
        model: 'gpt-5.3-codex',
        totalTokens: 600,
        costUsd: 0.15,
        requests: 2,
        firstActiveAt: now - 1800_000,
        lastActiveAt: now - 500,
        tools: ['Bash']
      }
    ]
  })

  const cachedRemoteSnap = makePeerSnapshot({
    hostname: 'OldServer',
    summary: makeSummary({ totalTokens: 3000, costUsd: 0.75, requests: 10, sessions: 3, liveSpeedTps: 99, activeStreams: 5 }),
    focusDate: '2026-12-28',
    focusSummary: makeSummary({ totalTokens: 900, costUsd: 0.2 }),
    projects: [
      {
        ...makePeerSnapshot().projects[0],
        totalTokens: 3000,
        costUsd: 0.75,
        liveSpeedTps: 99
      }
    ],
    models: [
      {
        model: 'gpt-5.3-codex',
        provider: 'codex',
        totalTokens: 3000,
        inputTokens: 2400,
        freshInputTokens: 600,
        outputTokens: 600,
        cacheReadTokens: 1500,
        cacheWriteTokens: 300,
        reasoningTokens: 0,
        requests: 10,
        costUsd: 0.75,
        cacheHitRate: 1500 / 2400,
        liveSpeedTps: 99,
        avgSpeedTps: 30
      }
    ]
  })

  const sources: AggregatableSource[] = [
    { id: 'local', name: 'MacBook', state: 'live', lastSyncedAt: now, snapshot: localSnap },
    { id: 'custom:macmini', name: 'MacMini', state: 'live', lastSyncedAt: now, snapshot: liveRemoteSnap },
    // Duplicate entry with same id must be ignored (no double-counting)
    { id: 'custom:macmini', name: 'MacMini', state: 'live', lastSyncedAt: now, snapshot: liveRemoteSnap },
    { id: 'custom:oldserver', name: 'OldServer', state: 'cached', lastSyncedAt: now - 600_000, snapshot: cachedRemoteSnap },
    { id: 'custom:never-seen', name: 'SleepingBox', state: 'offline', lastSyncedAt: null, snapshot: null }
  ]

  const agg = aggregateAllSources(sources, '7d', '2026-12-28')

  // Coverage counts
  assert.equal(agg.aggregation.totalSources, 4)
  assert.equal(agg.aggregation.includedSources, 3)
  assert.equal(agg.aggregation.liveSources, 2)
  assert.equal(agg.aggregation.cachedSources, 1)
  assert.equal(agg.aggregation.offlineSources, 1)

  // Totals sum local (2000) + live remote (1000) + cached remote (3000) = 6000
  assert.equal(agg.summary.totalTokens, 6000)
  assert.equal(Math.round(agg.summary.costUsd * 100) / 100, 1.5)
  assert.equal(agg.summary.requests, 20)
  assert.equal(agg.summary.sessions, 6)
  // Live speeds ONLY include live sources (30 + 25 = 55), never cached (99)
  assert.equal(agg.summary.liveSpeedTps, 55)
  assert.equal(agg.summary.activeStreams, 2)

  // Models merged by provider::model -> gpt-5.3-codex = 500 + 1000 + 3000 = 4500, liveSpeed = 10 + 25 = 35
  const codexModel = agg.models.find((m) => m.model === 'gpt-5.3-codex')
  assert.ok(codexModel)
  assert.equal(codexModel.totalTokens, 4500)
  assert.equal(codexModel.liveSpeedTps, 35)
  assert.equal(agg.models.length, 2)

  // Same-name project 'orca-monitor' merged across all 3 machines, keeping local workspaceId
  assert.equal(agg.projects.length, 1)
  assert.equal(agg.projects[0].totalTokens, 6000)
  assert.equal(agg.projects[0].workspaceId, 'ws-local-proj')
  assert.deepEqual(agg.projects[0].sourceNames, ['MacBook', 'MacMini', 'OldServer'])
  assert.equal(agg.projects[0].liveSpeedTps, 55)

  // Bots remain distinct per machine with prefixed IDs & safe workspaceId
  assert.equal(agg.bots.length, 3)
  const localBot = agg.bots.find((b) => b.sourceId === 'local')
  const remoteBot = agg.bots.find((b) => b.sourceId === 'custom:macmini')
  const cachedBot = agg.bots.find((b) => b.sourceId === 'custom:oldserver')
  assert.equal(localBot?.workspaceId, 'ws-local-1')
  assert.equal(remoteBot?.workspaceId, null)
  assert.equal(cachedBot?.workspaceId, null)
  assert.equal(cachedBot?.active, false)
  assert.equal(cachedBot?.liveSpeedTps, 0)
  assert.equal(cachedBot?.sourceCached, true)

  // Sessions include machine attribution and clear remote workspaceId
  assert.equal(agg.sessions.length, 2)
  const localSess = agg.sessions.find((s) => s.sourceId === 'local')
  const remoteSess = agg.sessions.find((s) => s.sourceId === 'custom:macmini')
  assert.equal(localSess?.workspaceId, 'ws-local-1')
  assert.equal(localSess?.sourceName, 'MacBook')
  assert.equal(remoteSess?.workspaceId, null)
  assert.equal(remoteSess?.sourceName, 'MacMini')

  // Trends summed per date bucket (12/27: 400*3=1200, 12/28: 600*3=1800)
  assert.equal(agg.trends.length, 2)
  assert.equal(agg.trends[0].tokens, 1200)
  assert.equal(agg.trends[1].tokens, 1800)

  // Per-machine breakdown (focusDate = 2026-12-28 uses each machine's focusSummary; offline peer shows 0 cleanly)
  assert.equal(agg.machineUsage.length, 4)
  assert.deepEqual(
    agg.machineUsage.map((m) => [m.id, m.state, m.totalTokens]),
    [
      ['local', 'live', 1200],
      ['custom:oldserver', 'cached', 900],
      ['custom:macmini', 'live', 600],
      ['custom:never-seen', 'offline', 0]
    ]
  )
  // Full-range machineUsage (no focusDate): sorted by totalTokens desc, live speeds strictly on live sources, shares sum to 100%
  const aggRange = aggregateAllSources(sources, '7d', null)
  assert.equal(aggRange.machineUsage.length, 4)
  assert.deepEqual(
    aggRange.machineUsage.map((m) => [m.id, m.state, m.totalTokens, m.liveSpeedTps, m.active]),
    [
      ['custom:oldserver', 'cached', 3000, 0, false],
      ['local', 'live', 2000, 30, true],
      ['custom:macmini', 'live', 1000, 25, true],
      ['custom:never-seen', 'offline', 0, 0, false]
    ]
  )
  const shareSum = aggRange.machineUsage.reduce((acc, m) => acc + m.totalTokens / aggRange.summary.totalTokens, 0)
  assert.ok(Math.abs(shareSum - 1) < 1e-9)
  const localMachineRow = aggRange.machineUsage.find((m) => m.id === 'local')
  assert.equal(localMachineRow?.botCount, 1)
  assert.equal(localMachineRow?.topModel, 'claude-sonnet-4-5')
  assert.equal(localMachineRow?.topProvider, 'claude')
  const cachedMachineRow = aggRange.machineUsage.find((m) => m.id === 'custom:oldserver')
  assert.equal(cachedMachineRow?.lastSyncedAt, now - 600_000)
  assert.equal(cachedMachineRow?.topModel, 'gpt-5.3-codex')

  // Empty/partial boundary case: local only
  const localOnly = aggregateAllSources(
    [{ id: 'local', name: 'MacBook', state: 'live', lastSyncedAt: now, snapshot: { ...localSnap, breakdown: null, previousSummary: null } }],
    '7d'
  )
  assert.equal(localOnly.aggregation.totalSources, 1)
  assert.equal(localOnly.breakdown, null)
  assert.equal(localOnly.previousSummary, null)
})

test('mergeLiveTicks sums live speed and prefixes bot/stream IDs across live sources', () => {
  const tickA: PeerTokenTickResponse = {
    schemaVersion: 1,
    generatedAt: 1000,
    hostname: 'Local',
    summary: { totalTokens: 100, liveSpeedTps: 12.5, liveOutputSpeedTps: 12.5, avgSpeedTps: 20, peakSpeedTps: 30, activeStreams: 1, costUsd: 0.1, requests: 2, cacheHitRate: 0.5 },
    speedPoint: { timestamp: 1000, totalTps: 12.5, outputTps: 12.5, activeStreams: 1 },
    activeStreams: [makePeerSnapshot().activeStreams[0]],
    botLive: [{ id: 'b1', active: true, liveSpeedTps: 12.5, liveOutputSpeedTps: 12.5, totalTokens: 100, sparkline: [12.5] }],
    projectLive: [],
    modelLive: [{ provider: 'codex', model: 'gpt-5.3-codex', liveSpeedTps: 12.5 }]
  }
  const tickB: PeerTokenTickResponse = {
    ...tickA,
    hostname: 'Remote',
    summary: { ...tickA.summary, liveSpeedTps: 7.5, liveOutputSpeedTps: 7.5, activeStreams: 1 },
    botLive: [{ id: 'b1', active: true, liveSpeedTps: 7.5, liveOutputSpeedTps: 7.5, totalTokens: 100, sparkline: [7.5] }],
    modelLive: [{ provider: 'codex', model: 'gpt-5.3-codex', liveSpeedTps: 7.5 }]
  }
  const merged = mergeLiveTicks([
    { sourceId: 'local', sourceName: 'Local', tick: tickA },
    { sourceId: 'custom:r1', sourceName: 'Remote', tick: tickB }
  ])
  assert.equal(merged.summary.liveSpeedTps, 20)
  assert.equal(merged.summary.activeStreams, 2)
  assert.deepEqual(merged.botLive.map((b) => b.id), ['local::b1', 'custom:r1::b1'])
  assert.equal(merged.modelLive[0].liveSpeedTps, 20)
  assert.deepEqual(
    merged.machineLive.map((m) => [m.id, m.liveSpeedTps, m.active]),
    [
      ['local', 12.5, true],
      ['custom:r1', 7.5, true]
    ]
  )
})

test('worker serves cached remote snapshots when peer goes offline, never wipes cache, and aggregates All while respecting hidden machines', async () => {
  const tmpLocal = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-cache-local-'))
  const tmpPeerA = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-cache-peera-'))
  const tmpPeerB = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-cache-peerb-'))
  const tokenA = 'token-peer-a-0123456789abcdef'
  const tokenB = 'token-peer-b-0123456789abcdef'
  let serverA: WideDashboardServer | null = null
  let serverB: WideDashboardServer | null = null

  const writeCodexSession = async (homeDir: string, id: string, cwd: string, input: number, out: number) => {
    const dir = path.join(homeDir, '.codex', 'sessions', '2026', '12', '28')
    await fs.mkdir(dir, { recursive: true })
    const nowIso = new Date().toISOString()
    await fs.writeFile(
      path.join(dir, `rollout-${id}.jsonl`),
      [
        JSON.stringify({ timestamp: nowIso, type: 'session_meta', payload: { id, cwd, model: 'gpt-5.3-codex' } }),
        JSON.stringify({
          timestamp: nowIso,
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: { total_token_usage: { input_tokens: input, cached_input_tokens: Math.floor(input / 2), output_tokens: out, total_tokens: input + out } }
          }
        })
      ].join('\n')
    )
  }

  try {
    await writeCodexSession(tmpLocal, 'loc-1', '/Users/dev/shared-repo', 1000, 200) // 1200 tokens
    await writeCodexSession(tmpPeerA, 'ra-1', '/Users/dev/shared-repo', 2000, 500) // 2500 tokens
    await writeCodexSession(tmpPeerB, 'rb-1', '/Users/dev/only-b', 4000, 1000) // 5000 tokens

    const makePeerServer = async (homeDir: string, name: string, token: string, avatarUri: string) => {
      const tc = new TokenCollector({ orcaDataDir: path.join(homeDir, 'orca'), homeDir })
      await tc.refreshAll(true)
      const srv = new WideDashboardServer(
        {
          getSnapshot: async () => { throw new Error('unused') },
          getTick: async () => { throw new Error('unused') },
          testMachine: async () => ({ ok: true, code: 'ok', message: 'OK', latencyMs: 1 }),
          getPreferences: async () => ({}),
          setPreferences: async () => ({ ok: true }),
          getBotAvatars: async () => ({ sourceId: 'local', avatars: {} }),
          saveCustomMachine: async () => { throw new Error('unused') },
          deleteCustomMachine: async () => { throw new Error('unused') },
          setMachineHidden: async () => ({ ok: true }),
          probeMachinesNow: async () => ({ ok: true, generatedAt: Date.now() }),
          openWorkspace: async () => ({ ok: true }),
          exportCsv: async () => ({ filename: 'x.csv', csv: '' }),
          getPeerTelemetry: () => ({
            schemaVersion: 1,
            hostname: name,
            platform: 'darwin 24',
            arch: 'arm64',
            cpuModel: 'Apple M4',
            cpuCores: 10,
            uptimeSec: 3600,
            ipAddress: '127.0.0.1',
            collectedAt: Date.now(),
            cpu: { usagePercent: 33.3, userPercent: 20, sysPercent: 13.3, loadAvg: [1, 1, 1], orcaCpuPercent: 1.5 },
            memory: { totalBytes: 16 * 1024 ** 3, usedBytes: 8 * 1024 ** 3, availableBytes: 8 * 1024 ** 3, usagePercent: 50, swapUsedBytes: 0, orcaMemoryBytes: 256 * 1024 ** 2 },
            network: { interfaceName: 'en0', rxBytesPerSec: 500, txBytesPerSec: 300, totalRxBytes: 5000, totalTxBytes: 3000 },
            disk: { mountPoint: '/', totalBytes: 256 * 1024 ** 3, usedBytes: 128 * 1024 ** 3, availableBytes: 128 * 1024 ** 3, usagePercent: 50, readBytesPerSec: 0, writeBytesPerSec: 0, ioTotalBytesPerSec: 0, iops: 0, volumes: [] },
            orca: { appMainMemBytes: 128 * 1024 ** 2, appRendererMemBytes: 128 * 1024 ** 2, appOtherMemBytes: 0, appTotalMemBytes: 256 * 1024 ** 2, appCpuPercent: 1.5, activeAgents: 0, worktreeCount: 1, topWorktrees: [] }
          }),
          getPeerTokenSnapshot: async (opts) => ({
            schemaVersion: 1,
            generatedAt: Date.now(),
            hostname: name,
            range: opts.range || '7d',
            agentFilter: opts.agent || 'all',
            ...tc.buildUsageView(opts.range || '7d', opts.agent || 'all', opts.focusDate)
          }),
          getPeerTokenTick: async (opts) => {
            const view = tc.buildLiveView(opts.range || '7d', opts.agent || 'all', opts.focusDate || undefined)
            return {
              schemaVersion: 1,
              generatedAt: Date.now(),
              hostname: name,
              summary: {
                totalTokens: view.summary.totalTokens,
                liveSpeedTps: view.summary.liveSpeedTps,
                liveOutputSpeedTps: view.summary.liveOutputSpeedTps,
                avgSpeedTps: view.summary.avgSpeedTps,
                peakSpeedTps: view.summary.peakSpeedTps,
                activeStreams: view.summary.activeStreams,
                costUsd: view.summary.costUsd,
                requests: view.summary.requests,
                cacheHitRate: view.summary.cacheHitRate
              },
              speedPoint: { timestamp: Date.now(), totalTps: 0, outputTps: 0, activeStreams: 0 },
              activeStreams: [],
              botLive: view.bots,
              projectLive: view.projects,
              modelLive: view.models
            }
          },
          getPeerBotAvatars: async () => ({ avatars: { 'bot-peer': avatarUri } })
        },
        '127.0.0.1'
      )
      await srv.syncPeerTelemetryServer(true, 0, token)
      return srv
    }

    const tinyPng = 'data:image/png;base64,iVBORw0KGgo='
    serverA = await makePeerServer(tmpPeerA, 'PeerA', tokenA, tinyPng)
    serverB = await makePeerServer(tmpPeerB, 'PeerB', tokenB, tinyPng)
    const portA = serverA.getPeerServerPort()
    const portB = serverB.getPeerServerPort()

    const customMachines = [
      { id: 'peer-a', name: 'PeerA', mode: 'http', target: `http://127.0.0.1:${portA}/telemetry`, token: tokenA },
      { id: 'peer-b', name: 'PeerB', mode: 'http', target: `http://127.0.0.1:${portB}/telemetry`, token: tokenB }
    ]
    const host = mockHost({
      settings: { remoteProbeEnabled: true, remoteProbeTimeoutSec: 2 },
      storage: {
        customMachines,
        hiddenMachines: [{ id: 'env:hidden-box', name: 'HiddenBox', kind: 'environment' }]
      }
    })

    const cli = new StaticCli({
      'environment list --json': { environments: [{ id: 'hidden-box', name: 'HiddenBox' }] }
    })

    const mount = () => {
      workerModule.setWorkerDepsForTest({
        disablePolling: true,
        tokenCollector: new TokenCollector({ orcaDataDir: path.join(tmpLocal, 'orca'), homeDir: tmpLocal }),
        avatarLoader: new BotAvatarLoader({ orcaDataDir: path.join(tmpLocal, 'orca'), homeDir: tmpLocal }),
        machineCollector: new MachineCollector({
          orcaDataDir: path.join(tmpLocal, 'orca'),
          cliRunner: cli,
          getCustomMachines: () => (host.data().storage.customMachines as typeof customMachines) || [],
          isRemoteProbeEnabled: () => true,
          getRemoteTimeoutMs: () => 2000
        })
      })
      return mountWorker(workerModule, { host })
    }

    let worker = await mount()
    try {
      // 1. Live fetch PeerA & PeerB -> populates persistent cache in storage
      const liveA = await worker.request('monitor.getSnapshot', { source: 'custom:peer-a', range: '7d' })
      assert.equal(liveA.dataState, 'live')
      assert.equal(liveA.sourceError, null)
      assert.equal(liveA.summary.totalTokens, 2500)

      const liveAll = await worker.request('monitor.getSnapshot', { source: 'all', range: '7d' })
      assert.equal(liveAll.sourceId, 'all')
      assert.equal(liveAll.sourceKind, 'all')
      // Local (1200) + PeerA (2500) + PeerB (5000) = 8700; hidden-box excluded
      assert.equal(liveAll.summary.totalTokens, 8700)
      assert.equal(liveAll.aggregation?.totalSources, 3)
      assert.equal(liveAll.aggregation?.liveSources, 3)
      assert.equal(liveAll.aggregation?.cachedSources, 0)
      assert.ok(!liveAll.machines.some((m) => m.id === 'env:hidden-box'))

      // Cache PeerA avatars too
      const avOnline = await worker.request('monitor.getBotAvatars', { source: 'custom:peer-a' })
      assert.equal(avOnline.avatars['bot-peer'], tinyPng)

      // 2. Shut down PeerA to simulate offline/sleeping remote machine
      await serverA.close()
      serverA = null

      // Restart worker completely so in-memory caches are cold and everything must come from persistent storage
      await worker.deactivate()
      worker = await mount()

      // 3. Cache-first instant read on offline PeerA returns persisted snapshot without error
      const cacheOnlyA = await worker.request('monitor.getSnapshot', { source: 'custom:peer-a', range: '7d', cacheOnly: true })
      assert.equal(cacheOnlyA.dataState, 'cached')
      assert.equal(cacheOnlyA.sourceError, null)
      assert.equal(cacheOnlyA.summary.totalTokens, 2500)
      assert.ok((cacheOnlyA.lastSyncedAt ?? 0) > 0)

      // 4. Live refresh on offline PeerA fails over to cached data & preserves cache intact
      const offlineA = await worker.request('monitor.getSnapshot', { source: 'custom:peer-a', range: '7d', forceRefresh: true })
      assert.equal(offlineA.dataState, 'cached')
      assert.ok(offlineA.sourceError)
      assert.equal(offlineA.summary.totalTokens, 2500)
      assert.equal(offlineA.summary.liveSpeedTps, 0)

      // Calling live refresh a second time still retains the exact same cached snapshot (never overwritten!)
      const offlineA2 = await worker.request('monitor.getSnapshot', { source: 'custom:peer-a', range: '7d', forceRefresh: true })
      assert.equal(offlineA2.dataState, 'cached')
      assert.equal(offlineA2.summary.totalTokens, 2500)

      // Cached avatars still available while offline
      const avOffline = await worker.request('monitor.getBotAvatars', { source: 'custom:peer-a' })
      assert.equal(avOffline.avatars['bot-peer'], tinyPng)

      // CSV export works on cached remote snapshot
      const cachedCsv = await worker.request('monitor.exportCsv', { source: 'custom:peer-a', range: '7d', kind: 'projects' })
      assert.ok(cachedCsv.csv.includes('shared-repo'))

      // 5. All mode combines Local (live 1200) + PeerB (live 5000) + PeerA (cached 2500) = 8700
      const mixedAll = await worker.request('monitor.getSnapshot', { source: 'all', range: '7d', forceRefresh: true })
      assert.equal(mixedAll.sourceId, 'all')
      assert.equal(mixedAll.sourceError, null)
      assert.equal(mixedAll.summary.totalTokens, 8700)
      assert.equal(mixedAll.aggregation?.totalSources, 3)
      assert.equal(mixedAll.aggregation?.liveSources, 2)
      assert.equal(mixedAll.aggregation?.cachedSources, 1)
      assert.equal(mixedAll.aggregation?.offlineSources, 0)

      // Shared project 'shared-repo' merges Local (1200) + PeerA (2500) = 3700
      const sharedProj = mixedAll.projects.find((p) => p.name === 'shared-repo')
      assert.ok(sharedProj)
      assert.equal(sharedProj.totalTokens, 3700)

      // Per-machine usage list includes PeerB (live 5000), PeerA (cached 2500), Local (live 1200), excludes hidden-box
      assert.equal(mixedAll.machineUsage?.length, 3)
      assert.deepEqual(
        mixedAll.machineUsage?.map((m) => [m.id, m.state, m.totalTokens]),
        [
          ['custom:peer-b', 'live', 5000],
          ['custom:peer-a', 'cached', 2500],
          ['local', 'live', 1200]
        ]
      )
      assert.ok(!mixedAll.machineUsage?.some((m) => m.id === 'env:hidden-box'))

      // All-mode live tick succeeds even with PeerA offline and reports live machines
      const allTick = await worker.request('monitor.getTick', { source: 'all', range: '7d' })
      assert.equal(allTick.sourceId, 'all')
      assert.equal(allTick.sourceError, null)
      assert.ok(allTick.machineLive?.some((m) => m.id === 'local'))

      // All-mode CSV export succeeds for both projects and machineUsage
      const allCsv = await worker.request('monitor.exportCsv', { source: 'all', range: '7d', kind: 'projects' })
      assert.ok(allCsv.filename.includes('all-projects-'))
      assert.ok(allCsv.csv.includes('shared-repo'))
      assert.ok(allCsv.csv.includes('only-b'))

      const machineUsageCsv = await worker.request('monitor.exportCsv', { source: 'all', range: '7d', kind: 'machineUsage' })
      assert.ok(machineUsageCsv.filename.includes('all-machines-'))
      assert.ok(machineUsageCsv.csv.startsWith('Machine,State,LastSyncedUTC,'))
      assert.ok(machineUsageCsv.csv.includes('PeerA,cached,'))
      assert.ok(machineUsageCsv.csv.includes('PeerB,live,'))

      // All-mode avatars include cached PeerA avatar with source prefix
      const allAv = await worker.request('monitor.getBotAvatars', { source: 'all' })
      assert.equal(allAv.avatars['custom:peer-a::bot-peer'], tinyPng)

      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
    }
  } finally {
    if (serverA) await serverA.close()
    if (serverB) await serverB.close()
    await fs.rm(tmpLocal, { recursive: true, force: true })
    await fs.rm(tmpPeerA, { recursive: true, force: true })
    await fs.rm(tmpPeerB, { recursive: true, force: true })
  }
})

test('MachineCollector hydrates persisted remote health cache across restarts and preserves metrics when offline', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-machine-cache-'))
  try {
    const persisted = new Map<string, { cachedAt: number; lastSyncedAt: number; metrics: MachineMetrics }>()
    const syncedAt = 1798416000000
    const persistedMetrics = makeMachineMetrics('custom:sleeping', 'SleepingMac', 61.5)
    persistedMetrics.probeTarget = 'http://127.0.0.1:1/telemetry'
    persisted.set('custom:sleeping', {
      cachedAt: syncedAt,
      lastSyncedAt: syncedAt,
      metrics: persistedMetrics
    })

    const collector = new MachineCollector({
      orcaDataDir: tmpDir,
      cliRunner: new StaticCli(),
      getCustomMachines: () => [
        { id: 'sleeping', name: 'SleepingMac', mode: 'http', target: 'http://127.0.0.1:1/telemetry', token: 'tok' }
      ],
      isRemoteProbeEnabled: () => true,
      getRemoteTimeoutMs: () => 500,
      getPersistedMachine: (id) => persisted.get(id) ?? null,
      onMachineSampled: (id, metrics, ts) => {
        persisted.set(id, { cachedAt: ts, lastSyncedAt: ts, metrics })
      }
    })

    // Cache-first immediate call returns hydrated remote metrics right away
    const immediate = await collector.sampleCachedImmediate()
    const mImmediate = immediate.machines.find((m) => m.id === 'custom:sleeping')
    assert.ok(mImmediate)
    assert.equal(mImmediate.isCached, true)
    assert.equal(mImmediate.lastSyncedAt, syncedAt)
    assert.equal(mImmediate.cpu.usagePercent, 61.5)
    assert.equal(mImmediate.cpuCores, 10)

    // Forced probe fails against closed port 1, yet preserves cached CPU/RAM/Disk & lastSyncedAt (never wipes cache!)
    const afterFail = await collector.sampleAll(true)
    const mOffline = afterFail.machines.find((m) => m.id === 'custom:sleeping')
    assert.ok(mOffline)
    assert.equal(mOffline.status, 'offline')
    assert.equal(mOffline.isCached, true)
    assert.equal(mOffline.lastSyncedAt, syncedAt)
    assert.equal(mOffline.cpu.usagePercent, 61.5)
    assert.equal(mOffline.memory.usagePercent, 50)
    // Persisted cache must not have been overwritten by failed probe
    assert.equal(persisted.get('custom:sleeping')?.metrics.cpu.usagePercent, 61.5)
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})
