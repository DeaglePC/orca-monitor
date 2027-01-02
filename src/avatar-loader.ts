// Cached real Orca bot avatar loader.
// Reads ~/.orca/bots/<folder>/avatar.{png,jpg,jpeg,webp}, downscales to crisp 72x72 Retina
// JPEG thumbnails (~3-5 KB each) via macOS `sips` (or raw if already small) so all bot avatars
// fit comfortably under Orca's 1 MiB RPC payload limit.

import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { execFileAsync, getActiveProfileStateDbPath, getOrcaDataDir } from './orca-paths'
import { querySqliteReadonly } from './sqlite-reader'

interface CachedAvatar {
  filePath: string
  mtimeMs: number
  dataUri: string
}

const MAX_RAW_INLINE_BYTES = 36 * 1024
const AVATAR_CANDIDATES = ['avatar.png', 'avatar.jpg', 'avatar.jpeg', 'avatar.webp']

// A panel reply has a 1 MiB limit. On systems without a thumbnail encoder a
// single avatar may take 48 KiB. Use an ID cursor so concurrent additions do
// not shift an offset and duplicate a page or skip an existing Bot.
export function avatarPage(all: Record<string, string>, after = '') {
  const avatars: Record<string, string> = Object.create(null)
  let bytes = 0
  let last = ''
  for (const id of Object.keys(all).sort()) {
    if (id <= after) continue
    const size = Buffer.from(JSON.stringify(id)).length + all[id].length + 4
    if (size > 768 * 1024) continue
    if (bytes + size > 768 * 1024) return { avatars, nextAfter: last }
    avatars[id] = all[id]
    bytes += size
    last = id
  }
  return { avatars }
}

function mimeFromExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  return 'image/png'
}

export class BotAvatarLoader {
  private orcaDataDir: string
  private homeDir: string
  private cache = new Map<string, CachedAvatar>()

  constructor(opts?: { orcaDataDir?: string; homeDir?: string }) {
    this.orcaDataDir = opts?.orcaDataDir ?? getOrcaDataDir()
    this.homeDir = opts?.homeDir ?? os.homedir()
  }

  /** Returns map of botId -> `data:image/...;base64,...` for all bots that have a local avatar image. */
  async loadAll(): Promise<Record<string, string>> {
    const profileDb = await getActiveProfileStateDbPath(this.orcaDataDir)
    if (!profileDb) return {}

    const rows = await querySqliteReadonly<{ domain: string; payload: string }>(
      profileDb,
      `SELECT domain, payload FROM profile_state_documents WHERE domain IN ('bots', 'folderWorkspaces')`
    )
    const docs = new Map<string, unknown>()
    for (const r of rows) {
      try {
        docs.set(r.domain, JSON.parse(r.payload))
      } catch {
        // ignore
      }
    }

    const folderPathById = new Map<string, string>()
    const folderWorkspaces = Array.isArray(docs.get('folderWorkspaces'))
      ? (docs.get('folderWorkspaces') as Array<{ id?: string; folderPath?: string }>)
      : []
    for (const fw of folderWorkspaces) {
      if (fw.id && fw.folderPath) folderPathById.set(fw.id, fw.folderPath)
    }

    const bots = Array.isArray(docs.get('bots'))
      ? (docs.get('bots') as Array<{ id?: string; folder?: string; folderWorkspaceId?: string }>)
      : []

    const entries = await Promise.all(
      bots.map(async (b): Promise<[string, string] | null> => {
        if (!b.id) return null
        const dirs: string[] = []
        if (b.folderWorkspaceId && folderPathById.has(b.folderWorkspaceId)) {
          dirs.push(folderPathById.get(b.folderWorkspaceId)!)
        }
        if (b.folder) {
          dirs.push(path.join(this.homeDir, '.orca', 'bots', b.folder))
        }
        const imgPath = await this.findAvatarFile(dirs)
        if (!imgPath) return null
        const dataUri = await this.loadThumbnailDataUri(b.id, imgPath)
        return dataUri ? [b.id, dataUri] : null
      })
    )

    const out: Record<string, string> = Object.create(null)
    for (const item of entries) {
      if (item) out[item[0]] = item[1]
    }
    return out
  }

  private async findAvatarFile(dirs: string[]): Promise<string | null> {
    const visited = new Set<string>()
    for (const dir of dirs) {
      const norm = path.normalize(dir)
      if (visited.has(norm)) continue
      visited.add(norm)
      for (const name of AVATAR_CANDIDATES) {
        const candidate = path.join(norm, name)
        try {
          const st = await fs.stat(candidate)
          if (st.isFile() && st.size > 0) return candidate
        } catch {
          // try next
        }
      }
    }
    return null
  }

  private async loadThumbnailDataUri(botId: string, filePath: string): Promise<string | null> {
    try {
      const st = await fs.stat(filePath)
      const cached = this.cache.get(botId)
      if (cached && cached.filePath === filePath && cached.mtimeMs === st.mtimeMs) {
        return cached.dataUri
      }

      let dataUri: string | null = null

      // Small files can be inlined directly without spawning a subprocess
      if (st.size <= MAX_RAW_INLINE_BYTES) {
        const raw = await fs.readFile(filePath)
        dataUri = `data:${mimeFromExt(filePath)};base64,${raw.toString('base64')}`
      } else if (process.platform === 'darwin') {
        // Use macOS native `sips` to downscale to crisp 80x80 Retina JPEG (~3-5 KB)
        const tmpOut = path.join(
          os.tmpdir(),
          `orca-mon-av-${process.pid}-${botId.replace(/[^a-zA-Z0-9_-]/g, '')}-${Date.now()}.jpg`
        )
        try {
          await execFileAsync(
            'sips',
            ['-Z', '80', '-s', 'format', 'jpeg', '-s', 'formatOptions', '84', filePath, '--out', tmpOut],
            { timeoutMs: 4_000 }
          )
          const thumb = await fs.readFile(tmpOut)
          if (thumb.length > 0 && thumb.length <= 64 * 1024) {
            dataUri = `data:image/jpeg;base64,${thumb.toString('base64')}`
          }
        } catch {
          // fallback ignored
        } finally {
          await fs.rm(tmpOut, { force: true }).catch(() => {})
        }
      }

      if (dataUri) {
        this.cache.set(botId, { filePath, mtimeMs: st.mtimeMs, dataUri })
      }
      return dataUri
    } catch {
      return null
    }
  }
}
