import { querySqliteReadonly } from './sqlite-reader'
import type { AutomationUsageRow } from './types'
import type { TokenEventRecord } from './token-collector'

export type AutomationRun = Pick<AutomationUsageRow, 'id' | 'name' | 'trigger'> & {
  runId: string
  botId?: string
}

type JournalTurn = {
  session_id: string
  payload_json: string
  provider: string | null
  workspace_id: string | null
  updated_at: number | null
  thread_ids: string | null
  codex_thread_id?: string | null
  codex_turn_id?: string | null
  provider_turn_id?: string | null
  automation_json?: string | null
}

export type JournalTurnCache = Map<string,{revision:string; rows:JournalTurn[]}>

export async function journalColumns(db: string) {
  return new Set((await querySqliteReadonly<{ name: string }>(db, 'PRAGMA table_info(journal_items)', 'required')).map(c => c.name))
}

/** Link each turn to its own initiating message, even when a task reuses a
 * chat. Only project the run metadata, never the prompt or the task payload. */
export async function readJournalTurns(db: string, options?: {
  columns: Set<string>; cache: JournalTurnCache; refresh: boolean
}): Promise<JournalTurn[]> {
  const columns = options?.columns ?? await journalColumns(db)
  if (!columns.size) {
    options?.cache.clear()
    return []
  }
  const canLink = columns.has('epoch') && columns.has('item_id')
  const run = '$.body.automationRun'
  const selectRun = canLink ? `,
    CASE WHEN instr(u.payload_json, '"automationRun"') > 0 THEN
      CASE WHEN json_valid(u.payload_json) THEN
        json_extract(u.payload_json, '${run}.runId', '${run}.trigger', '${run}.automation.id',
          '${run}.automation.name', '${run}.automation.bot.botId')
      END
    END AS automation_json` : ''
  const join = canLink ? `LEFT JOIN journal_items u
    ON u.session_id = i.session_id AND u.epoch = i.epoch AND u.kind = 'message'
    AND u.item_id = CASE WHEN json_valid(i.payload_json) THEN json_extract(i.payload_json, '$.body.userItemId') END` : ''
  // A session record can contain the full last prompt and response. Repeating
  // it on each turn also overflows the 32 MiB fallback CLI buffer on large
  // profiles. Project only fields used for accounting and deduplication.
  const query = (where = '') => querySqliteReadonly<JournalTurn>(db, `
    SELECT i.session_id,
           json_object('itemId',json_extract(i.payload_json,'$.itemId'),
             'body',json_object('turnId',json_extract(i.payload_json,'$.body.turnId'),
               'providerTurnId',json_extract(i.payload_json,'$.body.providerTurnId'),
               'state',json_extract(i.payload_json,'$.body.state'),
               'startedAt',json_extract(i.payload_json,'$.body.startedAt'),
               'completedAt',json_extract(i.payload_json,'$.body.completedAt'),
               'durationMs',json_extract(i.payload_json,'$.body.durationMs'),
               'contextUsage',json_object('used',json_extract(i.payload_json,'$.body.contextUsage.used')))) AS payload_json,
           json_extract(r.record_json,'$.provider') AS provider,
           json_extract(r.record_json,'$.location.workspaceId') AS workspace_id,
           json_extract(r.record_json,'$.updatedAt') AS updated_at,
           (SELECT json_group_array(coalesce(json_extract(link.value,'$.handle.threadId'),json_extract(link.value,'$.handle.sessionId')))
            FROM json_each(r.record_json,'$.providerHandleChain') link WHERE link.type='object') AS thread_ids
      ${columns.has('provider_turn_id') ? ', i.provider_turn_id' : ''}
      ${columns.has('codex_thread_id') ? ', i.codex_thread_id' : ''}
      ${columns.has('codex_turn_id') ? ', i.codex_turn_id' : ''}
      ${selectRun}
    FROM journal_items i
    LEFT JOIN agent_session_records r ON r.session_id = i.session_id AND json_valid(r.record_json)
    ${join}
    WHERE ${columns.has('turn_marker') ? 'i.turn_marker = 1 AND' : ''} i.kind = 'turn' AND json_valid(i.payload_json) ${where}`,'required')
  // Older layouts lack a revision signal or the indexed turn marker. Always
  // read them in full instead of pinning legacy usage to an unknown revision.
  if (!options || !columns.has('turn_marker')) return query()
  const state = new Set((await querySqliteReadonly<{name:string}>(db,'PRAGMA table_info(journal_chat_state)','required')).map(c=>c.name))
  if (!['session_id','epoch','last_sequence','last_activity_at'].every(k => state.has(k))) return query()
  const keys = await querySqliteReadonly<{session_id:string; revision:string|null}>(db, `
    SELECT s.session_id,
      CASE WHEN c.epoch IS NOT NULL AND c.last_sequence IS NOT NULL AND json_valid(r.record_json)
        THEN json_array(c.epoch,c.last_sequence,c.last_activity_at,json_extract(r.record_json,'$.updatedAt'),
          json_extract(r.record_json,'$.provider'),json_extract(r.record_json,'$.location.workspaceId')) END revision
    FROM (SELECT DISTINCT session_id FROM journal_items WHERE turn_marker=1) s
    LEFT JOIN journal_chat_state c ON c.session_id=s.session_id
    LEFT JOIN agent_session_records r ON r.session_id=s.session_id`,'required')
  const next: JournalTurnCache = new Map()
  const needed: string[] = []
  for (const {session_id:id,revision} of keys) {
    const previous = options.cache.get(id)
    if (!options.refresh && revision && previous?.revision === revision) next.set(id,previous)
    else {
      next.set(id,{revision:revision || '',rows:[]})
      needed.push(id)
    }
  }
  // Small indexed queries bound synchronous SQLite work and CLI output.
  // Only publish a new cache once all reads succeeded, including deletions.
  for (let i=0; i<needed.length; i+=48) {
    const hex = Buffer.from(JSON.stringify(needed.slice(i,i+48))).toString('hex')
    const batch = await query(`AND i.session_id IN (SELECT value FROM json_each(CAST(X'${hex}' AS TEXT)))`)
    for (const row of batch) next.get(row.session_id)?.rows.push(row)
    if (i+48 < needed.length) await new Promise(resolve=>setTimeout(resolve,0))
  }
  options.cache.clear()
  const rows: JournalTurn[] = []
  for (const [id,entry] of next) {
    options.cache.set(id,entry)
    for (const row of entry.rows) rows.push(row)
  }
  return rows
}

// A native conversation can be resumed in several provider threads. One
// matching file is not evidence that all of its turns were billed there.
// A link can carry a task even if the journal has no charge for that turn.
type TurnLink = { automation?: AutomationRun; estimate?: TokenEventRecord }
export class JournalLinks {
  private threads = new Map<string, string[]>()
  private turns = new Map<string, Map<string, TurnLink | null>>()
  private replaced = new Set<TokenEventRecord>()

  link(provider: string, row: JournalTurn, turn: string | undefined, automation?: AutomationRun) {
    if (provider !== 'codex' && provider !== 'claude') return
    const nativeKey = provider + ':' + row.session_id
    let sessions = this.threads.get(nativeKey)
    if (!sessions) {
      const ids: unknown[] = JSON.parse(row.thread_ids || '[]')
      sessions = [...new Set([row.session_id, ...ids.filter((id): id is string => typeof id === 'string' && !!id)])]
      this.threads.set(nativeKey, sessions)
    }
    if (!turn || typeof turn !== 'string') return
    const link: TurnLink = { automation }
    const explicit = provider === 'codex' && typeof row.codex_thread_id === 'string' && row.codex_thread_id
    for (const id of explicit ? [explicit] : sessions) {
      const key = provider + ':' + id
      let index = this.turns.get(key)
      if (!index) this.turns.set(key, index = new Map())
      // If the same provider ID belongs to multiple native turns, do not
      // silently select a task or discard a different turn.
      index.set(turn, index.has(turn) ? null : link)
    }
    return link
  }

  match(event: TokenEventRecord): AutomationRun | undefined {
    if (!event.providerTurnId) return
    const id = event.providerSessionId || event.sessionId
    const link = this.turns.get(event.provider + ':' + id)?.get(event.providerTurnId)
    if (link?.estimate) this.replaced.add(link.estimate)
    return link?.automation
  }

  covered(event: TokenEventRecord, codexSummaries: Set<string>) {
    if (this.replaced.has(event)) return true
    // Only the legacy Codex summary represents a whole session. With more
    // than one handle we cannot attribute the other threads to a single file.
    if (event.provider !== 'codex' || !codexSummaries.size) return false
    const ids = this.threads.get('codex:' + event.sessionId) ?? [event.sessionId]
    return codexSummaries.has(event.sessionId) || (ids.length > 1 && ids.slice(1).every(id => codexSummaries.has(id)))
  }
}

export function parseAutomationRun(raw?: string | null): AutomationRun | undefined {
  if (!raw) return
  try {
    const [runId, trigger, id, name, botId] = JSON.parse(raw)
    if (typeof runId !== 'string' || !runId || typeof id !== 'string' || !id) return
    return {
      id, runId,
      name: typeof name === 'string' && name.trim() ? name.trim() : id,
      trigger: trigger === 'scheduled' || trigger === 'manual' ? trigger : 'other',
      botId: typeof botId === 'string' && botId ? botId : undefined
    }
  } catch {
    return
  }
}

// Aggregate only after normal source deduplication and date/provider filtering.
// A run can span many API calls. Renaming a task keeps its ID and latest name.
export class AutomationTotals {
  private groups = new Map<string, {
    row: AutomationUsageRow
    runIds: Set<string>
    last: number
  }>()

  add(ev: TokenEventRecord): void {
    const task = ev.automation
    if (!task) return
    const { id, name, trigger, runId } = task
    const key = trigger + ':' + id
    let group = this.groups.get(key)
    if (!group) {
      group = {
        row: { id, name, trigger, runs: 0, totalTokens: 0, requests: 0, costUsd: 0 },
        runIds: new Set(), last: ev.timestamp
      }
      this.groups.set(key, group)
    }
    const { row, runIds } = group
    if (ev.timestamp > group.last) {
      row.name = name
      group.last = ev.timestamp
    }
    runIds.add(runId)
    row.lastActiveAt = Math.max(row.lastActiveAt || 0, ev.timestamp)
    row.runs = runIds.size
    row.totalTokens += ev.totalTokens
    row.requests += ev.requests
    row.costUsd += ev.costUsd
  }

  rows(): AutomationUsageRow[] {
    return Array.from(this.groups.values(), g => g.row).sort((a, b) => b.totalTokens - a.totalTokens || a.name.localeCompare(b.name))
  }
}
