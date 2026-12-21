import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { MachineCollector } from './machine-collector'
import { OrcaCliRunner } from './orca-paths'
import type { CustomMachineConfig } from './types'

class PairingCli extends OrcaCliRunner {
  environments: unknown[] | null = []
  override async runJson<T>(args: readonly string[]): Promise<T | null> {
    if (args.join(' ') === 'environment list --json' && this.environments) {
      return { environments: this.environments } as T
    }
    return null
  }
}

test('LAN candidates come only from direct private CLI endpoints while discovery is enabled', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-lan-'))
  try {
    const cli = new PairingCli()
    const configs: CustomMachineConfig[] = []
    let enabled = true
    const collector = new MachineCollector({
      cliRunner: cli, orcaDataDir: dir, getCustomMachines: () => configs, isRemoteProbeEnabled: () => enabled
    })
    const mac = { id: 'mac', name: 'Mac', preferredEndpointId: 'direct', endpoints: [
      { endpoint: 'ws://10.0.0.1:8000' },
      { id: 'direct', kind: 'websocket', endpoint: 'wss://192.168.1.25:8123/' }
    ] }
    await fs.writeFile(path.join(dir, 'orca-environments.json'), JSON.stringify({ version: 1, environments: [mac] }))
    cli.environments = null
    await collector.sampleAll(true)
    assert.deepEqual(collector.getLanCandidates(), [])
    cli.environments = [
      mac, mac,
      { id: 'tunnel', connectionDependency: 'ssh-tunnel', endpoints: [{ endpoint: 'ws://10.0.0.1' }] },
      { id: 'relay', endpoints: [{ kind: 'relay', endpoint: 'ws://172.16.0.1:8888' }] },
      ...[
        'ws://127.0.0.1', 'ws://203.0.113.1', 'ws://172.32.0.1', 'ws://mac.local',
        'ws://user:pass@10.0.0.1', 'ws://10.0.0.1/relay', 'ws://10.0.0.1?key=value',
        'ws://10.0.0.1#fragment', 'http://10.0.0.1', 'ws://10.0.0.1:99999', 'ws://10.0.0.256'
      ].map((endpoint, i) => ({ id: String(i), endpoints: [{ endpoint }] }))
    ]
    const expected = [{ name: 'Mac', target: 'http://192.168.1.25:19680', linkedDeviceId: 'env:mac' }]
    await collector.sampleAll(true)
    assert.deepEqual(collector.getLanCandidates(), expected)
    cli.environments = null
    await collector.sampleAll(true)
    assert.deepEqual(collector.getLanCandidates(), expected)
    configs.push({ id: '1', name: 'Office', mode: 'ssh', target: 'office', linkedDeviceId: 'mac' })
    assert.deepEqual(collector.getLanCandidates(), [])
    configs.length = 0
    enabled = false
    assert.deepEqual(collector.getLanCandidates(), [])
    await collector.sampleAll(true)
    enabled = true
    assert.deepEqual(collector.getLanCandidates(), [])
    cli.environments = [mac]
    await collector.sampleAll(true)
    assert.deepEqual(collector.getLanCandidates(), expected)
    cli.environments = []
    await collector.sampleAll(true)
    assert.deepEqual(collector.getLanCandidates(), [])
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('only saved signed targets use the worker signer for collection and connection tests', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-signed-'))
  try {
    const cli = new PairingCli()
    cli.environments = [{ id: 'mac', endpoints: [{ endpoint: 'ws://10.0.0.12' }] }]
    const signed: string[] = []
    const signRequest = (url: string, method: string): string => {
      signed.push(method + ' ' + url)
      throw new Error('Stop before opening a socket')
    }
    const target = 'http://127.0.0.1:12345'
    const collector = new MachineCollector({
      cliRunner: cli, orcaDataDir: dir, isRemoteProbeEnabled: () => true, signRequest,
      getCustomMachines: () => [
        { id: 'a', name: 'Mac', mode: 'http', target, signed: true, linkedDeviceId: 'env:mac' },
        { id: 'b', name: 'Other', mode: 'http', target: 'http://127.0.0.1:12346', signed: true }
      ]
    })
    const { machines } = await collector.sampleAll(true)
    assert.equal(signed.length, 2)
    assert.equal(collector.getHttpPeerById('env:mac')?.token, signRequest)
    assert.equal(collector.getHttpPeerById('custom:b')?.token, signRequest)
    assert.deepEqual(collector.getLanCandidates(), [])
    assert.ok(machines.every(machine => !('token' in machine)))
    const unbound = await collector.testMachine({ mode: 'http', target: target + '/other', signed: true })
    assert.equal(unbound.code, 'unauthorized')
    assert.equal(signed.length, 2)
    await collector.testMachine({ mode: 'http', target: target + '/telemetry', signed: true })
    assert.equal(signed[2], 'GET ' + target + '/telemetry')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
