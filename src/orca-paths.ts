// Cross-platform Orca data path discovery and CLI execution helpers.

import { execFile } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'

export interface ExecResult {
  stdout: string
  stderr: string
}

export function execFileAsync(
  file: string,
  args: readonly string[],
  opts?: { timeoutMs?: number; maxBuffer?: number; signal?: AbortSignal; env?: Record<string, string | undefined> }
): Promise<ExecResult> {
  return new Promise<ExecResult>((resolve, reject) => {
    const envPath = process.env.PATH ?? ''
    const extraPath =
      process.platform === 'darwin'
        ? '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin'
        : process.platform === 'linux'
          ? '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
          : ''
    const env = opts?.env ?? {
      ...process.env,
      PATH: extraPath ? `${extraPath}:${envPath}` : envPath
    }
    execFile(
      file,
      args,
      {
        env,
        timeout: opts?.timeoutMs ?? 10_000,
        maxBuffer: opts?.maxBuffer ?? 16 * 1024 * 1024,
        signal: opts?.signal
      },
      (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || err.message || 'exec failed').trim()
          reject(new Error(`${file} ${args.slice(0, 2).join(' ')}: ${msg}`))
          return
        }
        resolve({ stdout: stdout ?? '', stderr: stderr ?? '' })
      }
    )
  })
}

export function getOrcaDataDir(): string {
  const fromEnv = (process.env.ORCA_DATA_DIR ?? '').trim()
  if (fromEnv) return fromEnv
  const home = os.homedir()
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'orca')
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
    return path.join(appData, 'orca')
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config')
  return path.join(xdg, 'orca')
}

export async function getActiveProfileStateDbPath(orcaDataDir = getOrcaDataDir()): Promise<string | null> {
  let profileId = 'local-default'
  try {
    const idxRaw = await fs.readFile(path.join(orcaDataDir, 'orca-profile-index.json'), 'utf8')
    const idx = JSON.parse(idxRaw) as { activeProfileId?: string }
    if (idx.activeProfileId) profileId = idx.activeProfileId
  } catch {
    // Fallback to local-default
  }
  const dbPath = path.join(orcaDataDir, 'profiles', profileId, 'profile-state.db')
  try {
    await fs.access(dbPath)
    return dbPath
  } catch {
    return null
  }
}

export class OrcaCliRunner {
  private cachedExe: string | null = null
  private getOverride: () => string

  constructor(getOverride: () => string = () => '') {
    this.getOverride = getOverride
  }

  async resolveExecutable(): Promise<string> {
    const override = this.getOverride().trim()
    if (override) return override
    const fromEnv = (process.env.ORCA_CLI_COMMAND ?? '').trim()
    if (fromEnv) return fromEnv
    if (this.cachedExe) return this.cachedExe

    const candidates =
      process.platform === 'darwin'
        ? ['/usr/local/bin/orca', '/opt/homebrew/bin/orca', 'orca']
        : process.platform === 'linux'
          ? ['orca-ide', '/usr/local/bin/orca-ide', '/usr/local/bin/orca', 'orca']
          : ['orca']

    for (const c of candidates) {
      if (!c.includes('/') && !c.includes('\\')) {
        this.cachedExe = c
        return c
      }
      try {
        await fs.access(c)
        this.cachedExe = c
        return c
      } catch {
        // try next
      }
    }
    return 'orca'
  }

  async runJson<T>(
    args: readonly string[],
    opts?: { timeoutMs?: number; signal?: AbortSignal }
  ): Promise<T | null> {
    const exe = await this.resolveExecutable()
    try {
      const { stdout } = await execFileAsync(exe, args, {
        timeoutMs: opts?.timeoutMs ?? 8_000,
        signal: opts?.signal
      })
      const trimmed = stdout.trim()
      if (!trimmed) return null
      const parsed = JSON.parse(trimmed) as { ok?: boolean; result?: T }
      if (parsed && parsed.ok && parsed.result !== undefined) {
        return parsed.result
      }
      return null
    } catch {
      return null
    }
  }
}
