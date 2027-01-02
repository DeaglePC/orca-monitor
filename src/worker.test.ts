import { panelRequest } from './panel-test-client'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { AlertMonitor } from './alerts'
import { findWindowsOrcaCli, OrcaCliRunner } from './orca-paths'
import { BotAvatarLoader } from './avatar-loader'
import {
  MachineCollector,
  isValidProbeTarget,
  posixProbeArgs,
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

// Keep discovery in tests independent of the developer's real hosts and paired devices.
class TestCli extends OrcaCliRunner {
  readonly commands: string[] = []
  constructor(private responses: Record<string, unknown> = {}) {
    super()
  }

  override async runJson<T>(args: readonly string[]): Promise<T | null> {
    this.commands.push(args.join(' '))
    return (this.responses[args.join(' ')] as T) ?? null
  }
}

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
      cliRunner: new TestCli(),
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
      settings: { remoteProbeEnabled: true },
      results: {
        'project.list': { projects: [] },
        'workspace.list': { workspaces: [], truncated: false },
        'agents.list': { agents: [{ terminalId: 't1', sessionId: 's1', title: 'Demo', agent: 'codex', state: 'done', stateStartedAt: 1000 }] },
        'terminal.focus': { focused: true },
        'workspace.open': { opened: true },
        'agent.listSessions': { sessions: [], truncated: false }
      }
    })
    const worker = await mountWorker(workerModule, { host })

    const snap = await panelRequest(worker, 'monitor.getSnapshot', { range: '7d', agent: 'all' })
    assert.equal(snap.range, '7d')
    assert.equal(snap.budgets, null)
    assert.ok(Array.isArray(snap.machines))
    assert.ok(snap.machines.length >= 1)
    assert.equal(snap.machines[0].id, 'local')

    const skipped = await worker.request('monitor.testMachine', { mode: 'ssh', target: 'not-connected' })
    assert.equal(skipped.code, 'disabled')
    const machines = await panelRequest(worker, 'monitor.exportCsv', { kind: 'machines' })
    assert.ok(machines.csv.startsWith('Machine,Kind,Status'))
    assert.ok(!machines.csv.includes(snap.settings.peerTelemetryToken!))
    const missing = await panelRequest(worker, 'monitor.getTick', { source: 'custom:removed' })
    assert.equal(missing.sourceId, 'custom:removed')
    assert.ok(missing.sourceError)
    assert.ok(missing.machines.length >= 1)
    const reset = await panelRequest(worker, 'monitor.getSnapshot', { source: 'custom:removed' })
    assert.equal(reset.sourceId, 'local')
    await assert.rejects(
      () => panelRequest(worker, 'monitor.exportCsv', { source: 'custom:removed', kind: 'projects' }),
      /Unknown remote machine/
    )
    const tick = await panelRequest(worker, 'monitor.getTick', { source: 'local', range: 'today', agent: 'codex' })
    assert.equal(tick.sourceError, null)
    assert.equal(tick.range, 'today')
    assert.equal(tick.agentFilter, 'codex')
    const focused = await worker.request('monitor.openWorkspace', { workspaceId: 'w1', sessionId: 's1' })
    assert.equal(focused.focused, true)
    assert.equal(host.callsOf('workspace.open').length, 0)
    const fallback = await worker.request('monitor.openWorkspace', { workspaceId: 'w1', sessionId: 'gone' })
    assert.equal(fallback.focused, false)
    assert.equal(host.callsOf('workspace.open').length, 1)
    assert.equal(host.callsOf('notifications.show').length, 0)

    const avRes = await worker.request('monitor.getBotAvatars', {})
    assert.ok(avRes && typeof avRes.avatars === 'object')

    const saved = await worker.request('monitor.saveCustomMachine', {
      name: 'gpu-box',
      mode: 'ssh',
      target: 'ubuntu@10.0.0.5'
    })
    assert.equal(saved.ok, true)
    assert.equal(saved.machines.length, 1)

    const csvRes = await panelRequest(worker, 'monitor.exportCsv', { range: '7d', kind: 'bots' })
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

test('the viewer remembers hidden discoveries across reloads and restores just the selected ID', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-visibility-'))
  const cli = new TestCli({
    'host list --json': { hosts: [{ id: 'ssh-mm', kind: 'ssh', name: 'mm', sshHost: '-offline' }] },
    'environment list --json': { environments: [{ id: 'mac', name: 'MacMini' }] },
    '--environment mac diagnostics memory --json': { app: { memory: 1024 } }
  })
  const host = mockHost({
    settings: { remoteProbeEnabled: true },
    storage: { hiddenMachines: [null, { id: 'local', name: 'Bad', kind: 'ssh' }, { id: 'wrong', kind: 'custom' }] }
  })
  const mount = () => {
    workerModule.setWorkerDepsForTest({
      disablePolling: true,
      tokenCollector: new TokenCollector({ orcaDataDir: base, homeDir: base }),
      machineCollector: new MachineCollector({ orcaDataDir: base, cliRunner: cli, isRemoteProbeEnabled: () => true })
    })
    return mountWorker(workerModule, { host })
  }
  let worker = await mount()
  try {
    const first = await panelRequest(worker, 'monitor.getSnapshot', {})
    assert.deepEqual(first.hiddenMachines, [])
    assert.equal(first.fleet.totalMachines, 3)
    for (const id of ['local', 'missing']) {
      await assert.rejects(() => worker.request('monitor.setMachineHidden', { id, hidden: true }), /automatically discovered/)
    }
    await Promise.all(['ssh-mm', 'env:mac'].map(id => worker.request('monitor.setMachineHidden', { id, hidden: true })))
    const hidden = [
      { id: 'ssh-mm', name: 'mm', kind: 'ssh' },
      { id: 'env:mac', name: 'MacMini', kind: 'environment' }
    ]
    assert.deepEqual(host.data().storage.hiddenMachines, hidden)
    const tick = await panelRequest(worker, 'monitor.getTick', { source: 'missing' })
    assert.deepEqual(tick.hiddenMachines, hidden)
    assert.deepEqual(tick.machines.map(m => m.id), ['local'])
    assert.equal(tick.fleet.totalMachines, 1)
    assert.ok(!(await panelRequest(worker, 'monitor.exportCsv', { kind: 'machines' })).csv.includes('MacMini'))

    await worker.deactivate()
    worker = await mount()
    const reloaded = await panelRequest(worker, 'monitor.getSnapshot', { forceRefresh: true })
    assert.deepEqual(reloaded.hiddenMachines, hidden)
    assert.deepEqual(reloaded.machines.map(m => m.id), ['local'])
    assert.equal(cli.commands.filter(cmd => cmd.startsWith('--environment')).length, 1)
    await worker.request('monitor.setMachineHidden', { id: 'env:mac', hidden: false })
    const restored = await panelRequest(worker, 'monitor.getTick', {})
    assert.deepEqual(restored.hiddenMachines, [hidden[0]])
    assert.deepEqual(restored.machines.map(m => m.id), ['local', 'env:mac'])
    assert.equal(restored.fleet.totalMachines, 2)
    assert.equal(host.data().storage.customMachines, undefined)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    await fs.rm(base, { recursive: true, force: true })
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

test('remote LAN peer serves authenticated /telemetry, /tokens, /tokens/tick, /avatars to another Pulse Monitor worker', async () => {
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
    const remoteMachines = new MachineCollector({ cliRunner: new TestCli(), orcaDataDir: path.join(tmpRemote, 'orca'), isRemoteProbeEnabled: () => false })
    await remoteMachines.sampleAll(true)

    const remoteUsage = remoteTokens.buildUsageView('7d', 'all')
    let preferences: Record<string, string | boolean> = {}
    peerServer = new WideDashboardServer({
      getTick: async () => { throw new Error('not used') },
      testMachine: async () => { throw new Error('not used') },
      getPreferences: async () => preferences,
      setPreferences: async (input) => {
        preferences = input
        return { ok: true }
      },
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
      setMachineHidden: async (id, hidden) => {
        assert.equal(id, 'env:mac')
        assert.equal(hidden, false)
        return { ok: true }
      },
      probeMachinesNow: async () => ({ ok: true, generatedAt: Date.now() }),
      openWorkspace: async () => ({ ok: false }),
      exportCsv: async () => ({ filename: 'x.csv', csv: '' }),
      getPeerTelemetry: () => remoteMachines.getLocalTelemetryForPeer(),
      getPeerTokenSnapshot: async (opts) => {
        const view = remoteTokens.buildUsageView(opts.range || '7d', opts.agent || 'all', opts.focusDate || undefined)
        return {
          schemaVersion: 1,
          generatedAt: Date.now(),
          hostname: 'Mac-Mini-M4',
          range: opts.range || '7d',
          agentFilter: opts.agent || 'all',
          focusDate: view.focusDate,
          focusSummary: view.focusSummary,
          previousSummary: view.previousSummary,
          sessions: view.sessions,
          heatmapStart: view.heatmapStart,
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
        const view = remoteTokens.buildUsageView(opts.range || '7d', opts.agent || 'all', opts.focusDate || undefined)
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
      getPeerBotAvatars: async () => ({ avatars: {
        'bot-remote-1': 'data:image/png;base64,AAAA',
        jpeg: 'data:image/jpeg;base64,AA==',
        webp: 'data:image/webp;base64,AAA=',
        network: 'https://example.invalid/image.png',
        svg: 'data:image/svg+xml;base64,AAAA',
        extra: 'data:image/png;base64,AAAA" title="extra',
        malformed: 'data:image/png;base64,AB=Z',
        large: 'data:image/png;base64,' + 'A'.repeat(87384),
        empty: 'data:image/png;base64,'
      } })
    }, '127.0.0.1')

    // Bind ephemeral port on peer server
    await peerServer.syncPeerTelemetryServer(true, 0, peerToken)
    const peerPort = peerServer.getPeerServerPort()
    assert.ok(peerPort > 0, 'Expected peer telemetry server to listen on an ephemeral port')

    const url = new URL(await peerServer.ensureWideServer({
      source: 'local', locale: 'zh-CN', range: '30d', tab: 'sessions', focusDate: '2026-12-01', expand: '0'
    }))
    assert.equal(url.searchParams.get('source'), 'local')
    assert.equal(url.searchParams.get('lang'), 'zh-CN')
    assert.equal(url.searchParams.get('tab'), 'sessions')
    assert.equal(url.searchParams.get('focusDate'), '2026-12-01')
    assert.equal(url.searchParams.get('expand'), '0')
    const rpc = async (name: string, input: unknown) => {
      const response = await fetch(new URL('/api/request', url), {
        method: 'POST',
        headers: { 'x-orca-monitor-token': url.searchParams.get('token')! },
        body: JSON.stringify({ name, input })
      })
      assert.equal(response.status, 200)
      return response.json() as Promise<{ output: unknown }>
    }
    await rpc('monitor.setPreferences', { theme: 'light', machineIssuesFirst: true, nested: { ignore: true } })
    assert.deepEqual((await rpc('monitor.getPreferences', {})).output, { theme: 'light', machineIssuesFirst: true })
    assert.deepEqual((await rpc('monitor.setMachineHidden', { id: 'env:mac', hidden: false })).output, { ok: true })
    const blocked = new WideDashboardServer({} as import('./wide-server').WideServerHandlers, '127.0.0.1')
    await blocked.syncPeerTelemetryServer(true, peerPort, peerToken)
    assert.equal(blocked.getPeerServerPort(), 0)
    assert.ok(blocked.getPeerServerError())
    await blocked.close()

    // Mount client worker (simulating Windows PC viewing Mac Mini over LAN)
    let savedCustom: import('./types').CustomMachineConfig[] = []
    const clientTokens = new TokenCollector({ orcaDataDir: tmpClient, homeDir: tmpClient })
    const clientMachines = new MachineCollector({
      cliRunner: new TestCli(),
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
      settings: { dailyCostLimitUsd: 35, remoteProbeEnabled: true },
      results: {
        'project.list': { projects: [] },
        'workspace.list': { workspaces: [], truncated: false },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false }
      }
    })
    const clientWorker = await mountWorker(workerModule, { host })

    const target = `http://127.0.0.1:${peerPort}/telemetry`
    const testOk = await clientWorker.request('monitor.testMachine', { mode: 'http', target, token: peerToken })
    const testFail = await clientWorker.request('monitor.testMachine', { mode: 'http', target, token: 'wrong' })
    assert.equal(testOk.ok, true)
    assert.equal(testFail.code, 'unauthorized')
    assert.equal(host.data().storage.customMachines, undefined)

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
    const localSnap = await panelRequest(clientWorker, 'monitor.getSnapshot', { range: '7d', source: 'local', forceRefresh: true })
    assert.equal(localSnap.sourceId, 'local')
    assert.equal(localSnap.budgets?.dailyCostLimitUsd, 35)
    assert.equal(localSnap.summary.totalTokens, 0)
    assert.ok(localSnap.tokenSources.some((s) => s.id === 'custom:mac-mini' && s.status === 'online'))

    // Switch Token Dashboard to Mac Mini -> receives Mac Mini's 42,500 tokens & project!
    const remoteSnap = await panelRequest(clientWorker, 'monitor.getSnapshot', { range: '7d', source: 'custom:mac-mini' })
    assert.equal(remoteSnap.sourceId, 'custom:mac-mini')
    assert.equal(remoteSnap.sourceName, 'Mac Mini')
    assert.equal(remoteSnap.sourceKind, 'lan-http')
    assert.ok(!('budgets' in remoteSnap))
    assert.equal(remoteSnap.sourceError, null)
    assert.equal(remoteSnap.summary.totalTokens, remoteUsage.summary.totalTokens)
    assert.equal(remoteSnap.summary.totalTokens, 42500)
    assert.ok(remoteSnap.breakdown)
    assert.equal(remoteSnap.breakdown.billing.cacheRead, 30000)
    assert.ok(remoteSnap.projects.some((p) => p.name === 'mac-app'))

    const focusDate = remoteUsage.heatmap.find((d) => d.tokens > 0)!.date
    const focused = await panelRequest(clientWorker, 'monitor.getSnapshot', { source: 'custom:mac-mini', range: '7d', focusDate })
    assert.equal(focused.focusSummary?.totalTokens, 42500)
    const sessionCsv = await panelRequest(clientWorker, 'monitor.exportCsv', { source: 'custom:mac-mini', kind: 'sessions', focusDate, search: 'RM-1' })
    assert.ok(sessionCsv.csv.includes('rm-1'))
    const filtered = await panelRequest(clientWorker, 'monitor.exportCsv', { source: 'custom:mac-mini', kind: 'projects', search: 'missing' })
    assert.equal(filtered.csv.split('\n').length, 1)
    const [remoteTick, localTick] = await Promise.all([
      panelRequest(clientWorker, 'monitor.getTick', { source: 'custom:mac-mini', range: '7d', focusDate }),
      panelRequest(clientWorker, 'monitor.getTick', { source: 'local', range: 'today', agent: 'claude' })
    ])
    assert.equal(remoteTick.summary.totalTokens, 42500)
    assert.equal(remoteTick.focusDate, focusDate)
    assert.equal(remoteTick.range, '7d')
    assert.equal(localTick.range, 'today')
    assert.equal(localTick.agentFilter, 'claude')
    assert.equal(localTick.summary.totalTokens, 0)

    // Fetch remote bot avatars over LAN
    const remoteAv = await clientWorker.request('monitor.getBotAvatars', { source: 'custom:mac-mini' })
    assert.equal(remoteAv.sourceId, 'custom:mac-mini')
    assert.ok(!remoteAv.unavailable)
    assert.equal(remoteAv.avatars['bot-remote-1'], 'data:image/png;base64,AAAA')
    assert.deepEqual(Object.keys(remoteAv.avatars).sort(), ['bot-remote-1', 'jpeg', 'webp'])
    const wrongLengthMatched = await clientWorker.request('monitor.testMachine', {
      mode: 'http', target, token: 'x'.repeat(peerToken.length)
    })
    assert.equal(wrongLengthMatched.code, 'unauthorized')

    // Export CSV for remote peer includes host slug in filename
    const csv = await panelRequest(clientWorker, 'monitor.exportCsv', { range: '7d', source: 'custom:mac-mini', kind: 'projects' })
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

    // Editing a target must not assign the old machine's history to the new one.
    savedCustom[0].target = `http://127.0.0.1:${peerPort}/missing`
    const changedHost = (await clientMachines.sampleAll(true)).machines.find(m => m.id === 'custom:mac-mini')
    assert.equal(changedHost?.status, 'offline')
    assert.equal(changedHost?.lastSeenAt, 0)
    assert.equal(changedHost?.history.cpu.length, 0)
    await peerServer.close()
    const failedAv = await clientWorker.request('monitor.getBotAvatars', { source: 'custom:mac-mini', forceRefresh: true })
    assert.equal(failedAv.unavailable, true)
    const failedTick = await panelRequest(clientWorker, 'monitor.getTick', { source: 'custom:mac-mini' })
    assert.ok(failedTick.sourceError?.startsWith('peer_unreachable:'))
    assert.ok(failedTick.machines.some(m => m.id === 'local'))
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

test('probe target validation prevents passing options as an SSH host', () => {
  assert.equal(isValidProbeTarget('ssh', 'dev@workstation'), true)
  assert.equal(isValidProbeTarget('ssh', '-bad'), false)
  assert.equal(isValidProbeTarget('http', 'http://name:password@example.com'), false)
  assert.equal(isValidProbeTarget('http', 'host:19680/telemetry'), true)
})

test('SSH requires an already trusted key and WSL validates every distribution argument', () => {
  for (const target of ['', '-bad', 'two words', ' leading', 'trailing ', 'tab\tname', 'bad\x00', 'bad\x7f']) {
    assert.throws(() => posixProbeArgs(target, false, 4000), /Invalid SSH/)
    assert.throws(() => posixProbeArgs(target, true, 4000), /Invalid WSL/)
  }
  const ssh = posixProbeArgs('dev@workstation', false, 4000)
  assert.ok(ssh.includes('StrictHostKeyChecking=yes'))
  assert.ok(ssh.includes('UpdateHostKeys=no'))
  assert.ok(ssh.includes('BatchMode=yes'))
  assert.deepEqual(ssh.slice(-3, -1), ['--', 'dev@workstation'])
  assert.deepEqual(posixProbeArgs('Ubuntu-24.04', true, 4000).slice(0, 3), ['-d', 'Ubuntu-24.04', '--'])
})

test('without opt-in even a forced refresh skips remote discovery and saved peers', async () => {
  const cliRunner = new TestCli()
  let reads = 0
  const collector = new MachineCollector({
    cliRunner,
    getCustomMachines: () => { reads++; return [] }
  })
  for (const force of [false, true]) {
    assert.deepEqual((await collector.sampleAll(force)).machines.map(m => m.id), ['local'])
  }
  assert.equal(reads, 0)
  assert.ok(cliRunner.commands.every(command => command === 'diagnostics memory --json'))
  assert.equal((await collector.testMachine({ mode: 'ssh', target: 'demo' })).code, 'disabled')
  assert.equal((await collector.testMachine({ mode: 'http', target: 'localhost' })).code, 'disabled')
})

test('Windows prefers the packaged CLI and never launches the desktop executable from the app directory', async () => {
  const appDir = await fs.mkdtemp(path.join(os.tmpdir(), 'Orca app-'))
  try {
    const bin = path.join(appDir, 'resources', 'bin')
    const other = path.join(appDir, 'other')
    await fs.mkdir(bin, { recursive: true })
    await fs.mkdir(other)
    await fs.writeFile(path.join(appDir, 'orca.exe'), '')
    const searchPath = `.;${appDir};"${other}"`
    assert.equal(await findWindowsOrcaCli(appDir, searchPath), null)
    await fs.writeFile(path.join(other, 'orca.exe'), '')
    assert.equal(await findWindowsOrcaCli(appDir, searchPath), path.join(other, 'orca.exe'))
    await fs.writeFile(path.join(bin, 'orca.exe'), '')
    assert.equal(await findWindowsOrcaCli(appDir, searchPath), path.join(bin, 'orca.exe'))
  } finally {
    await fs.rm(appDir, { recursive: true, force: true })
  }
})

test('a paired server listed as a host survives a failed environment lookup and is probed once', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-hosts-'))
  try {
    const responses: Record<string, unknown> = {
      'host list --json': { hosts: [{ kind: 'environment', id: 'mac', name: 'Mac' }] },
      '--environment mac diagnostics memory --json': { app: { memory: 1024 } }
    }
    const cliRunner = new TestCli(responses)
    const collector = new MachineCollector({ cliRunner, orcaDataDir: base, isRemoteProbeEnabled: () => true })
    const first = await collector.sampleAll(true)
    assert.deepEqual(first.machines.map(m => m.id), ['local', 'env:mac'])
    assert.equal(first.machines[1].status, 'degraded')
    responses['environment list --json'] = { environments: [{ id: 'mac', name: 'Studio Mac' }] }
    const second = await collector.sampleAll(true)
    assert.deepEqual(second.machines.map(m => m.id), ['local', 'env:mac'])
    assert.equal(second.machines[1].name, 'Studio Mac')
    assert.equal(cliRunner.commands.filter(cmd => cmd.startsWith('--environment')).length, 2)
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('when the CLI is unavailable, saved pairings remain bindable without exposing or probing credentials', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-pairing-'))
  try {
    await fs.writeFile(path.join(base, 'orca-environments.json'), JSON.stringify({
      version: 1,
      environments: [null, { id: 5 }, { id: 'mac', name: 'Mac mini', endpoints: [{ deviceToken: 'private-token' }] }]
    }))
    await fs.writeFile(path.join(base, 'orca-devices.json'), JSON.stringify([
      { scope: 'runtime', deviceId: 'desktop', orcaAccount: { computer: 'Desktop' } },
      { scope: 'mobile', deviceId: 'phone' }
    ]))
    const responses: Record<string, unknown> = {}
    const cliRunner = new TestCli(responses)
    let enabled = false
    const collector = new MachineCollector({ cliRunner, orcaDataDir: base, isRemoteProbeEnabled: () => enabled })
    assert.equal((await collector.sampleAll(true)).machines.length, 1)
    enabled = true
    const result = await collector.sampleAll(true)
    assert.deepEqual(result.machines.slice(1).map(m => [m.id, m.name, m.status]), [
      ['env:mac', 'Mac mini', 'paired-only'], ['paired:desktop', 'Desktop', 'paired-only']
    ])
    assert.ok(!JSON.stringify(result).includes('private-token'))
    assert.ok(!cliRunner.commands.some(cmd => cmd.startsWith('--environment')))
    responses['environment list --json'] = { environments: [] }
    assert.deepEqual((await collector.sampleAll(true)).machines.map(m => m.id), ['local', 'paired:desktop'])
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('process-only diagnostics do not inflate host memory or CPU totals', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-fleet-'))
  try {
    const cliRunner = new TestCli({
      'environment list --json': { environments: [{ id: 'partial' }] },
      '--environment partial diagnostics memory --json': { app: { cpu: 0.5, memory: 2 * 1024 ** 3 } }
    })
    const collector = new MachineCollector({ cliRunner, orcaDataDir: base, isRemoteProbeEnabled: () => true })
    const { machines, fleet } = await collector.sampleAll(true)
    assert.equal(fleet.onlineMachines, 2)
    assert.equal(fleet.fullMetricsMachines, 1)
    assert.equal(fleet.totalCpuCores, machines[0].cpuCores)
    assert.equal(fleet.usedMemBytes, machines[0].memory.usedBytes)
    assert.equal(machines[1].status, 'degraded')
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('bound SSH and WSL hosts are not duplicated as standalone HTTP machines', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-bind-'))
  try {
    let enabled = true
    const ids = ['ssh:test', 'wsl:test']
    const cliRunner = new TestCli({ 'host list --json': { hosts: ids.map(id => ({ id })) } })
    const collector = new MachineCollector({
      cliRunner, orcaDataDir: base, isRemoteProbeEnabled: () => enabled,
      getCustomMachines: () => ids.map(id => ({
        id: 'config-' + id, linkedDeviceId: id, name: id, mode: 'http', target: '127.0.0.1:0'
      }))
    })
    await collector.sampleAll(true)
    assert.deepEqual(collector.getHttpPeers().map(peer => peer.id), ids)
    enabled = false
    assert.deepEqual(collector.getHttpPeers(), [])
    assert.equal(collector.getHttpPeerById(ids[0]), null)
    const calls = cliRunner.commands.length
    assert.equal((await collector.sampleAll(true)).machines.length, 1)
    assert.ok(cliRunner.commands.slice(calls).every(command => command === 'diagnostics memory --json'))
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('budget and bot spike alerts are opt-in, fire once per period and exclude zero baselines', () => {
  const monitor = new AlertMonitor()
  const now = new Date(2026, 4, 8, 12).getTime()
  const usage = () => ({
    dailyCostUsd: 6, monthlyCostUsd: 18, dailyTokens: 400, monthlyTokens: 500,
    bots: [
      { id: '1', name: 'Builder', today: 300, yesterday: 150 },
      { id: '2', name: 'New bot', today: 500, yesterday: 0 }
    ]
  })
  assert.deepEqual(monitor.evaluate([], () => { throw new Error('unexpected usage scan') }, now), [])
  monitor.configure({
    dailyCostLimitUsd: 5, monthlyCostLimitUsd: 18, dailyTokenLimit: 400, monthlyTokenLimit: 500, botSpikePercent: 100
  }, 'en')
  assert.equal(monitor.evaluate([], usage, now).length, 5)
  assert.equal(monitor.evaluate([], usage, now + 3600000).length, 0)
  assert.equal(monitor.evaluate([], usage, now + 86400000).length, 3)
})

test('resource alerts require new, sustained samples and debounce each direction of status change', () => {
  const monitor = new AlertMonitor()
  monitor.configure({
    cpuAlertPercent: 90, memoryAlertPercent: 80, machineStatusAlerts: true, resourceAlertDurationSec: 30, alertCooldownMin: 1
  }, 'en')
  const sample = (sec: number, status = 'online', value = 99) => {
    const time = 10000 + sec * 1000
    const m = {
      id: '1', name: 'Test', collectedAt: time, status, cpu: { usagePercent: value }, memory: { usagePercent: value }
    } as import('./types').MachineMetrics
    return monitor.evaluate([m], () => { throw new Error('unexpected usage scan') }, time)
  }
  assert.equal(sample(0).length, 0)
  assert.equal(sample(25, 'online', 5).length, 0)
  assert.equal(sample(30).length, 0)
  assert.equal(sample(60).length, 2)
  assert.equal(sample(65).length, 0)
  assert.equal(sample(70, 'offline').length, 1)
  assert.equal(sample(71, 'offline').length, 0)
  assert.equal(sample(90).length, 1)
  assert.equal(sample(100, 'offline').length, 0)
  assert.equal(sample(110, 'degraded').length, 0)
  assert.equal(sample(150, 'degraded').length, 0)
})

test('an enabled local budget routes a localized alert through the declared notification capability', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-alerts-'))
  const collector = new TokenCollector({ orcaDataDir: base, homeDir: base })
  collector.sampleLiveSpeed = async () => ({ timestamp: Date.now(), totalTps: 51, outputTps: 35, activeStreams: 1 })
  collector.getAlertUsage = () => ({
    dailyTokens: 120, dailyCostUsd: 1, monthlyTokens: 120, monthlyCostUsd: 1, bots: []
  })
  const host = mockHost({
    settings: { dailyTokenLimit: 100, language: 'zh-CN' },
    results: {
      'notifications.show': { delivered: true },
      'statusBar.update': { ok: true }
    }
  })
  workerModule.setWorkerDepsForTest({
    tokenCollector: collector,
    machineCollector: new MachineCollector({ cliRunner: new TestCli(), orcaDataDir: base }),
    avatarLoader: new BotAvatarLoader({ orcaDataDir: base, homeDir: base })
  })
  const worker = await mountWorker(workerModule, { host })
  try {
    const deadline = Date.now() + 3000
    while (!worker.posts.length && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 15))
    }
    const snapshot = await panelRequest(worker, 'monitor.getSnapshot', { range: 'all', agent: 'claude' })
    assert.equal(snapshot.settings.remoteProbeEnabled, false)
    assert.deepEqual(snapshot.budgets, {
      dailyTokens: 120, dailyCostUsd: 1, monthlyTokens: 120, monthlyCostUsd: 1,
      dailyTokenLimit: 100, monthlyTokenLimit: 0, dailyCostLimitUsd: 0, monthlyCostLimitUsd: 0
    })
    assert.ok(JSON.stringify(host.callsOf('statusBar.update')).includes('51/s'))
    assert.equal(host.callsOf('notifications.show').length, 1)
    assert.ok(JSON.stringify(host.callsOf('notifications.show')).includes('今日'))
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('a stale form cannot save a new remote configuration after probes are disabled', async () => {
  const host = mockHost({ settings: { remoteProbeEnabled: false } })
  workerModule.setWorkerDepsForTest({ disablePolling: true })
  const worker = await mountWorker(workerModule, { host })
  try {
    const avatars = await worker.request('monitor.getBotAvatars', { source: 'custom:missing' })
    assert.equal(avatars.unavailable, true)
    for (const action of ['open', 'find', 'connect', 'poll'] as const) {
      const reply = await worker.request('monitor.lanPairing', { action, target: 'http://192.168.1.10:19680' })
      assert.equal(reply.error, 'disabled')
      assert.equal(reply.openUntil, 0)
    }
    assert.deepEqual(host.data().secrets, {})
    await assert.rejects(
      () => worker.request('monitor.saveCustomMachine', { mode: 'ssh', name: 'Demo', target: 'demo' }),
      /Remote probes disabled/
    )
    assert.equal(host.data().storage.customMachines, undefined)
  } finally {
    await worker.deactivate()
  }
})
