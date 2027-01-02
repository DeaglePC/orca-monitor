// Orca 1.4.330 exposes native page navigation to the CLI. Its worker API has no
// open-panel action. Never construct an http:// URL or a workspace tab for this.
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { OrcaCliRunner } from './orca-paths'
import type { PageOptions } from './types'

export const PAGE_ID = 'monitor-page'
export const SIDEBAR_ID = 'monitor-dashboard'

interface Installation {
  pluginKey: string
  panels?: Array<{ id: string; placement?: string }>
  status?: string
  source?: { reference?: string }
}

// Local, dev and Git installs use different publishers. Do not open a different
// copy with its own preferences when a local and a Git install coexist.
export function pagePluginKey(plugins: Installation[], root: string): string | null {
  const candidates = plugins.filter(p => /^[a-z0-9._-]+\.pulse-monitor$/i.test(p.pluginKey) &&
    p.panels?.some(panel => panel.id === PAGE_ID) && (!p.status || p.status === 'running' || p.status === 'idle'))
  const found = candidates.find(p => path.basename(root) === p.pluginKey ||
    (p.source?.reference && path.isAbsolute(p.source.reference) && path.resolve(p.source.reference) === path.resolve(root)) ||
    root.split(path.sep).includes(p.pluginKey))
  return found?.pluginKey ?? (candidates.length === 1 ? candidates[0].pluginKey : null)
}

export class PageNavigation {
  private pending: { opts: PageOptions; expires: number } | null = null
  private opening: Promise<boolean> | null = null
  private key: string | null = null

  constructor(private readonly cli: OrcaCliRunner, private readonly wakePage?: () => void) {}

  surface(panelId: string) {
    const page = panelId === PAGE_ID
    const launch = page && this.pending && Date.now() < this.pending.expires ? this.pending.opts : null
    if (page) this.pending = null
    return { page, launch }
  }

  open(opts?: PageOptions): Promise<boolean> {
    if (this.opening) return this.opening
    this.opening = this.navigate(opts).catch(() => {
      this.pending = null
      this.key = null
      return false
    }).finally(() => { this.opening = null })
    return this.opening
  }

  private async navigate(opts?: PageOptions): Promise<boolean> {
    this.pending = null
    if (!this.key) {
      const result = await this.cli.runJson<{ plugins: Installation[] }>(['plugin', 'list', '--json'], { timeoutMs: 5000 })
      if (!Array.isArray(result?.plugins)) return false
      this.key = pagePluginKey(result.plugins, path.dirname(path.dirname(fileURLToPath(import.meta.url))))
    }
    if (!this.key) return false
    // The page may request its initial state before plugin open resolves.
    this.pending = opts?.view ? { opts, expires: Date.now() + 15_000 } : null
    const opened = await this.cli.runJson(['plugin', 'open', this.key, '--panel', PAGE_ID, '--json'], { timeoutMs: 8000 })
    if (!opened) {
      this.key = null
      this.pending = null
      return false
    }
    // An already-visible page will not mount a second time. Both the
    // existing frame and a freshly mounted frame use the same one-shot read.
    if (this.pending) this.wakePage?.()
    return true
  }
}
