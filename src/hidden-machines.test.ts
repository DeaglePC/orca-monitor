import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { MachineCollector } from './machine-collector'
import { OrcaCliRunner } from './orca-paths'

class DiscoveryCli extends OrcaCliRunner {
  probes = 0
  diagnostics: () => unknown = () => ({ app: { memory: 1024 } })

  override async runJson<T>(args: readonly string[]): Promise<T | null> {
    switch (args.join(' ')) {
      case 'host list --json':
        // Invalid targets are rejected before invoking SSH or WSL.
        return { hosts: [
          { id: 'ssh-123', kind: 'ssh', name: 'mm', sshHost: '-offline' },
          { id: 'wsl:demo', kind: 'wsl', name: 'Demo', distro: '-offline' }
        ] } as T
      case 'environment list --json':
        return { environments: [
          { id: 'mac', name: 'MacMini', endpoints: [{ endpoint: 'ws://192.168.1.14' }] }
        ] } as T
      case '--environment mac diagnostics memory --json':
        this.probes++
        return this.diagnostics() as T
      default:
        return null
    }
  }
}

test('hidden discoveries leave fleet totals and LAN candidates immediately and skip future probes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-hidden-'))
  try {
    await fs.writeFile(path.join(dir, 'orca-devices.json'), JSON.stringify([
      { scope: 'runtime', deviceId: 'mac', name: 'MacMini' }
    ]))
    const cli = new DiscoveryCli()
    const collector = new MachineCollector({
      cliRunner: cli, orcaDataDir: dir, isRemoteProbeEnabled: () => true
    })
    const first = await collector.sampleAll(true)
    assert.equal(first.fleet.totalMachines, 5)
    assert.equal(first.fleet.onlineMachines, 2)
    assert.equal(collector.getLanCandidates().length, 1)

    collector.setHiddenMachineIds(new Set(['ssh-123', 'env:mac']))
    const current = collector.getCurrentMachines()
    assert.deepEqual(current.machines.map(m => m.id), ['local', 'wsl:demo', 'paired:mac'])
    assert.equal(current.fleet.onlineMachines, 1)
    assert.equal(current.fleet.totalMachines, 3)
    assert.deepEqual(collector.getLanCandidates(), [])

    collector.setHiddenMachineIds(new Set(['ssh-123', 'env:mac', 'wsl:demo', 'paired:mac']))
    assert.deepEqual((await collector.sampleAll(true)).machines.map(m => m.id), ['local'])
    assert.equal(collector.getCurrentMachines().fleet.pairedOnlyMachines, 0)
    assert.equal(cli.probes, 1)
    assert.deepEqual(collector.getLanCandidates(), [])

    collector.setHiddenMachineIds(new Set(['ssh-123', 'wsl:demo', 'paired:mac']))
    const restored = await collector.sampleAll(true)
    assert.deepEqual(restored.machines.map(m => m.id), ['local', 'env:mac'])
    assert.equal(restored.machines[1].history.timestamps.length, 1)
    assert.equal(cli.probes, 2)
    assert.equal(collector.getLanCandidates().length, 1)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('saved probes and the local machine take precedence over hidden discovery IDs', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-hidden-'))
  try {
    const cli = new DiscoveryCli()
    const collector = new MachineCollector({
      cliRunner: cli, orcaDataDir: dir, isRemoteProbeEnabled: () => true,
      getCustomMachines: () => [
        { id: 'bound', name: 'Office', mode: 'ssh', target: '-offline', linkedDeviceId: 'env:mac' },
        { id: 'own', name: 'Home', mode: 'ssh', target: '-offline' }
      ]
    })
    collector.setHiddenMachineIds(new Set(['local', 'ssh-123', 'wsl:demo', 'env:mac', 'custom:own']))
    const result = await collector.sampleAll(true)
    assert.deepEqual(result.machines.map(m => m.id), ['local', 'env:mac', 'custom:own'])
    assert.equal(result.machines[1].customConfigId, 'bound')
    assert.equal(cli.probes, 0)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('hiding a machine during a probe discards the late result even after restoring', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-hidden-'))
  try {
    const cli = new DiscoveryCli()
    const collector = new MachineCollector({
      cliRunner: cli, orcaDataDir: dir, isRemoteProbeEnabled: () => true
    })
    const others = new Set(['ssh-123', 'wsl:demo'])
    collector.setHiddenMachineIds(others)
    await collector.sampleAll(true)
    cli.diagnostics = () => {
      collector.setHiddenMachineIds(new Set([...others, 'env:mac']))
      return { app: { memory: 2048 } }
    }
    assert.deepEqual((await collector.sampleAll(true)).machines.map(m => m.id), ['local'])
    cli.diagnostics = () => null
    collector.setHiddenMachineIds(others)
    const { machines } = await collector.sampleAll(true)
    assert.equal(machines[1].status, 'offline')
    assert.equal(machines[1].memory.usedBytes, 0)
    assert.deepEqual(machines[1].history.timestamps, [])
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
