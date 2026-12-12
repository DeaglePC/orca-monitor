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
import { estimateCostUsd } from './pricing'
import { TokenCollector } from './token-collector'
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
