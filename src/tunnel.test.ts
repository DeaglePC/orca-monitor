import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { MachineCollector } from './machine-collector'
import { findWindowsOrcaCli, OrcaCliRunner } from './orca-paths'

class TunnelCli extends OrcaCliRunner {
  hosts: unknown[] | null = null
  environments: unknown[] | null = null
  probes: string[] = []
  override async runJson<T>(args: readonly string[]): Promise<T | null> {
    if (args[0] === 'host') return this.hosts ? { hosts: this.hosts } as T : null
    if (args[0] === 'environment') return this.environments ? { environments: this.environments } as T : null
    if (args[0] !== '--environment') return null
    this.probes.push(args.join(' '))
    return { app: { memory: 4096 } } as T
  }
}

test('Windows workers find the packaged CLI even when the runtime is installed in a separate directory', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-cli-'))
  try {
    const resources = path.join(dir, 'Orca', 'resources')
    const worker = path.join(dir, 'runtime')
    const cli = path.join(resources, 'bin', 'orca.exe')
    await fs.mkdir(path.dirname(cli), { recursive: true })
    await fs.writeFile(path.join(dir, 'Orca', 'orca.exe'), 'desktop')
    assert.equal(await findWindowsOrcaCli(worker, path.dirname(resources), resources), null)
    await fs.writeFile(cli, 'cli')
    assert.equal(await findWindowsOrcaCli(worker, '', resources), cli)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('a forwarded Orca pairing stays visible without the CLI, then reconnects by environment ID only', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-forward-'))
  try {
    const cli = new TunnelCli()
    const forwarded = {
      id: 'lab', name: 'Lab', hostPlatform: 'linux', preferredEndpointId: 'forward',
      endpoints: [
        { id: 'lan', kind: 'websocket', endpoint: 'ws://192.168.1.8:8080' },
        { id: 'forward', kind: 'websocket', endpoint: 'ws://127.0.0.1:32010', deviceToken: 'private-token' }
      ]
    }
    await fs.writeFile(path.join(dir, 'orca-environments.json'), JSON.stringify({
      version: 1, environments: [forwarded, forwarded]
    }))
    const collector = new MachineCollector({ orcaDataDir: dir, cliRunner: cli, isRemoteProbeEnabled: () => true })
    const offline = await collector.sampleAll(true)
    const saved = offline.machines[1]
    assert.equal(saved.status, 'paired-only')
    assert.equal(saved.viaTunnel, true)
    assert.equal(saved.platform, 'linux')
    assert.equal(saved.probeTarget, null)
    assert.ok(!/private-token|32010|192\.168/.test(JSON.stringify(saved)))
    assert.deepEqual(cli.probes, [])

    cli.hosts = [{ id: 'other', name: 'Other', kind: 'environment' }]
    const partial = await collector.sampleAll(true)
    assert.deepEqual(partial.machines.map(m => m.id), ['local', 'env:other', 'env:lab'])
    assert.deepEqual(cli.probes, ['--environment other diagnostics memory --json'])

    cli.hosts = [{ id: 'lab', name: 'Lab', kind: 'environment', platform: 'unknown' }]
    cli.environments = [forwarded]
    const live = await collector.sampleAll(true)
    assert.deepEqual(live.machines.map(m => m.id), ['local', 'env:lab'])
    assert.equal(live.machines[1].viaTunnel, true)
    assert.equal(live.machines[1].platform, 'linux')
    assert.equal(live.machines[1].status, 'degraded')
    assert.deepEqual(cli.probes.slice(1), ['--environment lab diagnostics memory --json'])
    assert.deepEqual(collector.getLanCandidates(), [])
    assert.deepEqual(collector.getTokenSources().map(s => s.id), ['local'])
    assert.ok(!/private-token|32010|192\.168/.test(JSON.stringify(live.machines[1])))
    collector.setHiddenMachineIds(new Set(['env:lab']))
    assert.equal((await collector.sampleAll(true)).machines.length, 1)
    assert.equal(cli.probes.length, 2)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('a tunnel hint requires a loopback WebSocket, not just a path, name or connection dependency', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-loopback-'))
  try {
    const cli = new TunnelCli()
    cli.environments = ['ws://localhost:18080', 'wss://[::1]:18081', 'ws://127.0.0.2:8080',
      'ws://localhost.example.test:8080', 'http://localhost:8080', 'ws://example.test/127.0.0.1', 'invalid'
    ].map((endpoint, i) => ({ id: String(i), connectionDependency: 'ssh-tunnel', endpoints: [{ endpoint }] }))
    const collector = new MachineCollector({ orcaDataDir: dir, cliRunner: cli, isRemoteProbeEnabled: () => true })
    const { machines } = await collector.sampleAll(true)
    assert.deepEqual(machines.filter(m => m.viaTunnel).map(m => m.id), ['env:0', 'env:1', 'env:2'])
    assert.deepEqual(collector.getLanCandidates(), [])
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
