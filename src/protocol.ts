// Typed panel <-> worker RPC contract for Pulse Monitor for Orca.
import type { PanelPart } from './panel-transfer'

import type {
  CustomMachineConfig,
  DashboardSnapshot,
  LiveTickPayload,
  DashboardQuery, CsvQuery, WideOptions, PageOptions, ProbeInput, ProbeResult, LanPairingRequest, LanPairingState
} from './types'

declare module 'orca' {
  interface PluginRequests {
    'monitor.surface': {
      input: Record<string, never> | undefined
      output: { page: boolean; launch: PageOptions | null }
    }
    'monitor.openPage': {
      input: PageOptions | undefined
      output: { ok: boolean }
    }
    'monitor.lanPairing': {
      input: LanPairingRequest
      output: LanPairingState
    }
    'monitor.getSnapshot': {
      input: (DashboardQuery & { allowPending?: boolean }) | undefined
      output: DashboardSnapshot | PanelPart
    }
    'monitor.getTick': {
      input: DashboardQuery | undefined
      output: LiveTickPayload | PanelPart
    }
    'monitor.readPart': {
      input: { transfer: string; offset: number }
      output: PanelPart
    }
    'monitor.testMachine': {
      input: ProbeInput
      output: ProbeResult
    }
    'monitor.getBotAvatars': {
      input: { source?: string; forceRefresh?: boolean; after?: string } | undefined
      output: { sourceId: string; avatars: Record<string, string>; unavailable?: boolean; nextAfter?: string }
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
      output: { filename: string; csv: string } | PanelPart
    }
  }

  interface PluginPanelEvents {
    'monitor.invalidate': { full: boolean }
    'monitor.navigate': Record<string, never>
    'monitor.tick': LiveTickPayload
    'monitor.snapshot': DashboardSnapshot
  }
}

export {}
