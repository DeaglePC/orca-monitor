import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { BotAvatarLoader } from './avatar-loader'
import {
  MachineCollector,
  parseLinuxMeminfo,
  parseMacIostat,
  parseMacNetstat,
  parseMacVmStat
} from './machine-collector'
import { normalizePeerBaseUrl, RemotePeerTokenClient, resolvePeerEndpoint } from './peer-client'
import { estimateCostUsd } from './pricing'
import { TokenCollector } from './token-collector'
import { WideDashboardServer } from './wide-server'
import * as workerModule from './worker'

afterEach(() => {
  workerModule.setWorkerDepsForTest(null)
})

test('parseMacVmStat computes active + wired + compressed memory accurately', () => {
  const sample = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free: 10000.
Pages active: 400000.
Pages inactive: 300000.
Pages wired down: 150000.
Pages occupied by compressor: 50000.`
  const total = 16 * 1024 ** 3 // 16 GiB
  const res = parseMacVmStat(sample, total)
  const expectedUsed = (400000 + 150000 + 50000) * 16384
  assert.equal(res.usedBytes, expectedUsed)
  assert.equal(res.availableBytes, total - expectedUsed)
  assert.ok(res.usagePercent > 50 && res.usagePercent < 65)
})

test('parseMacNetstat deduplicates physical en* interfaces and ignores loopback', () => {
  const sample = `Name Mtu Network Address Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll
lo0 16384 <Link#1> 500 0 99999999 500 0 99999999 0
en0 1500 <Link#7> d0:11:e5:ef:25:8d 10 0 1000 5 0 500 0
en1 1500 <Link#15> d0:11:e5:ef:bc:f9 1000 0 200000 800 0 150000 0
en1 1500 fe80::1 1000 - 200000 800 - 150000 -`
  const res = parseMacNetstat(sample)
  assert.equal(res.interfaceName, 'en1')
  assert.equal(res.totalRxBytes, 201000)
  assert.equal(res.totalTxBytes, 150500)
})

test('parseMacIostat sums cumulative MB and xfrs across physical disks', () => {
  const sample = `              disk0               disk4
    KB/t xfrs   MB     KB/t xfrs   MB
   16.00 1000 15.50   64.00  200 12.25`
  const res = parseMacIostat(sample)
  assert.equal(res.totalXfrs, 1200)
  assert.equal(res.totalMb, 27.75)
})

test('parseLinuxMeminfo calculates used memory and swap from MemAvailable', () => {
  const sample = 'MemTotal: 16384000 kB;MemAvailable: 4096000 kB;SwapTotal: 2048000 kB;SwapFree: 1536000 kB;'
  const res = parseLinuxMeminfo(sample)
  assert.equal(res.totalBytes, 16384000 * 1024)
  assert.equal(res.availableBytes, 4096000 * 1024)
  assert.equal(res.usedBytes, (16384000 - 4096000) * 1024)
  assert.equal(res.swapUsedBytes, (2048000 - 1536000) * 1024)
  assert.equal(res.usagePercent, 75)
})

test('estimateCostUsd applies cached input discounts per model family', () => {
  const cost = estimateCostUsd({
    model: 'claude-opus-5-5',
    provider: 'claude',
    freshInputTokens: 1_000_000,
    outputTokens: 100_000,
    cacheReadTokens: 1_000_000,
    cacheWriteTokens: 0
  })
  // 1M * $15 + 0.1M * $75 + 1M * $1.5 = 15 + 7.5 + 1.5 = $24.0
  assert.equal(Math.round(cost * 100) / 100, 24)
})

test('TokenCollector ingests codex jsonl & claude jsonl without double counting streamed messages', async () => {
  const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-monitor-test-'))
  try {
    const orcaDir = path.join(tmpBase, 'orca')
    const homeDir = path.join(tmpBase, 'home')
    const codexDir = path.join(homeDir, '.codex', 'sessions', '2026', '12', '12')
    const claudeDir = path.join(homeDir, '.claude', 'projects', '-tmp-demo')
    await fs.mkdir(orcaDir, { recursive: true })
    await fs.mkdir(codexDir, { recursive: true })
    await fs.mkdir(claudeDir, { recursive: true })

    const nowIso = new Date().toISOString()
    const codexLines = [
      JSON.stringify({ timestamp: nowIso, type: 'session_meta', payload: { id: 'cx-1', cwd: '/tmp/demo', model: 'gpt-6.3-astra' } }),
      JSON.stringify({
        timestamp: nowIso,
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: { input_tokens: 10000, cached_input_tokens: 8000, output_tokens: 500, total_tokens: 10500 }
          }
        }
      }),
      // Duplicate repeated total should be ignored
      JSON.stringify({
        timestamp: nowIso,
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: { input_tokens: 10000, cached_input_tokens: 8000, output_tokens: 500, total_tokens: 10500 }
          }
        }
      })
    ]
    await fs.writeFile(path.join(codexDir, 'rollout-1.jsonl'), codexLines.join('\n'))

    const claudeLines = [
      JSON.stringify({
        timestamp: nowIso,
        cwd: '/tmp/demo',
        message: {
          id: 'msg-1',
          model: 'claude-sonnet-4-5',
          usage: { input_tokens: 200, output_tokens: 50, cache_read_input_tokens: 3000, cache_creation_input_tokens: 100 }
        }
      }),
      // Streaming final chunk for same message id should replace, not double-count
      JSON.stringify({
        timestamp: nowIso,
        cwd: '/tmp/demo',
        message: {
          id: 'msg-1',
          model: 'claude-sonnet-4-5',
          usage: { input_tokens: 200, output_tokens: 400, cache_read_input_tokens: 3000, cache_creation_input_tokens: 100 }
        }
      })
    ]
    await fs.writeFile(path.join(claudeDir, 'sess-1.jsonl'), claudeLines.join('\n'))

    const collector = new TokenCollector({ orcaDataDir: orcaDir, homeDir })
    await collector.refreshAll(true)
    const view = collector.buildUsageView('7d', 'all')

    // Codex: 10000 in + 500 out = 10500; Claude: 200 + 3000 + 100 + 400 = 3700 -> total 14200
    assert.equal(view.summary.totalTokens, 14200)
    assert.equal(view.summary.outputTokens, 900)
    assert.equal(view.summary.cacheReadTokens, 11000)
    assert.equal(view.models.length, 2)
    assert.ok(view.projects.some((p) => p.name === 'demo' && p.totalTokens === 14200))
  } finally {
    await fs.rm(tmpBase, { recursive: true, force: true })
  }
})

test('worker answers snapshot, custom machine CRUD, CSV export, and events with zero refusals', async () => {
  const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-monitor-worker-'))
  try {
    const tokenCollector = new TokenCollector({
      orcaDataDir: tmpBase,
      homeDir: tmpBase
    })
    const machineCollector = new MachineCollector({
      orcaDataDir: tmpBase,
      isRemoteProbeEnabled: () => false
    })
    const avatarLoader = new BotAvatarLoader({
      orcaDataDir: tmpBase,
      homeDir: tmpBase
    })
    workerModule.setWorkerDepsForTest({
      tokenCollector,
      machineCollector,
      avatarLoader,
      disablePolling: true
    })

    const host = mockHost({
      results: {
        'project.list': { projects: [] },
        'workspace.list': { workspaces: [], truncated: false },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false }
      }
    })
    const worker = await mountWorker(workerModule, { host })

    const snap = await worker.request('monitor.getSnapshot', { range: '7d', agent: 'all' })
    assert.equal(snap.range, '7d')
    assert.ok(Array.isArray(snap.machines))
    assert.ok(snap.machines.length >= 1)
    assert.equal(snap.machines[0].id, 'local')

    const avRes = await worker.request('monitor.getBotAvatars', {})
    assert.ok(avRes && typeof avRes.avatars === 'object')

    const saved = await worker.request('monitor.saveCustomMachine', {
      name: 'gpu-box',
      mode: 'ssh',
      target: 'ubuntu@10.0.0.5'
    })
    assert.equal(saved.ok, true)
    assert.equal(saved.machines.length, 1)

    const csvRes = await worker.request('monitor.exportCsv', { range: '7d', kind: 'bots' })
    assert.ok(csvRes.filename.endsWith('.csv'))
    assert.ok(csvRes.csv.startsWith('Bot,Agent,Model,'))

    const deleted = await worker.request('monitor.deleteCustomMachine', { id: saved.machine.id })
    assert.equal(deleted.machines.length, 0)

    await worker.emit('agent.status.changed', {
      workspaceId: null,
      paneKey: 'tab-1:pane-1',
      state: 'working',
      receivedAt: Date.now()
    })

    const refreshMsg = await worker.command('pulse-monitor.refresh', undefined)
    assert.equal(typeof refreshMsg, 'string')
    assert.deepEqual(worker.refusals, [])

    await worker.deactivate()
  } finally {
    await fs.rm(tmpBase, { recursive: true, force: true })
  }
})

test('panel i18n covers all 8 languages with identical keys and follows Orca BCP-47 locales', async () => {
  const srcDir = path.dirname(fileURLToPath(import.meta.url))
  const panelJs = await fs.readFile(path.join(srcDir, 'panel.js'), 'utf8')
  const match = panelJs.match(/const MONTHS_EN = [\s\S]*?function normalizeLocale\(raw\) \{[\s\S]*?\n  \}/)
  assert.ok(match, 'Expected I18N and normalizeLocale block in panel.js')

  const loader = new Function(`${match[0]}\nreturn { I18N, normalizeLocale };`) as () => {
    I18N: Record<string, Record<string, unknown>>
    normalizeLocale: (raw: string) => string
  }
  const { I18N, normalizeLocale } = loader()

  const expectedLangs = ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'de', 'fr', 'es']
  assert.deepEqual(Object.keys(I18N), expectedLangs)

  const baseKeys = Object.keys(I18N.en).sort()
  for (const lang of expectedLangs) {
    assert.deepEqual(Object.keys(I18N[lang]).sort(), baseKeys, `Key mismatch in locale ${lang}`)
  }

  assert.equal(normalizeLocale('en-US'), 'en')
  assert.equal(normalizeLocale('zh-CN'), 'zh-CN')
  assert.equal(normalizeLocale('zh-Hans'), 'zh-CN')
  assert.equal(normalizeLocale('zh_TW'), 'zh-TW')
  assert.equal(normalizeLocale('zh-HK'), 'zh-TW')
  assert.equal(normalizeLocale('ja-JP'), 'ja')
  assert.equal(normalizeLocale('ko-KR'), 'ko')
  assert.equal(normalizeLocale('de-DE'), 'de')
  assert.equal(normalizeLocale('fr-FR'), 'fr')
  assert.equal(normalizeLocale('es-419'), 'es')
  assert.equal(normalizeLocale('pt-BR'), 'en')
})

test('normalizePeerBaseUrl and resolvePeerEndpoint handle bare host, /telemetry, and /tokens URLs', () => {
  assert.equal(normalizePeerBaseUrl('192.168.31.10:19680'), 'http://192.168.31.10:19680')
  assert.equal(normalizePeerBaseUrl('http://192.168.31.10:19680/telemetry'), 'http://192.168.31.10:19680')
  assert.equal(normalizePeerBaseUrl('http://192.168.31.10:19680/telemetry/'), 'http://192.168.31.10:19680')
  assert.equal(normalizePeerBaseUrl('https://mac-mini.local:19680/tokens/tick'), 'https://mac-mini.local:19680')
  assert.equal(resolvePeerEndpoint('http://192.168.31.10:19680/telemetry', '/tokens'), 'http://192.168.31.10:19680/tokens')
  assert.equal(resolvePeerEndpoint('192.168.31.10:19680', '/avatars'), 'http://192.168.31.10:19680/avatars')
})

test('remote LAN peer serves authenticated /telemetry, /tokens, /tokens/tick, /avatars to another Orca Monitor worker', async () => {
  const tmpRemote = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-monitor-remote-'))
  const tmpClient = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-monitor-client-'))
  const peerToken = 'test-lan-secret-token-1234567890'
  let peerServer: WideDashboardServer | null = null

  try {
    // Prepare remote Mac Mini fixture with Codex JSONL usage + a mock bot avatar
    const codexDir = path.join(tmpRemote, 'home', '.codex', 'sessions', '2026', '12', '13')
    await fs.mkdir(codexDir, { recursive: true })
    const nowIso = new Date().toISOString()
    await fs.writeFile(
      path.join(codexDir, 'rollout-remote.jsonl'),
      [
        JSON.stringify({ timestamp: nowIso, type: 'session_meta', payload: { id: 'rm-1', cwd: '/Users/dev/mac-app', model: 'gpt-5.3-codex' } }),
        JSON.stringify({
          timestamp: nowIso,
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: { total_token_usage: { input_tokens: 40000, cached_input_tokens: 30000, output_tokens: 2500, total_tokens: 42500 } }
          }
        })
      ].join('\n')
    )

    const remoteTokens = new TokenCollector({ orcaDataDir: path.join(tmpRemote, 'orca'), homeDir: path.join(tmpRemote, 'home') })
    await remoteTokens.refreshAll(true)
    const remoteMachines = new MachineCollector({ orcaDataDir: path.join(tmpRemote, 'orca'), isRemoteProbeEnabled: () => false })
    await remoteMachines.sampleAll(true)

    const remoteUsage = remoteTokens.buildUsageView('7d', 'all')
    peerServer = new WideDashboardServer({
      getSnapshot: async () => {
        throw new Error('not used')
      },
      getBotAvatars: async () => ({ sourceId: 'local', avatars: { 'bot-remote-1': 'data:image/png;base64,AAAA' } }),
      saveCustomMachine: async () => {
        throw new Error('not used')
      },
      deleteCustomMachine: async () => {
        throw new Error('not used')
      },
      probeMachinesNow: async () => ({ ok: true, generatedAt: Date.now() }),
      openWorkspace: async () => ({ ok: false }),
      exportCsv: async () => ({ filename: 'x.csv', csv: '' }),
      getPeerTelemetry: () => remoteMachines.getLocalTelemetryForPeer(),
      getPeerTokenSnapshot: async (opts) => {
        const view = remoteTokens.buildUsageView(opts.range || '7d', opts.agent || 'all')
        return {
          schemaVersion: 1,
          generatedAt: Date.now(),
          hostname: 'Mac-Mini-M4',
          range: opts.range || '7d',
          agentFilter: opts.agent || 'all',
          availableAgents: view.availableAgents,
          summary: view.summary,
          breakdown: view.breakdown,
          trends: view.trends,
          heatmap: view.heatmap,
          speedSeries: view.speedSeries,
          bots: view.bots,
          projects: view.projects,
          models: view.models,
          activeStreams: view.activeStreams
        }
      },
      getPeerTokenTick: async (opts) => {
        const speedPoint = await remoteTokens.sampleLiveSpeed()
        const view = remoteTokens.buildUsageView(opts.range || '7d', opts.agent || 'all')
        return {
          schemaVersion: 1,
          generatedAt: Date.now(),
          hostname: 'Mac-Mini-M4',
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
          speedPoint,
          activeStreams: view.activeStreams,
          botLive: [],
          projectLive: []
        }
      },
      getPeerBotAvatars: async () => ({ avatars: { 'bot-remote-1': 'data:image/png;base64,AAAA' } })
    })

    // Bind ephemeral port on peer server
    await peerServer.syncPeerTelemetryServer(true, 0, peerToken)
    const peerPort = peerServer.getPeerServerPort()
    assert.ok(peerPort > 0, 'Expected peer telemetry server to listen on an ephemeral port')

    // Mount client worker (simulating Windows PC viewing Mac Mini over LAN)
    let savedCustom: import('./types').CustomMachineConfig[] = []
    const clientTokens = new TokenCollector({ orcaDataDir: tmpClient, homeDir: tmpClient })
    const clientMachines = new MachineCollector({
      orcaDataDir: tmpClient,
      isRemoteProbeEnabled: () => true,
      getCustomMachines: () => savedCustom
    })
    const clientAvatars = new BotAvatarLoader({ orcaDataDir: tmpClient, homeDir: tmpClient })
    workerModule.setWorkerDepsForTest({
      tokenCollector: clientTokens,
      machineCollector: clientMachines,
      avatarLoader: clientAvatars,
      disablePolling: true
    })

    const host = mockHost({
      results: {
        'project.list': { projects: [] },
        'workspace.list': { workspaces: [], truncated: false },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false }
      }
    })
    const clientWorker = await mountWorker(workerModule, { host })

    // Register Mac Mini LAN peer
    const saved = await clientWorker.request('monitor.saveCustomMachine', {
      id: 'mac-mini',
      name: 'Mac Mini',
      mode: 'http',
      target: `http://127.0.0.1:${peerPort}/telemetry`,
      token: peerToken
    })
    savedCustom = saved.machines

    // Refresh local snapshot first -> should advertise Mac Mini in tokenSources
    const localSnap = await clientWorker.request('monitor.getSnapshot', { range: '7d', source: 'local', forceRefresh: true })
    assert.equal(localSnap.sourceId, 'local')
    assert.equal(localSnap.summary.totalTokens, 0)
    assert.ok(localSnap.tokenSources.some((s) => s.id === 'custom:mac-mini' && s.status === 'online'))

    // Switch Token Dashboard to Mac Mini -> receives Mac Mini's 42,500 tokens & project!
    const remoteSnap = await clientWorker.request('monitor.getSnapshot', { range: '7d', source: 'custom:mac-mini' })
    assert.equal(remoteSnap.sourceId, 'custom:mac-mini')
    assert.equal(remoteSnap.sourceName, 'Mac Mini')
    assert.equal(remoteSnap.sourceKind, 'lan-http')
    assert.equal(remoteSnap.sourceError, null)
    assert.equal(remoteSnap.summary.totalTokens, remoteUsage.summary.totalTokens)
    assert.equal(remoteSnap.summary.totalTokens, 42500)
    assert.ok(remoteSnap.breakdown)
    assert.equal(remoteSnap.breakdown.billing.cacheRead, 30000)
    assert.ok(remoteSnap.projects.some((p) => p.name === 'mac-app'))

    // Fetch remote bot avatars over LAN
    const remoteAv = await clientWorker.request('monitor.getBotAvatars', { source: 'custom:mac-mini' })
    assert.equal(remoteAv.sourceId, 'custom:mac-mini')
    assert.equal(remoteAv.avatars['bot-remote-1'], 'data:image/png;base64,AAAA')

    // Export CSV for remote peer includes host slug in filename
    const csv = await clientWorker.request('monitor.exportCsv', { range: '7d', source: 'custom:mac-mini', kind: 'projects' })
    assert.ok(csv.filename.includes('mac-mini-projects-'))
    assert.ok(csv.csv.includes('mac-app'))

    // Direct tick client check & unauthorized token rejection check
    const directClient = new RemotePeerTokenClient()
    const tick = await directClient.fetchTokenTick(
      { id: 'custom:mac-mini', name: 'Mac Mini', target: `http://127.0.0.1:${peerPort}/telemetry`, token: peerToken },
      { range: '7d', agent: 'all' },
      3000
    )
    assert.equal(tick.summary.totalTokens, 42500)

    await assert.rejects(
      () =>
        directClient.fetchTokenSnapshot(
          { id: 'custom:mac-mini', name: 'Mac Mini', target: `http://127.0.0.1:${peerPort}/telemetry`, token: 'wrong-token' },
          { range: '7d', agent: 'all' },
          3000
        ),
      /Unauthorized/
    )

    await clientWorker.deactivate()
  } finally {
    if (peerServer) await peerServer.close()
    await fs.rm(tmpRemote, { recursive: true, force: true })
    await fs.rm(tmpClient, { recursive: true, force: true })
  }
})

test('TokenCollector measures output generation speed strictly from outputTokens and ignores cached input bursts', async () => {
  const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-monitor-speed-'))
  try {
    const orcaDir = path.join(tmpBase, 'orca')
    const homeDir = path.join(tmpBase, 'home')
    const codexDir = path.join(homeDir, '.codex', 'sessions', '2026', '12', '13')
    await fs.mkdir(orcaDir, { recursive: true })
    await fs.mkdir(codexDir, { recursive: true })

    const t0 = Date.now() - 10_000
    const t1 = t0 + 5_000 // 5 seconds later
    // Massive 10M cached prompt input + realistic 400 output tokens in 5s -> true output speed = 80 tok/s (NOT 2,000k tok/s!)
    await fs.writeFile(
      path.join(codexDir, 'rollout-speed.jsonl'),
      [
        JSON.stringify({ timestamp: new Date(t0).toISOString(), type: 'session_meta', payload: { id: 'spd-1', cwd: '/tmp/spd', model: 'gpt-5.3-codex' } }),
        JSON.stringify({
          timestamp: new Date(t0).toISOString(),
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: { total_token_usage: { input_tokens: 100_000, cached_input_tokens: 95_000, output_tokens: 100, total_tokens: 100_100 } }
          }
        }),
        JSON.stringify({
          timestamp: new Date(t1).toISOString(),
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: { total_token_usage: { input_tokens: 10_100_000, cached_input_tokens: 10_095_000, output_tokens: 500, total_tokens: 10_100_500 } }
          }
        })
      ].join('\n')
    )

    const collector = new TokenCollector({ orcaDataDir: orcaDir, homeDir })
    await collector.refreshAll(true)
    const view = collector.buildUsageView('7d', 'all')

    // 400 output tokens / 5s = 80 tok/s
    assert.equal(view.summary.avgSpeedTps, 80)
    assert.equal(view.summary.peakSpeedTps, 80)
    assert.ok(view.summary.avgSpeedTps < 200, 'Cached prompt tokens must never inflate generation speed')
  } finally {
    await fs.rm(tmpBase, { recursive: true, force: true })
  }
})

test('TokenCollector attributes token composition across tool calls, reasoning, LLM output, user prompt, system, and top tools', async () => {
  const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-monitor-comp-'))
  try {
    const orcaDir = path.join(tmpBase, 'orca')
    const homeDir = path.join(tmpBase, 'home')
    const codexDir = path.join(homeDir, '.codex', 'sessions', '2026', '12', '15')
    const claudeDir = path.join(homeDir, '.claude', 'projects', 'demo-comp')
    await fs.mkdir(orcaDir, { recursive: true })
    await fs.mkdir(codexDir, { recursive: true })
    await fs.mkdir(claudeDir, { recursive: true })

    const nowIso = new Date().toISOString()

    // 1. Codex session with heavy shell tool output + reasoning + assistant text + user prompt + developer system instructions
    await fs.writeFile(
      path.join(codexDir, 'rollout-comp.jsonl'),
      [
        JSON.stringify({ timestamp: nowIso, type: 'session_meta', payload: { id: 'codex-comp-1', cwd: '/tmp/comp-codex', model: 'gpt-5.3-codex' } }),
        JSON.stringify({ timestamp: nowIso, type: 'response_item', payload: { type: 'message', role: 'developer', content: 'S'.repeat(1000) } }),
        JSON.stringify({ timestamp: nowIso, type: 'response_item', payload: { type: 'message', role: 'user', content: 'U'.repeat(500) } }),
        JSON.stringify({ timestamp: nowIso, type: 'response_item', payload: { type: 'reasoning', summary: [{ text: 'R'.repeat(1500) }] } }),
        JSON.stringify({ timestamp: nowIso, type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'c1', name: 'shell', input: 'ls -la' } }),
        JSON.stringify({ timestamp: nowIso, type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'c1', output: 'O'.repeat(6000) } }),
        JSON.stringify({ timestamp: nowIso, type: 'response_item', payload: { type: 'message', role: 'assistant', content: 'A'.repeat(1000) } }),
        JSON.stringify({
          timestamp: nowIso,
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: { total_token_usage: { input_tokens: 90_000, cached_input_tokens: 70_000, output_tokens: 10_000, total_tokens: 100_000 } }
          }
        })
      ].join('\n')
    )

    // 2. Claude session with read_file tool_use + tool_result + thinking + text
    await fs.writeFile(
      path.join(claudeDir, 'claude-comp-1.jsonl'),
      [
        JSON.stringify({
          timestamp: nowIso,
          type: 'user',
          sessionId: 'claude-comp-1',
          cwd: '/tmp/comp-claude',
          message: { role: 'user', content: 'Check the config file' }
        }),
        JSON.stringify({
          timestamp: nowIso,
          type: 'assistant',
          sessionId: 'claude-comp-1',
          cwd: '/tmp/comp-claude',
          message: {
            id: 'm1',
            model: 'claude-sonnet-4-5',
            content: [
              { type: 'thinking', thinking: 'T'.repeat(2000) },
              { type: 'tool_use', id: 'tu1', name: 'read_file', input: { path: '/tmp/a.ts' } },
              { type: 'text', text: 'Here is what I found.' }
            ],
            usage: { input_tokens: 5_000, cache_read_input_tokens: 10_000, cache_creation_input_tokens: 2_000, output_tokens: 3_000 }
          }
        }),
        JSON.stringify({
          timestamp: nowIso,
          type: 'user',
          sessionId: 'claude-comp-1',
          cwd: '/tmp/comp-claude',
          message: {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'F'.repeat(8000) }]
          }
        })
      ].join('\n')
    )

    const collector = new TokenCollector({ orcaDataDir: orcaDir, homeDir })
    await collector.refreshAll(true)
    const view = collector.buildUsageView('7d', 'all')

    assert.equal(view.summary.totalTokens, 120_000)
    const comp = view.breakdown.composition
    assert.equal(comp.totalAttributed, 120_000)
    assert.equal(comp.toolCallCount, 2)
    assert.equal(comp.estimated, true)
    assert.ok(comp.toolCalls > comp.reasoning, 'Tool calls should be the largest contributor')
    assert.ok(comp.reasoning > 0, 'Reasoning tokens should be attributed')
    assert.ok(comp.llmOutput > 0, 'LLM output tokens should be attributed')
    assert.ok(comp.userPrompt > 0, 'User prompt tokens should be attributed')
    assert.ok(comp.systemContext > 0, 'System context tokens should be attributed')
    assert.equal(
      comp.toolCalls + comp.reasoning + comp.llmOutput + comp.userPrompt + comp.systemContext,
      comp.totalAttributed
    )

    // Billing matches exact API accounting
    assert.equal(view.breakdown.billing.cacheRead, 80_000)
    assert.equal(view.breakdown.billing.freshInput, 25_000)
    assert.equal(view.breakdown.billing.output, 13_000)
    assert.equal(view.breakdown.billing.cacheWrite, 2_000)

    // Top tools includes both shell and read_file with exact call counts
    const shellTool = view.breakdown.topTools.find((t) => t.name === 'shell')
    const readTool = view.breakdown.topTools.find((t) => t.name === 'read_file')
    assert.ok(shellTool && shellTool.calls === 1 && shellTool.tokens > 0)
    assert.ok(readTool && readTool.calls === 1 && readTool.tokens > 0)

    // Per-project composition is attached
    const codexProj = view.projects.find((p) => p.name === 'comp-codex')
    assert.ok(codexProj && codexProj.composition && codexProj.composition.totalAttributed === 100_000)
    assert.equal(codexProj.composition.toolCallCount, 1)

    // Strict JSON check: zero undefined / NaN / Infinity values anywhere (Orca IPC rejects non-JSON)
    const assertStrictJson = (val: unknown, loc = 'root'): void => {
      if (val === null) return
      const kind = typeof val
      if (kind === 'string' || kind === 'boolean') return
      if (kind === 'number') {
        assert.ok(Number.isFinite(val), `Non-finite number at ${loc}: ${String(val)}`)
        return
      }
      assert.equal(kind, 'object', `Non-JSON value (${kind}) at ${loc}`)
      if (Array.isArray(val)) {
        val.forEach((item, idx) => assertStrictJson(item, `${loc}[${idx}]`))
        return
      }
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        assert.notEqual(v, undefined, `Own property with undefined value at ${loc}.${k}`)
        assertStrictJson(v, `${loc}.${k}`)
      }
    }

    assertStrictJson(view, 'usageView')
    // Also verify empty/zero-token range returns strict JSON (composition: null, never undefined)
    const emptyView = collector.buildUsageView('today', 'nonexistent-agent')
    assertStrictJson(emptyView, 'emptyView')
  } finally {
    await fs.rm(tmpBase, { recursive: true, force: true })
  }
})
