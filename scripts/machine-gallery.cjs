// Development fixture. No discovery, network requests or clipboard writes.
function machineFixture() {
  const now = window.demo.generatedAt
  const MiB = 1024 ** 2
  const GiB = 1024 ** 3
  const machines = [
    ['local', 'Studio M4', 'local', 'macOS 15.6', 'Apple M4 Pro', 14, 32, 48, 28.1, 1024, 547, 6.4, 2.7, 24.5],
    ['build', 'Build 01', 'ssh', 'Ubuntu 24.04', 'AMD EPYC 9354P', 32, 67, 128, 96.4, 2048, 1212, 15.8, 6.3, 56.2],
    ['lab', 'Render Lab', 'http', 'Windows 11', 'AMD Ryzen 9 9950X', 16, 48, 64, 41.8, 2048, 1450, 8.3, 1.5, 13.6],
    ['ci', 'Runner 02', 'ssh', 'Ubuntu 24.04', 'Intel Xeon Silver', 12, 94, 32, 28.6, 512, 395, 4.5, 2.4, 75.5],
    ['archive', 'Archive', 'http', 'Linux', 'Intel Core i7', 8, 21, 16, 9.5, 1024, 713, 2.3, 0.6, 6.2]
  ].map(([id, name, mode, platform, cpuModel, cpuCores, cpu, ram, used, disk, stored, rx, tx, io], index) => {
    const ipAddress = '192.0.2.' + (21 + index)
    const probeTarget = mode === 'http' ? `http://${ipAddress}:19680/telemetry` : mode === 'ssh' ? `ops@${ipAddress}` : null
    const lastSeenAt = now - [0, 2000, 4000, 1000, 582000][index]
    const worktrees = index ? [['render-queue', 518], ['scene-kit', 281]] : [['studio-web', 312], ['api-gateway', 238], ['design-system', 156]]
    const orca = mode === 'ssh' ? null : {
      appMainMemBytes: (index ? 405 : 326) * MiB, appRendererMemBytes: (index ? 832 : 584) * MiB,
      appTotalMemBytes: (index ? 2134 : 1465) * MiB,
      topWorktrees: worktrees.map(
        ([name, size]) => ({ name, memoryBytes: size * MiB })
      )
    }
    // Each deterministic series ends at the displayed value.
    const samples = (end, phase, lows, highs) => Array.from({ length: 48 }, (_, i) => {
      if (i === 47) return end
      const x = i + index * 7 + phase
      const wave = Math.sin(x / 3.1) * .4 + Math.sin(x / 1.3) * .15 + Math.sin(x * 2.1) * .08
        + Math.sin(x / 6.8) * .23 + Math.cos(x / 1.9) ** 12 * .14
      return end + wave * (wave < 0 ? lows : highs)
    })
    const load = cpuCores * cpu / 100
    const mem = 100 * used / ram
    return {
      id, name, platform, cpuModel, cpuCores, ipAddress, orca, lastSeenAt, collectedAt: now,
      kind: ['local', 'ssh', 'custom', 'ssh', 'custom'][index], probeMode: mode, probeTarget,
      customConfigId: mode === 'http' ? 'cfg-' + id : null, uptimeSec: (6 + 11 * index) * 86400 + 14400,
      status: id === 'archive' ? 'offline' : 'online', probeNote: id === 'archive' ? 'Connection timed out' : null,
      cpu: { usagePercent: cpu, userPercent: cpu - 7 - index, sysPercent: 7 + index, loadAvg: [load, load * .91, load * .78], orcaCpuPercent: orca ? 5.3 + index : null },
      memory: { totalBytes: ram * GiB, usedBytes: used * GiB, availableBytes: (ram - used) * GiB, swapUsedBytes: index ? 856 * MiB : 0, usagePercent: mem },
      disk: { totalBytes: disk * GiB, usedBytes: stored * GiB, usagePercent: stored * 100 / disk, ioTotalBytesPerSec: io * MiB, iops: Math.round(io * 32) },
      network: {
        interfaceName: ['en0', 'eth0', 'Ethernet', 'ens3', 'eth0'][index],
        rxBytesPerSec: rx * MiB, txBytesPerSec: tx * MiB, totalRxBytes: rx * 18 * GiB, totalTxBytes: tx * 24 * GiB
      },
      history: {
        timestamps: Array.from({ length: 48 }, (_, i) => lastSeenAt - (47-i)*2000),
        cpu: samples(cpu, 3, 26, Math.min(32, 100 - cpu)), mem: samples(mem, 9, 11, 8),
        netRx: samples(rx, 8, rx, rx * 1.5).map(n => n * MiB), netTx: samples(tx, 13, tx, tx * 2).map(n => n * MiB),
        diskIo: samples(io, 18, io, io * 1.8).map(n => n * MiB)
      }
    }
  })

  window.showDemoFleet = (size) => {
    const shown = machines.slice(0, size)
    const online = shown.filter(m => m.status === 'online')
    const sum = (fn) => online.reduce((acc, m) => acc + fn(m), 0)
    const totalCpuCores = sum(m => m.cpuCores)
    const totalMemBytes = sum(m => m.memory.totalBytes)
    const usedMemBytes = sum(m => m.memory.usedBytes)
    window.demo.machines = shown
    window.demo.fleet = {
      totalMachines: size, onlineMachines: online.length, pairedOnlyMachines: 0, fullMetricsMachines: online.length,
      totalCpuCores, avgCpuPercent: sum(m => m.cpuCores * m.cpu.usagePercent) / totalCpuCores,
      totalMemBytes, usedMemBytes, memPercent: 100 * usedMemBytes / totalMemBytes,
      totalNetRxBps: sum(m => m.network.rxBytesPerSec), totalNetTxBps: sum(m => m.network.txBytesPerSec)
    }
    window.demo.tokenSources = shown.filter(m => m.probeMode !== 'ssh').map(m => ({
      id: m.id, name: m.name, kind: m.id === 'local' ? 'local' : 'lan-http', status: m.status, endpoint: m.probeTarget
    }))
    window.demo.customMachines = shown.filter(m => m.customConfigId).map(m => ({
      id: m.customConfigId, name: m.name, mode: m.probeMode, target: m.probeTarget, token: 'demo-placeholder'
    }))
  }
  window.showDemoFleet(3)
  Object.assign(window.demo.settings, { enablePeerTelemetryServer: false, remoteProbeEnabled: true })
  window.testResult = { ok: true, code: 'ok', hostname: 'Studio Mini', latencyMs: 18 }
}

module.exports = async ({ page, capture, theme, lang }) => {
  const $ = (selector) => page.locator(selector)
  await page.evaluate(machineFixture)

  const refresh = async () => {
    await $('#refreshBtn').click()
    await $('#refreshBtn:not(.is-spinning)').waitFor()
  }
  await refresh()
  await $('[data-view=machines]').click()
  await $('[data-machine-layout=cards]').click()
  await $('#machineIssuesFirst').check()
  await $('[data-machine-id=lab]').waitFor()
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: viewport.width, height: 1020 })
  await capture('machines')
  await page.setViewportSize(viewport)

  await page.evaluate(() => window.showDemoFleet(5))
  await refresh()
  await $('[data-machine-layout=list]').click()
  await $('[data-machine-details=ci]').click()
  await $('[data-delete-custom=cfg-archive]').click()
  await $('[data-confirm-remove=archive]').waitFor()
  await capture('machine-list', $('.machines-section'))
  await $('[data-cancel-remove=archive]').click()

  await page.setViewportSize({ width: 480, height: 950 })
  await $('#addMachineBtn').click()
  await $('#mfName').fill('Studio Mini')
  await $('#mfMode').selectOption('http')
  await $('#mfTarget').fill('http://192.0.2.35:19680/telemetry')
  await $('#mfToken').fill('demo-placeholder')
  await $('#testMachineBtn').click()
  await $('#machineFormFeedback.has-success').waitFor()
  await capture('probe', $('#machineFormDrawer .form-card'))

  await page.evaluate(() => {
    window.testResult = { ok: false, code: 'timeout', latencyMs: 4000 }
  })
  await $('#mfMode').selectOption('ssh')
  await $('#mfName').fill('Compute 03')
  await $('#mfTarget').fill('ops@192.0.2.36')
  await $('#testMachineBtn').click()
  await $('#machineFormFeedback.has-error').waitFor()
  await capture('connection', $('#machineFormDrawer .form-card'))
  await $('#cancelMachineFormBtn').click()

  await page.evaluate(() => {
    Object.assign(window.demo.settings, {
      enablePeerTelemetryServer: true, peerTelemetryReady: true,
      peerTelemetryPort: 19680, peerTelemetryToken: 'demo-placeholder', peerTelemetryError: null
    })
  })
  await refresh()
  await $('#copyPeerUrlBtn').waitFor()
  await capture('lan', $('#peerEndpointBanner'))
}

module.exports.machineFixture = machineFixture
