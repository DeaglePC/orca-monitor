// Multi-machine CPU, Memory, Network, Disk & Orca diagnostics collector.
// Discovers and probes:
//   1. Local machine (macOS / Linux / Windows) + `orca diagnostics memory`
//   2. Orca SSH & WSL targets (`orca host list --json`)
//   3. Saved remote Orca servers (CLI listings, or local pairing metadata if unavailable)
//   4. Paired Orca clients (`orca-devices.json`)
//   5. User-configured SSH or LAN HTTP telemetry peers (persisted in plugin storage)

import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { isLanIPv4 } from './lan-auth'
import { execFileAsync, getOrcaDataDir, OrcaCliRunner } from './orca-paths'
import { fetchPeerJson, normalizePeerBaseUrl, type PeerAuth, PeerRequestError, resolvePeerEndpoint } from './peer-client'
import type {
  CustomMachineConfig,
  DiskVolume,
  FleetSummary,
  LanCandidate,
  MachineHistory,
  MachineKind,
  MachineMetrics,
  MachineStatus,
  ProbeInput,
  ProbeResult,
  TokenSourceInfo,
  WorktreeResourceItem
} from './types'

interface CpuTickSnapshot {
  user: number
  nice: number
  sys: number
  idle: number
  irq: number
  total: number
}

interface NetCounterSnapshot {
  timestamp: number
  rxBytes: number
  txBytes: number
}

interface DiskCounterSnapshot {
  timestamp: number
  diskMb: number
  diskXfrs: number
}

interface RemoteCpuCounterSnapshot {
  cpuUser: number
  cpuSys: number
  cpuTotal: number
}

interface OrcaDiagnosticsMemoryResult {
  app?: {
    main?: { cpu?: number; memory?: number }
    renderer?: { cpu?: number; memory?: number }
    other?: { cpu?: number; memory?: number }
    cpu?: number
    memory?: number
  }
  worktrees?: Array<{
    worktreeId?: string
    worktreeName?: string
    repoName?: string
    cpu?: number
    memory?: number
    sessions?: unknown[]
  }>
}

interface OrcaEnvironment {
  id?: string
  name?: string
  machineName?: string
  platform?: string
  lastSeenAt?: number
  connectionDependency?: string
  preferredEndpointId?: string
  endpoints?: Array<{ id?: string; kind?: string; endpoint?: string }>
}

type OrcaLanCandidate = Required<LanCandidate>

// Only use the private host in a direct CLI endpoint. Never retain the
// original pairing URL or try to connect to the Orca runtime port.
function lanTarget(env: OrcaEnvironment): string | null {
  if (env.connectionDependency || !Array.isArray(env.endpoints)) return null
  let fallback: string | null = null
  for (const entry of env.endpoints) {
    if (typeof entry?.endpoint !== 'string' || (entry.kind && entry.kind !== 'websocket')) continue
    const match = /^wss?:\/\/([\d.]+)(?::(\d{1,5}))?\/?$/i.exec(entry.endpoint)
    if (!match || !isLanIPv4(match[1]) || (match[2] && (+match[2] < 1 || +match[2] > 65535))) continue
    const target = `http://${match[1]}:19680`
    if (env.preferredEndpointId && entry.id === env.preferredEndpointId) return target
    fallback ??= target
  }
  return fallback
}

// The pairing store also contains private connection credentials. Only project
// display metadata, and never use a file-only entry to initiate a new connection.
async function readSavedEnvironments(dataDir: string): Promise<OrcaEnvironment[]> {
  try {
    const file = path.join(dataDir, 'orca-environments.json')
    const store = JSON.parse(await fs.readFile(file, 'utf8'))
    if (store?.version !== 1 || !Array.isArray(store.environments)) return []
    const rows: OrcaEnvironment[] = []
    for (const entry of store.environments) {
      if (typeof entry?.id !== 'string' || !entry.id.trim() ||
          typeof entry.name !== 'string' || !entry.name.trim() || 'kind' in entry) continue
      rows.push({ id: entry.id, name: entry.name })
    }
    return rows
  } catch {
    return []
  }
}

interface DiscoveredRemoteMachine {
  id: string
  name: string
  kind: MachineKind
  platform: string
  probeMode: 'ssh' | 'wsl' | 'orca-env' | 'http' | 'none'
  probeTarget: string | null
  token?: PeerAuth
  lastSeenAt?: number
  probeNote?: string | null
  customConfigId?: string | null
}

export interface PeerTelemetryResponse {
  schemaVersion: 1
  hostname: string
  platform: string
  arch: string
  cpuModel: string
  cpuCores: number
  uptimeSec: number
  ipAddress: string | null
  collectedAt: number
  cpu: MachineMetrics['cpu']
  memory: MachineMetrics['memory']
  network: MachineMetrics['network']
  disk: MachineMetrics['disk']
  orca: MachineMetrics['orca']
}

/** The same validation applies to test connections and saved configurations. */
export function isValidProbeTarget(mode: ProbeInput['mode'], target: string): boolean {
  if (mode === 'ssh') return isValidPosixTarget(target)
  if (typeof target !== 'string' || !target || /[\s\x00-\x1f\x7f-\x9f]/.test(target)) return false
  if (mode !== 'http') return false
  try {
    const url = new URL(target.includes('://') ? target : `http://${target}`)
    return /^https?:$/.test(url.protocol) && !!url.hostname && !url.username && !url.password && !url.search && !url.hash
  } catch {
    return false
  }
}

function isValidPosixTarget(target: string): boolean {
  return typeof target === 'string' && target.length > 0 && !target.startsWith('-') &&
    !target.includes('://') && !/[\s\x00-\x1f\x7f-\x9f]/.test(target)
}

// This also covers targets obtained from Orca discovery, which bypass the form.
export function posixProbeArgs(target: string, wsl: boolean, timeoutMs: number): string[] {
  if (!isValidPosixTarget(target)) throw new Error(wsl ? 'Invalid WSL distro' : 'Invalid SSH target')
  if (wsl) return ['-d', target, '--', 'sh', '-c', REMOTE_POSIX_PROBE_SCRIPT]
  return [
    '-o', 'BatchMode=yes',
    '-o', `ConnectTimeout=${Math.max(2, Math.round(timeoutMs / 1000))}`,
    '-o', 'StrictHostKeyChecking=yes',
    '-o', 'UpdateHostKeys=no',
    '-o', 'CheckHostIP=no',
    '--', target, REMOTE_POSIX_PROBE_SCRIPT
  ]
}

async function readPeerTelemetry(target: string, token: PeerAuth, timeoutMs: number): Promise<PeerTelemetryResponse> {
  const payload = await fetchPeerJson<PeerTelemetryResponse>(resolvePeerEndpoint(target, '/telemetry'), token, timeoutMs)
  if (!payload || !Number.isFinite(payload.cpu?.usagePercent) || !Array.isArray(payload.cpu.loadAvg)
      || !Number.isFinite(payload.memory?.usagePercent) || !Number.isFinite(payload.network?.rxBytesPerSec)
      || !Number.isFinite(payload.disk?.usagePercent) || !payload.orca) {
    throw new PeerRequestError('peer_invalid_response', 'Invalid telemetry response from peer')
  }
  return payload
}

const HISTORY_MAX = 60

// Single-command cross-OS POSIX telemetry snippet for SSH / WSL hosts (Linux & macOS).
const REMOTE_POSIX_PROBE_SCRIPT = [
  'OS=$(uname -s 2>/dev/null || echo unknown)',
  'ARCH=$(uname -m 2>/dev/null || echo unknown)',
  'HOST=$(hostname 2>/dev/null || echo remote)',
  'echo "OS=$OS"',
  'echo "ARCH=$ARCH"',
  'echo "HOST=$HOST"',
  'if [ "$OS" = "Linux" ]; then',
  '  echo "CORES=$(nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo 2>/dev/null || echo 1)"',
  '  echo "CPUMODEL=$(awk -F: \'/model name/{print $2; exit}\' /proc/cpuinfo 2>/dev/null | sed \'s/^ //\')"',
  '  echo "UPTIME=$(cut -d. -f1 /proc/uptime 2>/dev/null || echo 0)"',
  '  echo "LOAD=$(cut -d" " -f1-3 /proc/loadavg 2>/dev/null || echo 0 0 0)"',
  '  echo "CPUSTAT=$(head -n1 /proc/stat 2>/dev/null)"',
  '  echo "MEMINFO=$(awk \'/^(MemTotal|MemAvailable|MemFree|Buffers|Cached|SwapTotal|SwapFree):/{printf "%s=%s;", $1, $2}\' /proc/meminfo 2>/dev/null)"',
  '  echo "NET=$(awk \'NR>2 && $1 !~ /^lo:/ {gsub(/:/,"",$1); rx+=$2; tx+=$10; if($2>best){best=$2; iface=$1}} END{printf "%s %.0f %.0f", (iface?iface:"eth0"), rx, tx}\' /proc/net/dev 2>/dev/null)"',
  '  echo "DF=$(df -kP / 2>/dev/null | awk \'NR==2{print $1,$2,$3,$4,$5,$6}\')"',
  '  echo "DISKIO=$(awk \'$3 ~ /^(sd[a-z]|vd[a-z]|nvme[0-9]+n[0-9]+|xvd[a-z])$/ {r+=$6; w+=$10; ops+=$4+$8} END{printf "%.2f %.0f", (r+w)*512/1048576, ops}\' /proc/diskstats 2>/dev/null)"',
  'elif [ "$OS" = "Darwin" ]; then',
  '  echo "CORES=$(sysctl -n hw.ncpu 2>/dev/null || echo 1)"',
  '  echo "CPUMODEL=$(sysctl -n machdep.cpu.brand_string 2>/dev/null || echo Apple Silicon)"',
  '  BOOT=$(sysctl -n kern.boottime 2>/dev/null | sed -E \'s/.*sec = ([0-9]+).*/\\1/\')',
  '  NOW=$(date +%s)',
  '  echo "UPTIME=$((NOW - ${BOOT:-$NOW}))"',
  '  echo "LOAD=$(sysctl -n vm.loadavg 2>/dev/null | tr -d "{}" )"',
  '  echo "MACMEM=$(sysctl -n hw.memsize 2>/dev/null)"',
  '  echo "VMSTAT=$(vm_stat 2>/dev/null | tr "\\n" ";")"',
  '  echo "MACCPU=$(top -l 1 -n 0 2>/dev/null | awk -F: \'/CPU usage/{print $2; exit}\')"',
  '  echo "NET=$(netstat -ib 2>/dev/null | awk \'$3 ~ /^<Link#/ && $1 ~ /^en[0-9]+$/ {if($7>best){best=$7; iface=$1} rx+=$7; tx+=$10} END{printf "%s %.0f %.0f", (iface?iface:"en0"), rx, tx}\')"',
  '  echo "DF=$(df -k /System/Volumes/Data 2>/dev/null | awk \'NR==2{print $1,$2,$3,$4,$5,$6}\')"',
  'fi'
].join('\n')

function clampPercent(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10))
}

function emptyHistory(): MachineHistory {
  return { timestamps: [], cpu: [], mem: [], netRx: [], netTx: [], diskIo: [] }
}

function pushHistory(
  h: MachineHistory,
  ts: number,
  cpu: number,
  mem: number,
  netRx: number,
  netTx: number,
  diskIo: number
): void {
  h.timestamps.push(ts)
  h.cpu.push(Math.round(cpu * 10) / 10)
  h.mem.push(Math.round(mem * 10) / 10)
  h.netRx.push(Math.max(0, Math.round(netRx)))
  h.netTx.push(Math.max(0, Math.round(netTx)))
  h.diskIo.push(Math.max(0, Math.round(diskIo)))
  if (h.timestamps.length > HISTORY_MAX) {
    h.timestamps.shift()
    h.cpu.shift()
    h.mem.shift()
    h.netRx.shift()
    h.netTx.shift()
    h.diskIo.shift()
  }
}

export function parseMacVmStat(vmStatOutput: string, totalMemBytes: number): {
  usedBytes: number
  availableBytes: number
  usagePercent: number
} {
  const pageSizeMatch = vmStatOutput.match(/page size of (\d+) bytes/i)
  const pageSize = pageSizeMatch ? Number(pageSizeMatch[1]) : 16384
  const readPages = (label: string): number => {
    const re = new RegExp(`${label}:\\s+(\\d+)`, 'i')
    const m = vmStatOutput.match(re)
    return m ? Number(m[1]) : 0
  }
  const active = readPages('Pages active')
  const wired = readPages('Pages wired down')
  const compressed = readPages('Pages occupied by compressor')
  const usedBytes = Math.min(totalMemBytes, (active + wired + compressed) * pageSize)
  const availableBytes = Math.max(0, totalMemBytes - usedBytes)
  const usagePercent = totalMemBytes > 0 ? clampPercent((usedBytes / totalMemBytes) * 100) : 0
  return { usedBytes, availableBytes, usagePercent }
}

export function parseMacNetstat(output: string): {
  interfaceName: string
  totalRxBytes: number
  totalTxBytes: number
} {
  const seen = new Set<string>()
  let totalRx = 0
  let totalTx = 0
  let bestIface = 'en0'
  let bestBytes = -1

  for (const rawLine of output.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('Name')) continue
    const parts = line.split(/\s+/)
    // Format: Name Mtu Network Address Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll
    // Note: Address column can be missing on loopback/utun lines -> check <Link#...> at index 2
    if (parts.length < 10) continue
    const name = parts[0]
    const network = parts[2]
    if (!network || !network.startsWith('<Link#')) continue
    if (name.startsWith('lo') || name.startsWith('gif') || name.startsWith('stf') || name.endsWith('*')) continue
    if (!/^en\d+$|^utun\d+$|^bridge\d+$/.test(name)) continue
    // Prioritize en* physical interfaces to avoid double counting bridge/utun overlays
    if (!/^en\d+$/.test(name)) continue
    if (seen.has(name)) continue
    seen.add(name)

    // With MAC address present: length >= 11 -> ibytes=parts[6], obytes=parts[9]
    // Without MAC address: length == 10 -> ibytes=parts[5], obytes=parts[8]
    const hasMac = parts.length >= 11 && parts[3].includes(':')
    const rx = Number(hasMac ? parts[6] : parts[5]) || 0
    const tx = Number(hasMac ? parts[9] : parts[8]) || 0
    totalRx += rx
    totalTx += tx
    if (rx + tx > bestBytes) {
      bestBytes = rx + tx
      bestIface = name
    }
  }

  return { interfaceName: bestIface, totalRxBytes: totalRx, totalTxBytes: totalTx }
}

export function parseMacIostat(output: string): { totalMb: number; totalXfrs: number } {
  const lines = output
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length < 3) return { totalMb: 0, totalXfrs: 0 }
  const nums = lines[lines.length - 1]
    .split(/\s+/)
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n))
  // Each disk has 3 columns: KB/t, xfrs, MB
  let totalMb = 0
  let totalXfrs = 0
  for (let i = 0; i + 2 < nums.length; i += 3) {
    totalXfrs += nums[i + 1]
    totalMb += nums[i + 2]
  }
  return { totalMb, totalXfrs }
}

export function parseLinuxMeminfo(raw: string): {
  totalBytes: number
  usedBytes: number
  availableBytes: number
  swapUsedBytes: number
  usagePercent: number
} {
  const map = new Map<string, number>()
  for (const part of raw.split(/[;\n]/)) {
    const m = part.trim().match(/^([A-Za-z0-9_()]+):?\s*=?\s*(\d+)/)
    if (m) map.set(m[1], Number(m[2]) * 1024)
  }
  const totalBytes = map.get('MemTotal') ?? 0
  const availBytes =
    map.get('MemAvailable') ??
    (map.get('MemFree') ?? 0) + (map.get('Buffers') ?? 0) + (map.get('Cached') ?? 0)
  const usedBytes = Math.max(0, totalBytes - availBytes)
  const swapTotal = map.get('SwapTotal') ?? 0
  const swapFree = map.get('SwapFree') ?? 0
  const swapUsedBytes = Math.max(0, swapTotal - swapFree)
  const usagePercent = totalBytes > 0 ? clampPercent((usedBytes / totalBytes) * 100) : 0
  return { totalBytes, usedBytes, availableBytes: availBytes, swapUsedBytes, usagePercent }
}

export interface MachineCollectorDeps {
  orcaDataDir?: string
  cliRunner?: OrcaCliRunner
  getCustomMachines?: () => CustomMachineConfig[]
  isRemoteProbeEnabled?: () => boolean
  getRemoteTimeoutMs?: () => number
  getLocalActiveAgents?: () => number
  signRequest?: (url: string, method: string) => string
  getPersistedMachine?: (id: string) => { cachedAt: number; lastSyncedAt: number; metrics: MachineMetrics } | null
  onMachineSampled?: (id: string, metrics: MachineMetrics, syncedAt: number) => void
}

export class MachineCollector {
  private orcaDataDir: string
  private cli: OrcaCliRunner
  private getCustomMachines: () => CustomMachineConfig[]
  private isRemoteProbeEnabled: () => boolean
  private getRemoteTimeoutMs: () => number
  private getLocalActiveAgents: () => number
  private signRequest: MachineCollectorDeps['signRequest']
  private getPersistedMachine?: MachineCollectorDeps['getPersistedMachine']
  private onMachineSampled?: MachineCollectorDeps['onMachineSampled']
  private lanCandidates: OrcaLanCandidate[] = []

  private prevLocalCpu: CpuTickSnapshot | null = null
  private prevNetCounters = new Map<string, NetCounterSnapshot>()
  private prevDiskCounters = new Map<string, DiskCounterSnapshot>()
  private prevRemoteCpu = new Map<string, RemoteCpuCounterSnapshot>()
  private histories = new Map<string, MachineHistory>()
  private machineCache = new Map<string, MachineMetrics>()
  private syncingRemotes = new Set<string>()

  private localMachineName: string = os.hostname()
  private lastDiagAt = 0
  private lastLocalDiag: OrcaDiagnosticsMemoryResult | null = null
  private lastDiscoveryAt = 0
  private discoveredRemotes: DiscoveredRemoteMachine[] = []
  private hiddenMachineIds: ReadonlySet<string> = new Set()
  private lastRemoteProbeAt = 0
  private probingRemotes: Promise<void> | null = null

  constructor(deps?: MachineCollectorDeps) {
    this.orcaDataDir = deps?.orcaDataDir ?? getOrcaDataDir()
    this.cli = deps?.cliRunner ?? new OrcaCliRunner()
    this.getCustomMachines = deps?.getCustomMachines ?? (() => [])
    this.isRemoteProbeEnabled = deps?.isRemoteProbeEnabled ?? (() => false)
    this.getRemoteTimeoutMs = deps?.getRemoteTimeoutMs ?? (() => 4000)
    this.getLocalActiveAgents = deps?.getLocalActiveAgents ?? (() => 0)
    this.signRequest = deps?.signRequest
    this.getPersistedMachine = deps?.getPersistedMachine
    this.onMachineSampled = deps?.onMachineSampled
  }

  /** Fast cache-first sample: collects local + discovery + persisted remote caches without blocking on remote network probes. */
  async sampleCachedImmediate(): Promise<{ fleet: FleetSummary; machines: MachineMetrics[] }> {
    const now = Date.now()
    if (!this.isRemoteProbeEnabled()) {
      this.lanCandidates = []
      this.lastDiscoveryAt = 0
      this.lastRemoteProbeAt = 0
      if (this.discoveredRemotes.length) this.replaceDiscoveredRemotes(new Map())
    } else if (now - this.lastDiscoveryAt > 20_000 || this.discoveredRemotes.length === 0) {
      await this.discoverMachines()
      this.lastDiscoveryAt = this.isRemoteProbeEnabled() ? now : 0
    }

    const localMetrics = await this.collectLocalMachine(now)
    this.machineCache.set(localMetrics.id, localMetrics)

    if (this.isRemoteProbeEnabled() && now - this.lastRemoteProbeAt > 6_000) {
      void this.probeAllRemotes(now)
    }
    return this.getCurrentMachines()
  }

  /** Samples local machine immediately and refreshes remote machines on cadence or when forced. */
  async sampleAll(forceRemote = false): Promise<{ fleet: FleetSummary; machines: MachineMetrics[] }> {
    const now = Date.now()

    if (!this.isRemoteProbeEnabled()) {
      this.lanCandidates = []
      this.lastDiscoveryAt = 0
      this.lastRemoteProbeAt = 0
      if (this.discoveredRemotes.length) this.replaceDiscoveredRemotes(new Map())
    } else if (forceRemote || now - this.lastDiscoveryAt > 20_000) {
      if (forceRemote && this.probingRemotes) await this.probingRemotes
      await this.discoverMachines()
      this.lastDiscoveryAt = this.isRemoteProbeEnabled() ? now : 0
    }

    const localMetrics = await this.collectLocalMachine(now)
    this.machineCache.set(localMetrics.id, localMetrics)

    // Probe remote machines every 6s (or immediately when requested) without blocking fast 2s local ticks
    if (this.isRemoteProbeEnabled() && (forceRemote || now - this.lastRemoteProbeAt > 6_000)) {
      const probePromise = this.probeAllRemotes(now)
      if (forceRemote || this.lastRemoteProbeAt === 0) {
        await probePromise
      } else {
        void probePromise
      }
    }

    return this.getCurrentMachines()
  }

  /** Drop hidden discoveries immediately. Restoring a machine requires a fresh discovery. */
  setHiddenMachineIds(ids: ReadonlySet<string>): void {
    this.hiddenMachineIds = new Set(ids)
    if (this.discoveredRemotes.length) {
      this.replaceDiscoveredRemotes(new Map(this.discoveredRemotes.map(remote => [remote.id, remote])))
    }
  }

  getCurrentMachines(): { fleet: FleetSummary; machines: MachineMetrics[] } {
    const machines = this.getOrderedMachines()
    return {
      fleet: this.buildFleetSummary(machines),
      machines
    }
  }

  /** One target only. Does not change stored settings, status, counters, or history. */
  async testMachine(input: ProbeInput): Promise<ProbeResult> {
    const started = Date.now()
    const target = String(input?.target || '').trim()
    if (!isValidProbeTarget(input?.mode, target)) {
      return { ok: false, code: 'invalid_target', message: 'Invalid target', latencyMs: 0 }
    }
    if (!this.isRemoteProbeEnabled()) {
      return { ok: false, code: 'disabled', message: 'Remote probes disabled', latencyMs: 0 }
    }
    if (input.signed === true) {
      const endpoint = resolvePeerEndpoint(target, '/telemetry')
      const saved = this.getCustomMachines().some(cfg =>
        cfg.signed === true && cfg.mode === 'http' && typeof cfg.target === 'string' &&
        resolvePeerEndpoint(cfg.target, '/telemetry') === endpoint
      )
      if (input.mode !== 'http' || !saved || !this.signRequest) {
        return { ok: false, code: 'unauthorized', message: 'No saved LAN authorization', latencyMs: 0 }
      }
    }
    try {
      const timeout = this.getRemoteTimeoutMs()
      const hostname = input.mode === 'http'
        ? (await readPeerTelemetry(target, input.signed === true ? this.signRequest : input.token?.trim(), timeout)).hostname
        : (await this.readPosixTelemetry(target, false, timeout)).get('HOST')
      return { ok: true, code: 'ok', message: 'OK', latencyMs: Date.now() - started, hostname: hostname || target }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const code = err instanceof PeerRequestError ? err.code : ''
      const reason: ProbeResult['code'] =
        code === 'peer_unauthorized' || /permission denied|authentication failed/i.test(message) ? 'unauthorized' :
        code === 'peer_invalid_response' || code === 'peer_upgrade_required' ? 'invalid_response' :
        /timed? ?out/i.test(message) || Date.now() - started >= this.getRemoteTimeoutMs() ? 'timeout' : 'unreachable'
      return { ok: false, code: reason, message: message.split('\n')[0].slice(0, 180), latencyMs: Date.now() - started }
    }
  }

  getLocalMachineName(): string {
    return this.localMachineName || os.hostname()
  }

  getLanCandidates(): OrcaLanCandidate[] {
    if (!this.isRemoteProbeEnabled()) return []
    const linked = new Set<string>()
    const targets = new Set<string>()
    for (const cfg of this.getCustomMachines()) {
      if (cfg.linkedDeviceId) linked.add(cfg.linkedDeviceId)
      if (cfg.mode === 'http' && typeof cfg.target === 'string') targets.add(normalizePeerBaseUrl(cfg.target))
    }
    return this.lanCandidates.filter(({ linkedDeviceId, target }) =>
      !this.hiddenMachineIds.has(linkedDeviceId) && !linked.has(linkedDeviceId) &&
      !linked.has(linkedDeviceId.slice('env:'.length)) && !targets.has(target)
    )
  }

  private peerAuth(cfg?: CustomMachineConfig): PeerAuth {
    if (cfg?.mode !== 'http' || cfg.signed !== true) return cfg?.token
    return this.signRequest ?? (() => { throw new PeerRequestError('peer_unauthorized', 'LAN identity unavailable') })
  }

  getHttpPeers(): Array<{
    id: string
    name: string
    target: string
    token?: PeerAuth
    status: MachineStatus
    hostname: string | null
  }> {
    const out: Array<{
      id: string
      name: string
      target: string
      token?: PeerAuth
      status: MachineStatus
      hostname: string | null
    }> = []
    if (!this.isRemoteProbeEnabled()) return out
    for (const remote of this.discoveredRemotes) {
      if (remote.probeMode !== 'http' || !remote.probeTarget) continue
      const cached = this.machineCache.get(remote.id)
      out.push({
        id: remote.id,
        name: remote.name || cached?.name || normalizePeerBaseUrl(remote.probeTarget),
        target: remote.probeTarget,
        token: remote.token,
        status: cached?.status ?? 'offline',
        hostname: cached?.name ?? remote.name ?? null
      })
    }
    return out
  }

  getHttpPeerById(id: string): {
    id: string
    name: string
    target: string
    token?: PeerAuth
    status: MachineStatus
    hostname: string | null
  } | null {
    return this.getHttpPeers().find((p) => p.id === id) ?? null
  }

  getTokenSources(): TokenSourceInfo[] {
    const localName = this.getLocalMachineName()
    const list: TokenSourceInfo[] = [
      {
        id: 'local',
        name: localName,
        kind: 'local',
        status: 'online',
        endpoint: null,
        hostname: localName
      }
    ]
    for (const peer of this.getHttpPeers()) {
      list.push({
        id: peer.id,
        name: peer.name,
        kind: 'lan-http',
        status: peer.status === 'online' ? 'online' : peer.status === 'offline' ? 'offline' : 'unknown',
        endpoint: normalizePeerBaseUrl(peer.target),
        hostname: peer.hostname
      })
    }
    return list
  }

  getLocalTelemetryForPeer(): PeerTelemetryResponse | null {
    const local = this.machineCache.get('local')
    if (!local) return null
    return {
      schemaVersion: 1,
      hostname: local.name,
      platform: local.platform,
      arch: local.arch,
      cpuModel: local.cpuModel,
      cpuCores: local.cpuCores,
      uptimeSec: local.uptimeSec ?? os.uptime(),
      ipAddress: local.ipAddress,
      collectedAt: local.collectedAt,
      cpu: local.cpu,
      memory: local.memory,
      network: local.network,
      disk: local.disk,
      orca: local.orca
    }
  }

  private getOrderedMachines(): MachineMetrics[] {
    const list: MachineMetrics[] = []
    const local = this.machineCache.get('local')
    if (local) list.push(local)
    if (!this.isRemoteProbeEnabled()) return list

    for (const remote of this.discoveredRemotes) {
      const m = this.machineCache.get(remote.id)
      if (m) {
        const syncing = this.syncingRemotes.has(remote.id)
        list.push(m.syncing === syncing ? m : { ...m, syncing })
      }
    }
    return list
  }

  private buildFleetSummary(machines: MachineMetrics[]): FleetSummary {
    const online = machines.filter((m) => m.status === 'online' || m.status === 'degraded')
    const complete = machines.filter((m) => m.status === 'online')
    const pairedOnly = machines.filter((m) => m.status === 'paired-only')
    let totalCores = 0
    let cpuWeighted = 0
    let totalMem = 0
    let usedMem = 0
    let totalDisk = 0
    let usedDisk = 0
    let netRx = 0
    let netTx = 0

    // A degraded runtime reports only the Orca process. Never add it to host totals.
    for (const m of complete) {
      const cores = Math.max(0, m.cpuCores || 0)
      totalCores += cores
      cpuWeighted += m.cpu.usagePercent * cores
      totalMem += m.memory.totalBytes
      usedMem += m.memory.usedBytes
      totalDisk += m.disk.totalBytes
      usedDisk += m.disk.usedBytes
      netRx += m.network.rxBytesPerSec
      netTx += m.network.txBytesPerSec
    }

    return {
      totalMachines: machines.length,
      onlineMachines: online.length,
      fullMetricsMachines: complete.length,
      pairedOnlyMachines: pairedOnly.length,
      totalCpuCores: totalCores,
      avgCpuPercent: totalCores > 0 ? clampPercent(cpuWeighted / totalCores) : 0,
      totalMemBytes: totalMem,
      usedMemBytes: usedMem,
      memPercent: totalMem > 0 ? clampPercent((usedMem / totalMem) * 100) : 0,
      totalDiskBytes: totalDisk,
      usedDiskBytes: usedDisk,
      diskPercent: totalDisk > 0 ? clampPercent((usedDisk / totalDisk) * 100) : 0,
      totalNetRxBps: Math.round(netRx),
      totalNetTxBps: Math.round(netTx)
    }
  }

  // ---------------------------------------------------------------------------
  // Machine Discovery across Orca Hosts, Environments, Paired Devices & Custom Configs
  // ---------------------------------------------------------------------------

  private async discoverMachines(): Promise<void> {
    const remotes = new Map<string, DiscoveredRemoteMachine>()
    const customConfigs = this.getCustomMachines()
    const customByDeviceId = new Map<string, CustomMachineConfig>()
    for (const cfg of customConfigs) {
      if (cfg.linkedDeviceId) customByDeviceId.set(cfg.linkedDeviceId, cfg)
    }

    if (!this.isRemoteProbeEnabled()) return
    // 1. `orca host list --json` (Local + SSH + WSL targets)
    const hostListRes = await this.cli.runJson<{
      hosts?: Array<{
        kind?: string
        name?: string
        id?: string
        machineName?: string
        platform?: string
        sshHost?: string
        alias?: string
        distro?: string
      }>
    }>(['host', 'list', '--json'], { timeoutMs: 5_000 })

    const environments = new Map<string, OrcaEnvironment>()
    for (const h of hostListRes?.hosts ?? []) {
      if (h.kind === 'local' || h.id === 'local') {
        if (h.machineName) this.localMachineName = h.machineName
        continue
      }
      if (!h.id) continue
      if (h.kind === 'environment') {
        environments.set(h.id, h)
        continue
      }
      const boundCustom = customByDeviceId.get(h.id)
      if (h.kind === 'ssh' || h.id.startsWith('ssh:')) {
        const sshTarget = h.sshHost || h.alias || h.id.replace(/^ssh:/, '') || h.name || ''
        remotes.set(h.id, {
          id: h.id,
          name: boundCustom?.name || h.machineName || h.name || sshTarget,
          kind: 'ssh',
          platform: h.platform || 'linux',
          probeMode: boundCustom?.mode || (sshTarget ? 'ssh' : 'none'),
          probeTarget: boundCustom?.target || sshTarget || null,
          token: this.peerAuth(boundCustom),
          customConfigId: boundCustom?.id ?? null
        })
      } else if (h.kind === 'wsl' || h.id.startsWith('wsl:')) {
        const distro = h.distro || h.id.replace(/^wsl:/, '') || h.name || ''
        remotes.set(h.id, {
          id: h.id,
          name: boundCustom?.name || h.machineName || h.name || distro,
          kind: 'wsl',
          platform: 'linux-wsl',
          probeMode: boundCustom?.mode || (distro ? 'wsl' : 'none'),
          probeTarget: boundCustom?.target || distro || null,
          token: this.peerAuth(boundCustom),
          customConfigId: boundCustom?.id ?? null
        })
      }
    }

    if (!this.isRemoteProbeEnabled()) return
    // 2. `orca environment list --json` (Saved remote Orca runtimes)
    const envRes = await this.cli.runJson<{ environments?: OrcaEnvironment[] }>(
      ['environment', 'list', '--json'], { timeoutMs: 5_000 }
    )
    if (!this.isRemoteProbeEnabled()) return
    // An empty CLI list is authoritative. Fall back to disk only when the CLI
    // failed and host list did not already supply the paired servers.
    const fileOnly = !Array.isArray(envRes?.environments) && environments.size === 0
    const rows = fileOnly ? await readSavedEnvironments(this.orcaDataDir) : envRes?.environments
    const candidates = new Map<string, OrcaLanCandidate>()
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (!row?.id) continue
        environments.set(row.id, row)
        const target = !fileOnly && lanTarget(row)
        if (target) candidates.set(row.id, {
          name: row.machineName || row.name || row.id, target, linkedDeviceId: `env:${row.id}`
        })
      }
    }
    for (const [id, e] of environments) {
      const key = `env:${id}`
      const boundCustom = customByDeviceId.get(key) ?? customByDeviceId.get(id)
      remotes.set(key, {
        id: key,
        name: boundCustom?.name || e.machineName || e.name || id,
        kind: 'environment',
        platform: e.platform || 'unknown',
        probeMode: boundCustom ? boundCustom.mode : fileOnly ? 'none' : 'orca-env',
        probeTarget: boundCustom ? boundCustom.target : fileOnly ? null : id,
        token: this.peerAuth(boundCustom),
        lastSeenAt: e.lastSeenAt,
        customConfigId: boundCustom?.id ?? null
      })
    }

    if (!this.isRemoteProbeEnabled()) return
    // 3. Paired Orca runtime peers from `orca-devices.json` (e.g., paired desktop/workstation)
    try {
      const devRaw = await fs.readFile(path.join(this.orcaDataDir, 'orca-devices.json'), 'utf8')
      const devices = JSON.parse(devRaw) as Array<{
        deviceId?: string
        name?: string
        scope?: string
        lastSeenAt?: number
        orcaAccount?: { computer?: string; name?: string }
      }>
      for (const d of devices) {
        if (d.scope !== 'runtime' || !d.deviceId) continue
        const compName = d.orcaAccount?.computer || d.name || d.deviceId.slice(0, 8)
        const key = `paired:${d.deviceId}`
        const boundCustom = customByDeviceId.get(key) ?? customByDeviceId.get(d.deviceId)
        remotes.set(key, {
          id: key,
          name: boundCustom?.name || compName,
          kind: 'paired',
          platform: 'orca-runtime',
          probeMode: boundCustom ? boundCustom.mode : 'none',
          probeTarget: boundCustom ? boundCustom.target : null,
          token: this.peerAuth(boundCustom),
          lastSeenAt: d.lastSeenAt,
          probeNote: boundCustom
            ? null
            : 'Paired Orca peer — click "Bind Probe" to connect via SSH or Pulse Monitor LAN endpoint for full CPU/RAM/Net/Disk.',
          customConfigId: boundCustom?.id ?? null
        })
      }
    } catch {
      // No paired devices file
    }

    // 4. Standalone custom machines not bound to an existing paired/env entry
    const boundCustomIds = new Set(
      Array.from(remotes.values())
        .map((r) => r.customConfigId)
        .filter((x): x is string => Boolean(x))
    )
    for (const cfg of customConfigs) {
      if (boundCustomIds.has(cfg.id)) continue
      const key = `custom:${cfg.id}`
      remotes.set(key, {
        id: key,
        name: cfg.name,
        kind: 'custom',
        platform: cfg.mode === 'ssh' ? 'ssh' : 'http-peer',
        probeMode: cfg.mode,
        probeTarget: cfg.target,
        token: this.peerAuth(cfg),
        customConfigId: cfg.id
      })
    }

    if (this.isRemoteProbeEnabled()) {
      if (Array.isArray(envRes?.environments)) this.lanCandidates = Array.from(candidates.values())
      this.replaceDiscoveredRemotes(remotes)
    }
  }

  private replaceDiscoveredRemotes(remotes: Map<string, DiscoveredRemoteMachine>): void {
    // Explicit probe configurations always take precedence over a hidden discovery.
    for (const [id, remote] of remotes) {
      if (!remote.customConfigId && remote.kind !== 'custom' && this.hiddenMachineIds.has(id)) remotes.delete(id)
    }
    // Do not carry an old host's last success, history or I/O counters over to
    // the replacement when editing a binding or switching probe mode.
    for (const previous of this.discoveredRemotes) {
      const id = previous.id
      const next = remotes.get(id)
      if (this.isRemoteProbeEnabled() && next && next.probeMode === previous.probeMode &&
          next.probeTarget === previous.probeTarget) continue
      this.machineCache.delete(id)
      this.histories.delete(id)
      this.prevNetCounters.delete(id)
      this.prevRemoteCpu.delete(id)
      this.prevDiskCounters.delete(id)
    }
    this.discoveredRemotes = Array.from(remotes.values())
    // Hydrate newly discovered remotes from persistent storage so cached health metrics show immediately
    if (this.isRemoteProbeEnabled() && this.getPersistedMachine) {
      for (const remote of this.discoveredRemotes) {
        if (this.machineCache.has(remote.id) || remote.probeMode === 'none') continue
        const saved = this.getPersistedMachine(remote.id)
        if (!saved || !saved.metrics) continue
        if (saved.metrics.probeMode && saved.metrics.probeMode !== remote.probeMode) continue
        if (saved.metrics.probeTarget && remote.probeTarget) {
          const savedBase = remote.probeMode === 'http' ? normalizePeerBaseUrl(saved.metrics.probeTarget) : saved.metrics.probeTarget
          const nextBase = remote.probeMode === 'http' ? normalizePeerBaseUrl(remote.probeTarget) : remote.probeTarget
          if (savedBase !== nextBase) continue
        }
        const hist = saved.metrics.history
          ? {
              timestamps: (saved.metrics.history.timestamps || []).slice(),
              cpu: (saved.metrics.history.cpu || []).slice(),
              mem: (saved.metrics.history.mem || []).slice(),
              netRx: (saved.metrics.history.netRx || []).slice(),
              netTx: (saved.metrics.history.netTx || []).slice(),
              diskIo: (saved.metrics.history.diskIo || []).slice()
            }
          : emptyHistory()
        this.histories.set(remote.id, hist)
        this.machineCache.set(remote.id, {
          ...saved.metrics,
          id: remote.id,
          name: remote.name,
          kind: remote.kind,
          customConfigId: remote.customConfigId ?? null,
          probeMode: remote.probeMode,
          probeTarget: remote.probeTarget,
          status: 'offline',
          isCached: true,
          lastSyncedAt: saved.lastSyncedAt,
          syncing: this.syncingRemotes.has(remote.id),
          history: hist
        })
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Local Machine Collection
  // ---------------------------------------------------------------------------

  private readLocalCpuTicks(): CpuTickSnapshot {
    const list = os.cpus()
    let user = 0
    let nice = 0
    let sys = 0
    let idle = 0
    let irq = 0
    for (const c of list) {
      user += c.times.user
      nice += c.times.nice
      sys += c.times.sys
      idle += c.times.idle
      irq += c.times.irq
    }
    return { user, nice, sys, idle, irq, total: user + nice + sys + idle + irq }
  }

  private computeLocalCpu(): { usagePercent: number; userPercent: number; sysPercent: number; cores: number; model: string } {
    const cpus = os.cpus()
    const cur = this.readLocalCpuTicks()
    const prev = this.prevLocalCpu
    this.prevLocalCpu = cur

    let usagePercent = 0
    let userPercent = 0
    let sysPercent = 0

    if (prev && cur.total > prev.total) {
      const dt = cur.total - prev.total
      const dIdle = Math.max(0, cur.idle - prev.idle)
      const dUser = Math.max(0, cur.user - prev.user + (cur.nice - prev.nice))
      const dSys = Math.max(0, cur.sys - prev.sys + (cur.irq - prev.irq))
      usagePercent = clampPercent(((dt - dIdle) / dt) * 100)
      userPercent = clampPercent((dUser / dt) * 100)
      sysPercent = clampPercent((dSys / dt) * 100)
    } else if (cur.total > 0) {
      // First tick fallback: use 1m load average normalized by cores
      const load1 = os.loadavg()[0] || 0
      const cores = Math.max(1, cpus.length)
      usagePercent = clampPercent((load1 / cores) * 100)
      userPercent = clampPercent(usagePercent * 0.7)
      sysPercent = clampPercent(usagePercent * 0.3)
    }

    return {
      usagePercent,
      userPercent,
      sysPercent,
      cores: Math.max(1, cpus.length),
      model: cpus[0]?.model?.trim() || process.arch
    }
  }

  private getLocalIpAddress(): string | null {
    const nets = os.networkInterfaces()
    for (const [name, addrs] of Object.entries(nets)) {
      if (!addrs || name.startsWith('lo') || name.startsWith('utun')) continue
      for (const a of addrs) {
        if (a.family === 'IPv4' && !a.internal) return a.address
      }
    }
    return null
  }

  private async collectLocalMachine(now: number): Promise<MachineMetrics> {
    const cpuInfo = this.computeLocalCpu()
    const loadAvg = os.loadavg()

    // Refresh Orca diagnostics memory every ~10s
    if (now - this.lastDiagAt > 10_000 || !this.lastLocalDiag) {
      this.lastDiagAt = now
      const diag = await this.cli.runJson<OrcaDiagnosticsMemoryResult>(['diagnostics', 'memory', '--json'], {
        timeoutMs: 5_000
      })
      if (diag) this.lastLocalDiag = diag
    }

    const [memInfo, netInfo, diskInfo] = await Promise.all([
      this.collectLocalMemory(),
      this.collectLocalNetwork(now),
      this.collectLocalDisk(now)
    ])

    const diag = this.lastLocalDiag
    const topWorktrees: WorktreeResourceItem[] = (diag?.worktrees ?? [])
      .map((w) => ({
        worktreeId: w.worktreeId || '',
        name: w.worktreeName || w.repoName || 'workspace',
        repoName: w.repoName || '',
        cpuPercent: Math.round((Number(w.cpu) || 0) * 100 * 10) / 10,
        memoryBytes: Math.max(0, Number(w.memory) || 0),
        sessionsCount: Array.isArray(w.sessions) ? w.sessions.length : 0
      }))
      .sort((a, b) => b.memoryBytes - a.memoryBytes)
      .slice(0, 8)

    const orcaAppCpu = typeof diag?.app?.cpu === 'number' ? Math.round(diag.app.cpu * 100 * 10) / 10 : null
    const orcaAppMem = typeof diag?.app?.memory === 'number' ? diag.app.memory : null

    let hist = this.histories.get('local')
    if (!hist) {
      hist = emptyHistory()
      this.histories.set('local', hist)
    }
    pushHistory(
      hist,
      now,
      cpuInfo.usagePercent,
      memInfo.usagePercent,
      netInfo.rxBytesPerSec,
      netInfo.txBytesPerSec,
      diskInfo.ioTotalBytesPerSec
    )

    return {
      id: 'local',
      name: this.localMachineName || os.hostname(),
      kind: 'local',
      status: 'online',
      platform: `${os.platform()} ${os.release().split('.')[0]}`,
      arch: os.arch(),
      cpuModel: cpuInfo.model,
      cpuCores: cpuInfo.cores,
      uptimeSec: Math.round(os.uptime()),
      ipAddress: this.getLocalIpAddress(),
      lastSeenAt: now,
      collectedAt: now,
      probeTarget: 'local',
      probeMode: 'local',
      probeNote: null,
      cpu: {
        usagePercent: cpuInfo.usagePercent,
        userPercent: cpuInfo.userPercent,
        sysPercent: cpuInfo.sysPercent,
        loadAvg: [
          Math.round((loadAvg[0] || 0) * 100) / 100,
          Math.round((loadAvg[1] || 0) * 100) / 100,
          Math.round((loadAvg[2] || 0) * 100) / 100
        ],
        orcaCpuPercent: orcaAppCpu
      },
      memory: {
        totalBytes: memInfo.totalBytes,
        usedBytes: memInfo.usedBytes,
        availableBytes: memInfo.availableBytes,
        usagePercent: memInfo.usagePercent,
        swapUsedBytes: memInfo.swapUsedBytes,
        orcaMemoryBytes: orcaAppMem
      },
      network: netInfo,
      disk: diskInfo,
      orca: {
        appMainMemBytes: diag?.app?.main?.memory ?? null,
        appRendererMemBytes: diag?.app?.renderer?.memory ?? null,
        appOtherMemBytes: diag?.app?.other?.memory ?? null,
        appTotalMemBytes: orcaAppMem,
        appCpuPercent: orcaAppCpu,
        activeAgents: this.getLocalActiveAgents(),
        worktreeCount: diag?.worktrees?.length ?? 0,
        topWorktrees
      },
      history: {
        timestamps: hist.timestamps.slice(),
        cpu: hist.cpu.slice(),
        mem: hist.mem.slice(),
        netRx: hist.netRx.slice(),
        netTx: hist.netTx.slice(),
        diskIo: hist.diskIo.slice()
      }
    }
  }

  private async collectLocalMemory(): Promise<{
    totalBytes: number
    usedBytes: number
    availableBytes: number
    usagePercent: number
    swapUsedBytes: number
  }> {
    const totalBytes = os.totalmem()
    if (process.platform === 'darwin') {
      try {
        const [{ stdout: vmOut }, swapRes] = await Promise.all([
          execFileAsync('vm_stat', [], { timeoutMs: 2_500 }),
          execFileAsync('sysctl', ['-n', 'vm.swapusage'], { timeoutMs: 2_500 }).catch(() => ({ stdout: '' }))
        ])
        const parsed = parseMacVmStat(vmOut, totalBytes)
        let swapUsedBytes = 0
        const swapMatch = swapRes.stdout.match(/used\s*=\s*([\d.]+)([KMG])/i)
        if (swapMatch) {
          const val = Number(swapMatch[1]) || 0
          const unit = swapMatch[2].toUpperCase()
          swapUsedBytes = unit === 'G' ? val * 1024 ** 3 : unit === 'M' ? val * 1024 ** 2 : val * 1024
        }
        return { totalBytes, ...parsed, swapUsedBytes: Math.round(swapUsedBytes) }
      } catch {
        // Fallback below
      }
    } else if (process.platform === 'linux') {
      try {
        const raw = await fs.readFile('/proc/meminfo', 'utf8')
        return parseLinuxMeminfo(raw)
      } catch {
        // Fallback below
      }
    }

    const freeBytes = os.freemem()
    const usedBytes = Math.max(0, totalBytes - freeBytes)
    return {
      totalBytes,
      usedBytes,
      availableBytes: freeBytes,
      usagePercent: totalBytes > 0 ? clampPercent((usedBytes / totalBytes) * 100) : 0,
      swapUsedBytes: 0
    }
  }

  private async collectLocalNetwork(now: number): Promise<MachineMetrics['network']> {
    let interfaceName = 'en0'
    let totalRxBytes = 0
    let totalTxBytes = 0

    if (process.platform === 'darwin') {
      try {
        const { stdout } = await execFileAsync('netstat', ['-ib'], { timeoutMs: 2_500 })
        const parsed = parseMacNetstat(stdout)
        interfaceName = parsed.interfaceName
        totalRxBytes = parsed.totalRxBytes
        totalTxBytes = parsed.totalTxBytes
      } catch {
        // ignore
      }
    } else if (process.platform === 'linux') {
      try {
        const raw = await fs.readFile('/proc/net/dev', 'utf8')
        let best = -1
        for (const line of raw.split('\n').slice(2)) {
          const idx = line.indexOf(':')
          if (idx < 0) continue
          const iface = line.slice(0, idx).trim()
          if (iface === 'lo') continue
          const cols = line
            .slice(idx + 1)
            .trim()
            .split(/\s+/)
          const rx = Number(cols[0]) || 0
          const tx = Number(cols[8]) || 0
          totalRxBytes += rx
          totalTxBytes += tx
          if (rx + tx > best) {
            best = rx + tx
            interfaceName = iface
          }
        }
      } catch {
        // ignore
      }
    }

    const prev = this.prevNetCounters.get('local')
    let rxBps = 0
    let txBps = 0
    if (prev && now > prev.timestamp) {
      const dt = (now - prev.timestamp) / 1000
      if (dt > 0.2 && totalRxBytes >= prev.rxBytes && totalTxBytes >= prev.txBytes) {
        rxBps = (totalRxBytes - prev.rxBytes) / dt
        txBps = (totalTxBytes - prev.txBytes) / dt
      }
    }

    this.prevNetCounters.set('local', {
      timestamp: now,
      rxBytes: totalRxBytes,
      txBytes: totalTxBytes
    })

    return {
      interfaceName,
      rxBytesPerSec: Math.round(rxBps),
      txBytesPerSec: Math.round(txBps),
      totalRxBytes,
      totalTxBytes
    }
  }

  private async collectLocalDisk(now: number): Promise<MachineMetrics['disk']> {
    const volumes: DiskVolume[] = []
    let primary: DiskVolume = {
      mountPoint: '/',
      filesystem: '',
      totalBytes: 0,
      usedBytes: 0,
      availableBytes: 0,
      usagePercent: 0
    }

    if (process.platform === 'darwin' || process.platform === 'linux') {
      try {
        const { stdout } = await execFileAsync('df', ['-k'], { timeoutMs: 2_500 })
        for (const line of stdout.split('\n').slice(1)) {
          const parts = line.trim().split(/\s+/)
          if (parts.length < 6) continue
          const fsName = parts[0]
          const totalK = Number(parts[1]) || 0
          const usedK = Number(parts[2]) || 0
          const availK = Number(parts[3]) || 0
          const mount = parts.slice(process.platform === 'darwin' ? 8 : 5).join(' ') || parts[parts.length - 1]
          if (!fsName.startsWith('/dev/') || totalK <= 0) continue

          const totalBytes = totalK * 1024
          const availableBytes = availK * 1024
          // On macOS APFS containers, total - available matches Finder / Disk Utility usage
          const usedBytes =
            process.platform === 'darwin' ? Math.max(0, totalBytes - availableBytes) : usedK * 1024
          const usagePercent = totalBytes > 0 ? clampPercent((usedBytes / totalBytes) * 100) : 0
          const vol: DiskVolume = {
            mountPoint: mount,
            filesystem: fsName,
            totalBytes,
            usedBytes,
            availableBytes,
            usagePercent
          }
          if (mount === '/System/Volumes/Data' || mount === '/' || mount.startsWith('/Volumes/')) {
            volumes.push(vol)
          }
        }

        const dataVol = volumes.find((v) => v.mountPoint === '/System/Volumes/Data')
        const rootVol = volumes.find((v) => v.mountPoint === '/')
        primary = dataVol ?? rootVol ?? volumes[0] ?? primary
      } catch {
        // ignore
      }
    }

    // Live Disk I/O MB/s + IOPS
    let ioTotalBytesPerSec = 0
    let iops = 0
    const prev = this.prevDiskCounters.get('local')

    if (process.platform === 'darwin') {
      try {
        const { stdout } = await execFileAsync('iostat', ['-Id', '-c', '1'], { timeoutMs: 2_500 })
        const cur = parseMacIostat(stdout)
        if (prev && now > prev.timestamp && prev.diskMb > 0) {
          const dt = (now - prev.timestamp) / 1000
          if (dt > 0.2 && cur.totalMb >= prev.diskMb) {
            ioTotalBytesPerSec = ((cur.totalMb - prev.diskMb) * 1024 * 1024) / dt
            iops = Math.max(0, (cur.totalXfrs - prev.diskXfrs) / dt)
          }
        }
        this.prevDiskCounters.set('local', {
          timestamp: now,
          diskMb: cur.totalMb,
          diskXfrs: cur.totalXfrs
        })
      } catch {
        // ignore
      }
    }

    // Keep clean deduplicated volumes list (collapse / and /System/Volumes/Data on macOS)
    const displayVolumes = volumes.filter(
      (v) => !(process.platform === 'darwin' && v.mountPoint === '/' && volumes.some((x) => x.mountPoint === '/System/Volumes/Data'))
    )

    return {
      mountPoint: primary.mountPoint === '/System/Volumes/Data' ? '/ (Macintosh HD)' : primary.mountPoint,
      totalBytes: primary.totalBytes,
      usedBytes: primary.usedBytes,
      availableBytes: primary.availableBytes,
      usagePercent: primary.usagePercent,
      readBytesPerSec: Math.round(ioTotalBytesPerSec * 0.5),
      writeBytesPerSec: Math.round(ioTotalBytesPerSec * 0.5),
      ioTotalBytesPerSec: Math.round(ioTotalBytesPerSec),
      iops: Math.round(iops),
      volumes: displayVolumes.length > 0 ? displayVolumes : [primary]
    }
  }

  // ---------------------------------------------------------------------------
  // Remote Machine Probing (SSH / WSL / Orca Env / HTTP Peer / Paired Peer)
  // ---------------------------------------------------------------------------

  private async probeAllRemotes(now: number): Promise<void> {
    if (this.probingRemotes) return this.probingRemotes
    this.probingRemotes = (async () => {
      try {
        await Promise.all(this.discoveredRemotes.map((r) => this.probeRemote(r, now)))
        this.lastRemoteProbeAt = Date.now()
      } finally {
        this.probingRemotes = null
      }
    })()
    return this.probingRemotes
  }

  private async probeRemote(remote: DiscoveredRemoteMachine, now: number): Promise<void> {
    let hist = this.histories.get(remote.id)
    if (!hist) {
      hist = emptyHistory()
      this.histories.set(remote.id, hist)
    }

    if (remote.probeMode === 'none' || !remote.probeTarget) {
      const seenAge = remote.lastSeenAt ? now - remote.lastSeenAt : Infinity
      const isRecent = seenAge < 10 * 60 * 1000
      this.machineCache.set(remote.id, {
        id: remote.id,
        name: remote.name,
        kind: remote.kind,
        status: 'paired-only',
        platform: remote.platform,
        arch: 'unknown',
        cpuModel: isRecent ? 'Paired Orca Peer (Active)' : 'Paired Orca Peer',
        cpuCores: 0,
        uptimeSec: null,
        ipAddress: null,
        lastSeenAt: remote.lastSeenAt ?? 0,
        collectedAt: now,
        probeTarget: null,
        probeMode: 'none',
        probeNote:
          remote.probeNote ??
          'Connect via SSH or LAN Telemetry Endpoint to stream CPU, Memory, Network & Disk.',
        cpu: { usagePercent: 0, userPercent: 0, sysPercent: 0, loadAvg: [0, 0, 0], orcaCpuPercent: null },
        memory: { totalBytes: 0, usedBytes: 0, availableBytes: 0, usagePercent: 0, swapUsedBytes: 0, orcaMemoryBytes: null },
        network: { interfaceName: '-', rxBytesPerSec: 0, txBytesPerSec: 0, totalRxBytes: 0, totalTxBytes: 0 },
        disk: {
          mountPoint: '-',
          totalBytes: 0,
          usedBytes: 0,
          availableBytes: 0,
          usagePercent: 0,
          readBytesPerSec: 0,
          writeBytesPerSec: 0,
          ioTotalBytesPerSec: 0,
          iops: 0,
          volumes: []
        },
        orca: {
          appMainMemBytes: null,
          appRendererMemBytes: null,
          appOtherMemBytes: null,
          appTotalMemBytes: null,
          appCpuPercent: null,
          activeAgents: 0,
          worktreeCount: 0,
          topWorktrees: []
        },
        history: {
          timestamps: hist.timestamps.slice(),
          cpu: hist.cpu.slice(),
          mem: hist.mem.slice(),
          netRx: hist.netRx.slice(),
          netTx: hist.netTx.slice(),
          diskIo: hist.diskIo.slice()
        },
        customConfigId: remote.customConfigId
      })
      return
    }

    const timeoutMs = this.getRemoteTimeoutMs()
    this.syncingRemotes.add(remote.id)
    try {
      let metrics: MachineMetrics
      if (remote.probeMode === 'ssh' || remote.probeMode === 'wsl') {
        metrics = await this.probePosixHost(remote, hist, now, timeoutMs)
      } else if (remote.probeMode === 'http') {
        metrics = await this.probeHttpPeer(remote, hist, now, timeoutMs)
      } else {
        metrics = await this.probeOrcaEnvironment(remote, hist, now, timeoutMs)
      }
      // Hidden or replaced while awaiting the probe. Discard late results.
      if (this.histories.get(remote.id) === hist) {
        metrics.isCached = false
        metrics.lastSyncedAt = now
        metrics.syncing = false
        this.machineCache.set(remote.id, metrics)
        this.onMachineSampled?.(remote.id, metrics, now)
      }
    } catch (err) {
      if (this.histories.get(remote.id) !== hist) return
      const persisted = this.getPersistedMachine?.(remote.id)
      const prev = this.machineCache.get(remote.id) ?? persisted?.metrics
      const msg = err instanceof Error ? err.message : String(err)
      const hasCachedMetrics = Boolean(prev && (prev.lastSeenAt > 0 || (prev.lastSyncedAt ?? 0) > 0))
      const lastSyncedAt = prev?.lastSyncedAt ?? (prev?.lastSeenAt || persisted?.lastSyncedAt || null)
      this.machineCache.set(remote.id, {
        ...(prev ?? {
          id: remote.id,
          kind: remote.kind,
          platform: remote.platform,
          arch: 'unknown',
          cpuModel: 'Unreachable',
          cpuCores: 0,
          uptimeSec: null,
          ipAddress: null,
          lastSeenAt: 0,
          cpu: { usagePercent: 0, userPercent: 0, sysPercent: 0, loadAvg: [0, 0, 0], orcaCpuPercent: null },
          memory: { totalBytes: 0, usedBytes: 0, availableBytes: 0, usagePercent: 0, swapUsedBytes: 0, orcaMemoryBytes: null },
          network: { interfaceName: '-', rxBytesPerSec: 0, txBytesPerSec: 0, totalRxBytes: 0, totalTxBytes: 0 },
          disk: {
            mountPoint: '-',
            totalBytes: 0,
            usedBytes: 0,
            availableBytes: 0,
            usagePercent: 0,
            readBytesPerSec: 0,
            writeBytesPerSec: 0,
            ioTotalBytesPerSec: 0,
            iops: 0,
            volumes: []
          },
          orca: {
            appMainMemBytes: null,
            appRendererMemBytes: null,
            appOtherMemBytes: null,
            appTotalMemBytes: null,
            appCpuPercent: null,
            activeAgents: 0,
            worktreeCount: 0,
            topWorktrees: []
          },
          history: {
            timestamps: hist.timestamps.slice(),
            cpu: hist.cpu.slice(),
            mem: hist.mem.slice(),
            netRx: hist.netRx.slice(),
            netTx: hist.netTx.slice(),
            diskIo: hist.diskIo.slice()
          }
        }),
        name: remote.name,
        customConfigId: remote.customConfigId ?? null,
        probeMode: remote.probeMode,
        probeTarget: remote.probeTarget,
        status: 'offline',
        isCached: hasCachedMetrics,
        lastSyncedAt,
        syncing: false,
        collectedAt: now,
        probeNote: msg.slice(0, 180)
      })
    } finally {
      this.syncingRemotes.delete(remote.id)
    }
  }

  private async readPosixTelemetry(target: string, wsl: boolean, timeoutMs: number): Promise<Map<string, string>> {
    const args = posixProbeArgs(target, wsl, timeoutMs)
    const { stdout } = await execFileAsync(wsl ? 'wsl' : 'ssh', args, {
      timeoutMs: wsl ? timeoutMs : timeoutMs + 1_500
    })

    const kv = new Map<string, string>()
    for (const line of stdout.split('\n')) {
      const idx = line.indexOf('=')
      if (idx > 0) kv.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim())
    }

    if (!kv.get('HOST') || !['Linux', 'Darwin'].includes(kv.get('OS') || '')) {
      throw new PeerRequestError('peer_invalid_response', 'Expected a Linux or macOS host')
    }
    return kv
  }

  private async probePosixHost(
    remote: DiscoveredRemoteMachine,
    hist: MachineHistory,
    now: number,
    timeoutMs: number
  ): Promise<MachineMetrics> {
    const target = remote.probeTarget!
    const kv = await this.readPosixTelemetry(target, remote.probeMode === 'wsl', timeoutMs)
    const osName = kv.get('OS') || remote.platform
    const arch = kv.get('ARCH') || 'unknown'
    const host = kv.get('HOST') || remote.name
    const cores = Math.max(1, Number(kv.get('CORES')) || 1)
    const cpuModel = kv.get('CPUMODEL') || `${osName} ${arch}`
    const uptimeSec = Number(kv.get('UPTIME')) || null

    const loadParts = (kv.get('LOAD') || '0 0 0')
      .trim()
      .split(/\s+/)
      .map((s) => Number(s) || 0)
    const loadAvg: [number, number, number] = [
      Math.round((loadParts[0] || 0) * 100) / 100,
      Math.round((loadParts[1] || 0) * 100) / 100,
      Math.round((loadParts[2] || 0) * 100) / 100
    ]

    const prevNet = this.prevNetCounters.get(remote.id)
    const prevDisk = this.prevDiskCounters.get(remote.id)
    const prevCpu = this.prevRemoteCpu.get(remote.id)

    // CPU
    let cpuUsage = 0
    let cpuUser = 0
    let cpuSys = 0
    let curCpuUser: number | undefined
    let curCpuSys: number | undefined
    let curCpuTotal: number | undefined

    const cpuStatLine = kv.get('CPUSTAT')
    if (cpuStatLine && cpuStatLine.startsWith('cpu')) {
      const vals = cpuStatLine
        .split(/\s+/)
        .slice(1)
        .map((n) => Number(n) || 0)
      const u = (vals[0] || 0) + (vals[1] || 0)
      const s = (vals[2] || 0) + (vals[5] || 0) + (vals[6] || 0)
      const tot = vals.reduce((a, b) => a + b, 0)
      curCpuUser = u
      curCpuSys = s
      curCpuTotal = tot
      if (prevCpu && tot > prevCpu.cpuTotal) {
        const dt = tot - prevCpu.cpuTotal
        const du = Math.max(0, u - prevCpu.cpuUser)
        const ds = Math.max(0, s - prevCpu.cpuSys)
        cpuUser = clampPercent((du / dt) * 100)
        cpuSys = clampPercent((ds / dt) * 100)
        cpuUsage = clampPercent(((du + ds) / dt) * 100)
      } else {
        cpuUsage = clampPercent((loadAvg[0] / cores) * 100)
      }
    } else if (kv.get('MACCPU')) {
      const macCpu = kv.get('MACCPU') || ''
      const uM = macCpu.match(/([\d.]+)%\s*user/)
      const sM = macCpu.match(/([\d.]+)%\s*sys/)
      cpuUser = uM ? clampPercent(Number(uM[1])) : 0
      cpuSys = sM ? clampPercent(Number(sM[1])) : 0
      cpuUsage = clampPercent(cpuUser + cpuSys)
    }

    // Memory
    let mem = { totalBytes: 0, usedBytes: 0, availableBytes: 0, swapUsedBytes: 0, usagePercent: 0 }
    if (kv.get('MEMINFO')) {
      mem = parseLinuxMeminfo(kv.get('MEMINFO')!)
    } else if (kv.get('VMSTAT') && kv.get('MACMEM')) {
      const totalB = Number(kv.get('MACMEM')) || 0
      const parsed = parseMacVmStat(kv.get('VMSTAT')!.replace(/;/g, '\n'), totalB)
      mem = { totalBytes: totalB, ...parsed, swapUsedBytes: 0 }
    }

    // Network
    const netParts = (kv.get('NET') || 'eth0 0 0').split(/\s+/)
    const iface = netParts[0] || 'eth0'
    const rxTotal = Number(netParts[1]) || 0
    const txTotal = Number(netParts[2]) || 0
    let rxBps = 0
    let txBps = 0
    if (prevNet && now > prevNet.timestamp) {
      const dt = (now - prevNet.timestamp) / 1000
      if (dt > 0.3 && rxTotal >= prevNet.rxBytes && txTotal >= prevNet.txBytes) {
        rxBps = (rxTotal - prevNet.rxBytes) / dt
        txBps = (txTotal - prevNet.txBytes) / dt
      }
    }

    // Disk
    const dfParts = (kv.get('DF') || '').split(/\s+/)
    const diskTotal = (Number(dfParts[1]) || 0) * 1024
    const diskAvail = (Number(dfParts[3]) || 0) * 1024
    const diskUsed =
      osName === 'Darwin' ? Math.max(0, diskTotal - diskAvail) : (Number(dfParts[2]) || 0) * 1024
    const diskPercent = diskTotal > 0 ? clampPercent((diskUsed / diskTotal) * 100) : 0
    const diskMount = dfParts[5] || '/'

    const ioParts = (kv.get('DISKIO') || '0 0').split(/\s+/)
    const diskMb = Number(ioParts[0]) || 0
    const diskXfrs = Number(ioParts[1]) || 0
    let ioBps = 0
    let iops = 0
    if (prevDisk && now > prevDisk.timestamp && prevDisk.diskMb > 0) {
      const dt = (now - prevDisk.timestamp) / 1000
      if (dt > 0.3 && diskMb >= prevDisk.diskMb) {
        ioBps = ((diskMb - prevDisk.diskMb) * 1024 * 1024) / dt
        iops = Math.max(0, (diskXfrs - prevDisk.diskXfrs) / dt)
      }
    }

    if (this.histories.get(remote.id) === hist) {
      this.prevNetCounters.set(remote.id, { timestamp: now, rxBytes: rxTotal, txBytes: txTotal })
      this.prevDiskCounters.set(remote.id, { timestamp: now, diskMb, diskXfrs })
      if (curCpuTotal !== undefined && curCpuUser !== undefined && curCpuSys !== undefined) {
        this.prevRemoteCpu.set(remote.id, { cpuUser: curCpuUser, cpuSys: curCpuSys, cpuTotal: curCpuTotal })
      }
    }

    pushHistory(hist, now, cpuUsage, mem.usagePercent, rxBps, txBps, ioBps)

    return {
      id: remote.id,
      name: remote.name || host,
      kind: remote.kind,
      status: 'online',
      platform: osName,
      arch,
      cpuModel,
      cpuCores: cores,
      uptimeSec,
      ipAddress: null,
      lastSeenAt: now,
      collectedAt: now,
      probeTarget: target,
      probeMode: remote.probeMode,
      probeNote: null,
      cpu: { usagePercent: cpuUsage, userPercent: cpuUser, sysPercent: cpuSys, loadAvg, orcaCpuPercent: null },
      memory: {
        totalBytes: mem.totalBytes,
        usedBytes: mem.usedBytes,
        availableBytes: mem.availableBytes,
        usagePercent: mem.usagePercent,
        swapUsedBytes: mem.swapUsedBytes,
        orcaMemoryBytes: null
      },
      network: {
        interfaceName: iface,
        rxBytesPerSec: Math.round(rxBps),
        txBytesPerSec: Math.round(txBps),
        totalRxBytes: rxTotal,
        totalTxBytes: txTotal
      },
      disk: {
        mountPoint: diskMount,
        totalBytes: diskTotal,
        usedBytes: diskUsed,
        availableBytes: diskAvail,
        usagePercent: diskPercent,
        readBytesPerSec: Math.round(ioBps * 0.5),
        writeBytesPerSec: Math.round(ioBps * 0.5),
        ioTotalBytesPerSec: Math.round(ioBps),
        iops: Math.round(iops),
        volumes: [
          {
            mountPoint: diskMount,
            filesystem: dfParts[0] || '',
            totalBytes: diskTotal,
            usedBytes: diskUsed,
            availableBytes: diskAvail,
            usagePercent: diskPercent
          }
        ]
      },
      orca: {
        appMainMemBytes: null,
        appRendererMemBytes: null,
        appOtherMemBytes: null,
        appTotalMemBytes: null,
        appCpuPercent: null,
        activeAgents: 0,
        worktreeCount: 0,
        topWorktrees: []
      },
      history: {
        timestamps: hist.timestamps.slice(),
        cpu: hist.cpu.slice(),
        mem: hist.mem.slice(),
        netRx: hist.netRx.slice(),
        netTx: hist.netTx.slice(),
        diskIo: hist.diskIo.slice()
      },
      customConfigId: remote.customConfigId
    }
  }

  private async probeOrcaEnvironment(
    remote: DiscoveredRemoteMachine,
    hist: MachineHistory,
    now: number,
    timeoutMs: number
  ): Promise<MachineMetrics> {
    const envId = remote.probeTarget!
    const diag = await this.cli.runJson<OrcaDiagnosticsMemoryResult>(
      ['--environment', envId, 'diagnostics', 'memory', '--json'],
      { timeoutMs }
    )
    if (!diag) {
      throw new Error(`Orca environment "${envId}" did not respond`)
    }
    const appCpu = typeof diag.app?.cpu === 'number' ? clampPercent(diag.app.cpu * 100) : 0
    const appMem = typeof diag.app?.memory === 'number' ? diag.app.memory : 0
    const topWorktrees: WorktreeResourceItem[] = (diag.worktrees ?? [])
      .map((w) => ({
        worktreeId: w.worktreeId || '',
        name: w.worktreeName || w.repoName || 'workspace',
        repoName: w.repoName || '',
        cpuPercent: Math.round((Number(w.cpu) || 0) * 100 * 10) / 10,
        memoryBytes: Math.max(0, Number(w.memory) || 0),
        sessionsCount: Array.isArray(w.sessions) ? w.sessions.length : 0
      }))
      .sort((a, b) => b.memoryBytes - a.memoryBytes)
      .slice(0, 6)

    pushHistory(hist, now, appCpu, 0, 0, 0, 0)

    return {
      id: remote.id,
      name: remote.name,
      kind: 'environment',
      status: 'degraded',
      platform: remote.platform,
      arch: 'unknown',
      cpuModel: 'Remote Orca Runtime',
      cpuCores: 0,
      uptimeSec: null,
      ipAddress: null,
      lastSeenAt: now,
      collectedAt: now,
      probeTarget: envId,
      probeMode: 'orca-env',
      probeNote: 'Showing Orca process diagnostics; bind SSH or LAN endpoint for full host CPU/RAM/Net/Disk.',
      cpu: { usagePercent: appCpu, userPercent: appCpu, sysPercent: 0, loadAvg: [0, 0, 0], orcaCpuPercent: appCpu },
      memory: {
        totalBytes: 0,
        usedBytes: appMem,
        availableBytes: 0,
        usagePercent: 0,
        swapUsedBytes: 0,
        orcaMemoryBytes: appMem
      },
      network: { interfaceName: '-', rxBytesPerSec: 0, txBytesPerSec: 0, totalRxBytes: 0, totalTxBytes: 0 },
      disk: {
        mountPoint: '-',
        totalBytes: 0,
        usedBytes: 0,
        availableBytes: 0,
        usagePercent: 0,
        readBytesPerSec: 0,
        writeBytesPerSec: 0,
        ioTotalBytesPerSec: 0,
        iops: 0,
        volumes: []
      },
      orca: {
        appMainMemBytes: diag.app?.main?.memory ?? null,
        appRendererMemBytes: diag.app?.renderer?.memory ?? null,
        appOtherMemBytes: diag.app?.other?.memory ?? null,
        appTotalMemBytes: appMem,
        appCpuPercent: appCpu,
        activeAgents: 0,
        worktreeCount: diag.worktrees?.length ?? 0,
        topWorktrees
      },
      history: {
        timestamps: hist.timestamps.slice(),
        cpu: hist.cpu.slice(),
        mem: hist.mem.slice(),
        netRx: hist.netRx.slice(),
        netTx: hist.netTx.slice(),
        diskIo: hist.diskIo.slice()
      },
      customConfigId: remote.customConfigId
    }
  }

  private async probeHttpPeer(
    remote: DiscoveredRemoteMachine,
    hist: MachineHistory,
    now: number,
    timeoutMs: number
  ): Promise<MachineMetrics> {
    const url = resolvePeerEndpoint(remote.probeTarget!, '/telemetry')
    const payload = await readPeerTelemetry(remote.probeTarget!, remote.token, timeoutMs)

    pushHistory(
      hist,
      now,
      payload.cpu.usagePercent,
      payload.memory.usagePercent,
      payload.network.rxBytesPerSec,
      payload.network.txBytesPerSec,
      payload.disk.ioTotalBytesPerSec
    )

    return {
      id: remote.id,
      name: remote.name || payload.hostname,
      kind: remote.kind,
      status: 'online',
      platform: payload.platform,
      arch: payload.arch,
      cpuModel: payload.cpuModel,
      cpuCores: payload.cpuCores,
      uptimeSec: payload.uptimeSec,
      ipAddress: payload.ipAddress,
      lastSeenAt: now,
      collectedAt: now,
      probeTarget: url,
      probeMode: 'http',
      probeNote: null,
      cpu: payload.cpu,
      memory: payload.memory,
      network: payload.network,
      disk: payload.disk,
      orca: payload.orca,
      history: {
        timestamps: hist.timestamps.slice(),
        cpu: hist.cpu.slice(),
        mem: hist.mem.slice(),
        netRx: hist.netRx.slice(),
        netTx: hist.netTx.slice(),
        diskIo: hist.diskIo.slice()
      },
      customConfigId: remote.customConfigId
    }
  }
}
