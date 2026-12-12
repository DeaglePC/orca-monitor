// Fast read-only SQLite query helper.
// Uses built-in `node:sqlite` (Node 22.5+) when available and falls back to `sqlite3 -readonly -json`.

import * as fs from 'node:fs/promises'
import { execFileAsync } from './orca-paths'

interface NodeSqliteDatabase {
  prepare(sql: string): { all(...params: unknown[]): Record<string, unknown>[] }
  close(): void
}

interface NodeSqliteModule {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean; open?: boolean }) => NodeSqliteDatabase
}

let cachedNodeSqlite: NodeSqliteModule | null | undefined

async function loadNodeSqlite(): Promise<NodeSqliteModule | null> {
  if (cachedNodeSqlite !== undefined) return cachedNodeSqlite
  try {
    // Dynamic specifier prevents static bundler/transpiler failures on older Node runtimes
    const modName = 'node:' + 'sqlite'
    const mod = (await import(modName)) as unknown as NodeSqliteModule
    if (mod && typeof mod.DatabaseSync === 'function') {
      cachedNodeSqlite = mod
      return mod
    }
  } catch {
    // Fallback to CLI sqlite3
  }
  cachedNodeSqlite = null
  return null
}

export async function querySqliteReadonly<T extends Record<string, unknown> = Record<string, unknown>>(
  dbPath: string,
  sql: string
): Promise<T[]> {
  try {
    await fs.access(dbPath)
  } catch {
    return []
  }

  const sqlite = await loadNodeSqlite()
  if (sqlite) {
    let db: NodeSqliteDatabase | null = null
    try {
      db = new sqlite.DatabaseSync(dbPath, { readOnly: true })
      const stmt = db.prepare(sql)
      return stmt.all() as T[]
    } catch {
      // Fallback to CLI if node:sqlite encounters WAL/locking edge case
    } finally {
      try {
        db?.close()
      } catch {
        // ignore close error
      }
    }
  }

  try {
    const { stdout } = await execFileAsync(
      'sqlite3',
      ['-readonly', '-cmd', '.timeout 2000', '-json', dbPath, sql],
      { timeoutMs: 8_000, maxBuffer: 32 * 1024 * 1024 }
    )
    const trimmed = stdout.trim()
    if (!trimmed) return []
    const parsed = JSON.parse(trimmed)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}
