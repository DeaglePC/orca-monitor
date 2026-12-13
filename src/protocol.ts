// Typed panel <-> worker RPC contract for Orca Monitor.

import type {
  CustomMachineConfig,
  DashboardSnapshot,
  LiveTickPayload,
  RangePreset
} from './types'

declare module 'orca' {
  interface PluginRequests {
    'monitor.getSnapshot': {
      input?: { range?: RangePreset; agent?: string; source?: string; forceRefresh?: boolean }
      output: DashboardSnapshot
    }
    'monitor.getBotAvatars': {
      input?: { source?: string; forceRefresh?: boolean }
      output: { sourceId: string; avatars: Record<string, string> }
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
    'monitor.probeMachinesNow': {
      input?: Record<string, never>
      output: { ok: true; generatedAt: number }
    }
    'monitor.openWideDashboard': {
      input?: { locale?: string; source?: string }
      output: { ok: boolean; url: string | null; message: string }
    }
    'monitor.openWorkspace': {
      input: { workspaceId: string }
      output: { ok: boolean; message?: string }
    }
    'monitor.exportCsv': {
      input: { range?: RangePreset; agent?: string; source?: string; kind: 'bots' | 'projects' | 'models' }
      output: { filename: string; csv: string }
    }
  }

  interface PluginPanelEvents {
    'monitor.tick': LiveTickPayload
    'monitor.snapshot': DashboardSnapshot
  }
}

export {}
