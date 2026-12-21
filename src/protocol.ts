// Typed panel <-> worker RPC contract for Pulse Monitor for Orca.

import type {
  CustomMachineConfig,
  DashboardSnapshot,
  LiveTickPayload,
  DashboardQuery, CsvQuery, WideOptions, ProbeInput, ProbeResult, LanPairingRequest, LanPairingState
} from './types'

declare module 'orca' {
  interface PluginRequests {
    'monitor.lanPairing': {
      input: LanPairingRequest
      output: LanPairingState
    }
    'monitor.getSnapshot': {
      input: DashboardQuery | undefined
      output: DashboardSnapshot
    }
    'monitor.getTick': {
      input: DashboardQuery | undefined
      output: LiveTickPayload
    }
    'monitor.testMachine': {
      input: ProbeInput
      output: ProbeResult
    }
    'monitor.getBotAvatars': {
      input: { source?: string; forceRefresh?: boolean } | undefined
      output: { sourceId: string; avatars: Record<string, string>; unavailable?: boolean }
    }
    'monitor.saveCustomMachine': {
      input: {
        id?: string
        name: string
        mode: 'ssh' | 'http'
        target: string
        token?: string
        linkedDeviceId?: string | null
      }
      output: { ok: true; machine: CustomMachineConfig; machines: CustomMachineConfig[] }
    }
    'monitor.deleteCustomMachine': {
      input: { id: string }
      output: { ok: true; machines: CustomMachineConfig[] }
    }
    'monitor.setMachineHidden': {
      input: { id: string; hidden: boolean }
      output: { ok: true }
    }
    'monitor.probeMachinesNow': {
      input: Record<string, never> | undefined
      output: { ok: true; generatedAt: number }
    }
    'monitor.openWideDashboard': {
      input: WideOptions | undefined
      output: { ok: boolean; url: string | null; message: string }
    }
    'monitor.openWorkspace': {
      input: { workspaceId: string; sessionId?: string }
      output: { ok: boolean; focused?: boolean; message?: string }
    }
    'monitor.exportCsv': {
      input: CsvQuery
      output: { filename: string; csv: string }
    }
  }

  interface PluginPanelEvents {
    'monitor.tick': LiveTickPayload
    'monitor.snapshot': DashboardSnapshot
  }
}

export {}
