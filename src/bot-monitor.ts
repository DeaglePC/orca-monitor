// The dashboard has two independent sources of truth: what Orca scheduled and
// what the providers billed. Never infer a run outcome from cost or inactivity.
import * as path from 'node:path'
import { querySqliteReadonly } from './sqlite-reader'
import type { AutomationUsageRow, BotSignal, BotUsageRow, RunState, TaskSummary } from './types'

type Trigger = AutomationUsageRow['trigger']
type Task = { id: string; name: string; botId: string; enabled: boolean; nextRunAt: number | null }
interface Run {
  id: string
  taskId: string
  time: number
  state: RunState
  trigger: Trigger
}

interface Chat {
  workspace: string
  activity: number
  at: number | null
  state: string | null
  outcome: string | null
}

type BotMeta = { id: string; name: string; folderWorkspaceId: string | null }
type ChatState = Pick<BotSignal, 'lastActivityAt' | 'lastOutcome' | 'openChats'> & { openSince: number | null }
export type WorkspaceSignal = {
  state: 'working' | 'waiting' | 'done' | 'failed'
  at: number
  since?: number
  event?: boolean
  outcome?: BotSignal['lastOutcome']
}

// Agent events describe one terminal pane. A sibling finishing cannot
// acknowledge a permission prompt, or end a different pane's running turn.
export function workspaceSignal(panes: Map<string, WorkspaceSignal>): WorkspaceSignal | undefined {
  let waiting: WorkspaceSignal | undefined
  let working: WorkspaceSignal | undefined
  let finished: WorkspaceSignal | undefined
  for (const pane of panes.values()) {
    if (pane.state === 'waiting') {
      if (!waiting || (pane.since ?? pane.at) < (waiting.since ?? waiting.at)) waiting = pane
    } else if (pane.state === 'working') {
      if (!working || pane.at > working.at) working = pane
    } else if (!finished || pane.at >= finished.at) finished = pane
  }
  return waiting ?? working ?? finished
}

export interface BotHistory {
  available: boolean
  tasks: Map<string, Task>
  runs: Run[]
  chats: Map<string, ChatState>
}

export function emptyBotHistory(): BotHistory {
  return { available: false, tasks: new Map(), runs: [], chats: new Map() }
}

// Chat status already travels with each live sample. Only invalidate the
// dashboard's per-range task summaries when scheduler data actually changes.
export function sameSchedule(a: BotHistory, b: BotHistory): boolean {
  if (a.available !== b.available || a.tasks.size !== b.tasks.size || a.runs.length !== b.runs.length) return false
  for (const [key, task] of a.tasks) {
    const next = b.tasks.get(key)
    if (!next || task.name !== next.name || task.botId !== next.botId ||
        task.enabled !== next.enabled || task.nextRunAt !== next.nextRunAt) return false
  }
  return a.runs.every((run,i) => {
    const next = b.runs[i]
    return run.id === next.id && run.taskId === next.taskId && run.time === next.time &&
      run.state === next.state && run.trigger === next.trigger
  })
}

function normalizeTrigger(trigger: string): Trigger {
  return trigger === 'manual' || trigger === 'scheduled' ? trigger : 'other'
}

function runState(status: string): RunState {
  switch (status) {
    case 'completed': return 'completed'
    case 'dispatch_failed':
    case 'failed': return 'failed'
    case 'pending':
    case 'dispatching': return 'pending'
    case 'dispatched':
    case 'running': return 'running'
    case 'skipped': return 'skipped'
    case 'cancelled':
    case 'canceled': return 'cancelled'
    default: return typeof status === 'string' && status.startsWith('skipped_') ? 'skipped' : 'unknown'
  }
}

// Project individual fields inside SQLite. Raw automation records include prompts,
// launch instructions, service identities, output snapshots and error details.
async function loadRuns(db: string, history: BotHistory, bots: Map<string, BotMeta>): Promise<void> {
  const definitions = await querySqliteReadonly<Task & { enabledFlag: number }>(db, `
    SELECT json_extract(a.value, '$.id') id, json_extract(a.value, '$.name') name,
           json_extract(a.value, '$.bot.botId') botId, json_extract(a.value, '$.enabled') enabledFlag,
           json_extract(a.value, '$.nextRunAt') nextRunAt
    FROM profile_state_documents d, json_each(CASE WHEN json_valid(d.payload) THEN d.payload END) a
    WHERE d.domain = 'automations' AND a.type = 'object' AND json_type(a.value, '$.bot.botId') = 'text'`, 'required')
  for (const row of definitions) {
    if (!bots.has(row.botId) || !row.id || typeof row.id !== 'string') continue
    const enabled = row.enabledFlag === 1
    history.tasks.set(row.id, {
      id: row.id, botId: row.botId, name: typeof row.name === 'string' && row.name ? row.name : row.id,
      enabled, nextRunAt: enabled && Number.isFinite(row.nextRunAt) ? row.nextRunAt : null
    })
  }

  // Some profiles still store automationRuns in the original document. Use
  // exactly one layout. A sentinel distinguishes an empty log from no log.
  // A read failure must never be interpreted as a switch to a legacy layout.
  const columns = await querySqliteReadonly<{ name: string }>(db,
    'PRAGMA table_info(profile_state_automation_runs)', 'required')
  const table = columns.some(column => column.name === 'payload')
  const input = table
    ? 'SELECT payload AS r FROM profile_state_automation_runs'
    : `SELECT a.value AS r FROM profile_state_documents d,
        json_each(CASE WHEN json_valid(d.payload) THEN d.payload END) a
        WHERE d.domain='automationRuns' AND a.type='object'`
  const sentinel = table ? '' : ` WHERE EXISTS (SELECT 1 FROM profile_state_documents
    WHERE domain='automationRuns' AND CASE WHEN json_valid(payload) THEN json_type(payload)='array' END)`
  const runs = await querySqliteReadonly<{ id: string; taskId: string; time: number; status: string; trigger: string }>(db, `
    WITH runs AS (${input})
    SELECT json_extract(r,'$.id') id, json_extract(r,'$.automationId') taskId,
           coalesce(json_extract(r,'$.startedAt'), json_extract(r,'$.createdAt'), json_extract(r,'$.scheduledFor')) time,
           CASE WHEN json_extract(r,'$.errorCode')='runCancelled'
                  OR json_extract(r,'$.error')='Cancelled before Orca saw it finish.'
                THEN 'cancelled' ELSE json_extract(r,'$.status') END status,
           json_extract(r,'$.trigger') trigger
    FROM runs WHERE json_valid(r)
    UNION ALL SELECT NULL, NULL, NULL, NULL, NULL${sentinel}`, 'required')
  history.available = runs.length > 0
  const seen = new Set<string>()
  for (const run of runs) {
    if (typeof run.id !== 'string' || !run.id || !history.tasks.has(run.taskId) || seen.has(run.id) || !Number.isFinite(run.time)) continue
    seen.add(run.id)
    history.runs.push({ id: run.id, taskId: run.taskId, time: run.time, state: runState(run.status), trigger: normalizeTrigger(run.trigger) })
  }
  history.runs.sort((a, b) => b.time - a.time || a.id.localeCompare(b.id))
}

async function loadChats(db: string): Promise<Chat[]> {
  // Old installations may not expose chat state. Check compatibility before
  // the required read so that a temporary lock cannot erase open chats.
  const [supported] = await querySqliteReadonly(db, `
    SELECT 1 WHERE
      (SELECT count(*) FROM pragma_table_info('journal_chat_state')
       WHERE name IN ('session_id','workspace_id','last_activity_at')) = 3 AND
      (SELECT count(*) FROM pragma_table_info('agent_session_records')
       WHERE name IN ('session_id','record_json')) = 2`, 'required')
  if (!supported) return []
  // Do not load conversation names, messages or the prompt/reply in lastTurn.
  return querySqliteReadonly<Chat & Record<string, unknown>>(db, `
    SELECT c.workspace_id workspace, c.last_activity_at activity,
           json_extract(r.record_json,'$.lastTurn.at') at,
           json_extract(r.record_json,'$.lastTurn.state') state,
           json_extract(r.record_json,'$.lastTurn.outcome') outcome
    FROM journal_chat_state c JOIN agent_session_records r ON c.session_id=r.session_id
    WHERE c.workspace_id LIKE 'folder:%' AND json_valid(r.record_json)`, 'required')
}

export async function readBotHistory(
  profileDb: string | null, dataDir: string, bots: Map<string, BotMeta>, now = Date.now()
): Promise<BotHistory> {
  const history = emptyBotHistory()
  if (!profileDb || !bots.size) return history
  const byWorkspace = new Map<string, string>()
  for (const bot of bots.values()) {
    if (bot.folderWorkspaceId) byWorkspace.set('folder:' + bot.folderWorkspaceId.replace(/^folder:/, ''), bot.id)
  }
  const [rows] = await Promise.all([
    loadChats(path.join(dataDir, 'agent-session-domain.db')),
    loadRuns(profileDb, history, bots)
  ])
  for (const row of rows) {
    const id = byWorkspace.get(row.workspace)
    if (!id) continue
    const chat = history.chats.get(id) ?? { openSince: null, openChats: 0, lastActivityAt: null, lastOutcome: null }
    const at = Number(row.at) || Number(row.activity)
    if (!Number.isFinite(at) || at > now || at <= 0) continue
    if (row.state === 'open' && now - Math.max(at, Number(row.activity) || 0) < 6 * 3600_000) {
      chat.openChats++
      chat.openSince = Math.min(chat.openSince ?? at, at)
    }
    const latest = Math.min(now, Math.max(at, Number(row.activity) || 0))
    if (!chat.lastActivityAt || latest > chat.lastActivityAt) {
      chat.lastActivityAt = latest
      chat.lastOutcome = row.outcome === 'failure' || row.outcome === 'success' ? row.outcome
        : row.outcome === 'interruption' || row.outcome === 'cancellation' ? 'interrupted' : null
    }
    history.chats.set(id, chat)
  }
  return history
}

export function botSignal(
  history: BotHistory, id: string, paused: boolean, active: boolean, signal?: WorkspaceSignal, now = Date.now(),
  latestStreamAt = 0
): BotSignal {
  const chat = history.chats.get(id)
  const lastSettled = !chat?.openChats && chat?.lastOutcome ? chat.lastActivityAt ?? 0 : 0
  const host = signal && lastSettled > signal.at ? undefined : signal
  // An explicit terminal event can settle before the next journal refresh.
  // A generic "inactive" workspace snapshot must not close an open native chat.
  const newer = host?.event && host.at >= (chat?.lastActivityAt ?? 0)
  const settled = newer && (host?.state === 'done' || host?.state === 'failed')
  if (active && (settled || lastSettled)) active = latestStreamAt > (settled ? host.at : lastSettled)
  const lastActivityAt = newer ? host.at : chat?.lastActivityAt ?? null
  const lastOutcome = settled ? host.outcome ?? null : chat?.lastOutcome ?? null
  const openChats = settled && (chat?.openChats || 0) <= 1 ? 0 : chat?.openChats ?? 0
  const recentFailure = lastOutcome === 'failure' && lastActivityAt !== null && now - lastActivityAt < 86400_000
  const state = paused ? 'paused' : host?.state === 'waiting' ? 'waiting'
    : host?.state === 'working' || active || openChats ? 'running'
    : recentFailure || (host?.state === 'failed' && host.at >= (lastActivityAt ?? 0) && now-host.at < 86400_000) ? 'failed' : 'idle'
  return {
    state, lastActivityAt, lastOutcome, openChats,
    since: state === 'waiting' ? host!.since ?? host!.at : state === 'running'
      ? (openChats ? chat?.openSince : null) ?? (host?.state === 'working' ? host.since ?? host.at : null) : null
  }
}

export function buildTasks(
  bots: BotUsageRow[], history: BotHistory | null, from: number, until: number
): TaskSummary[] {
  const botMap = new Map(bots.map(b => [b.id, b]))
  const tasks = new Map<string, TaskSummary>()
  function ensure(bot: BotUsageRow, id: string, name: string) {
    const key = JSON.stringify([bot.id, id])
    let item = tasks.get(key)
    if (!item) {
      item = {
        id, name, botId: bot.id, botName: bot.name, enabled: null, nextRunAt: null, lastActiveAt: null,
        totalTokens: 0, requests: 0, costUsd: 0, attributed: { scheduled: 0, manual: 0, other: 0 },
        counts: null, recent: []
      }
      tasks.set(key, item)
    }
    return item
  }
  if (history) {
    for (const task of history.tasks.values()) {
      const bot = botMap.get(task.botId)
      if (!bot) continue
      const row = ensure(bot, task.id, task.name)
      row.enabled = task.enabled
      row.nextRunAt = task.nextRunAt
      if (history.available) {
        row.counts = { completed: 0, failed: 0, cancelled: 0, skipped: 0, pending: 0, running: 0, unknown: 0 }
      }
    }
    for (const { taskId, time, state, trigger } of history.runs) {
      if (time < from || time > until) continue
      const task = history.tasks.get(taskId)
      const row = task && tasks.get(JSON.stringify([task.botId, taskId]))
      if (!row?.counts) continue
      row.counts[state]++
      if (row.recent.length < 6) row.recent.push({ time, state, trigger })
    }
  }
  // Old LAN peers may not supply attribution. Never treat arbitrary JSON as
  // a map key on an object, or use a task name to merge different task IDs.
  for (const bot of bots) {
    if (!Array.isArray(bot.automations)) continue
    for (const task of bot.automations) {
      if (!task || typeof task.id !== 'string' || !task.id || typeof task.name !== 'string' ||
          ![task.runs, task.requests, task.totalTokens, task.costUsd].every(v => Number.isFinite(v) && v >= 0)) continue
      const row = ensure(bot, task.id, task.name)
      row.totalTokens += task.totalTokens
      row.costUsd += task.costUsd
      row.requests += task.requests
      row.attributed[normalizeTrigger(task.trigger)] += task.runs
      if (Number.isFinite(task.lastActiveAt) && task.lastActiveAt! > (row.lastActiveAt ?? 0)) row.lastActiveAt = task.lastActiveAt!
    }
  }
  return [...tasks.values()].sort((a, b) => b.totalTokens - a.totalTokens || a.name.localeCompare(b.name))
}
