// Cache numerical weights, never message bodies or tool input/output. The scan is
// grouped inside SQLite so even a very large journal stays under the CLI limit.
import { querySqliteReadonly } from './sqlite-reader'

export interface SessionContentStats {
  sessionId: string
  toolBytes: number
  reasoningBytes: number
  llmBytes: number
  userBytes: number
  systemBytes: number
  toolCalls: number
  tools: Array<{ name: string; calls: number; bytes: number }>
}

type Entry = { version: string; turns: number; stats: SessionContentStats }
type Weight = {
  sid: string
  tool: string | null
  turns: number
  tool_bytes: number
  llm_bytes: number
  reasoning_bytes: number
  user_bytes: number
  sys_bytes: number
  tool_calls: number
}

async function readBatch(db: string, ids: string[], versions: Map<string,string>): Promise<Map<string,Entry>> {
  // JSON stored as a hex literal is safe for both SQLite adapters, even if
  // an imported session ID includes quotes or SQL syntax. Keep argv bounded.
  const hex = Buffer.from(JSON.stringify(ids)).toString('hex')
  const rows = await querySqliteReadonly<Weight>(db, `
    WITH sizes AS (
      SELECT session_id sid, kind,
             CASE WHEN kind='tool-call' THEN coalesce(json_extract(payload_json,'$.body.name'),'tool') END tool,
             CASE WHEN kind='message' THEN json_extract(payload_json,'$.body.role') END role,
             CASE WHEN kind='tool-call' THEN
                 coalesce(length(json_extract(payload_json,'$.body.input')),0)
               + coalesce(length(json_extract(payload_json,'$.body.output')),0)
               WHEN kind='message' THEN coalesce(length(json_extract(payload_json,'$.body.blocks')),0)
               WHEN kind='turn' THEN 0 ELSE length(payload_json) END bytes,
             CASE WHEN kind='message' AND json_extract(payload_json,'$.body.role')='system'
                  THEN length(payload_json) ELSE 0 END system_bytes
      FROM journal_items
      WHERE session_id IN (SELECT value FROM json_each(CAST(X'${hex}' AS TEXT)))
        AND kind IN ('message','turn','tool-call','diff','agent-start','bot-item-note')
        AND json_valid(payload_json)
      LIMIT -1
    )
    SELECT sid, tool, sum(kind='turn') turns,
           sum(CASE WHEN kind IN ('tool-call','diff') THEN bytes ELSE 0 END) tool_bytes,
           sum(CASE WHEN role='assistant' THEN bytes ELSE 0 END) llm_bytes,
           sum(CASE WHEN role='reasoning' THEN bytes ELSE 0 END) reasoning_bytes,
           sum(CASE WHEN role='user' THEN bytes ELSE 0 END) user_bytes,
           sum(CASE WHEN kind IN ('agent-start','bot-item-note') THEN bytes ELSE system_bytes END) sys_bytes,
           sum(kind='tool-call') tool_calls
    FROM sizes GROUP BY sid,tool`)
  const result = new Map<string,Entry>()
  for (const r of rows) {
    const entry = result.get(r.sid) ?? {
      version:versions.get(r.sid) ?? '', turns:0,
      stats:{sessionId:r.sid,toolBytes:0,llmBytes:0,reasoningBytes:0,userBytes:0,systemBytes:0,toolCalls:0,tools:[]}
    } as Entry
    const s = entry.stats
    entry.turns += r.turns
    s.toolBytes += r.tool_bytes
    s.llmBytes += r.llm_bytes
    s.reasoningBytes += r.reasoning_bytes
    s.userBytes += r.user_bytes
    s.systemBytes += r.sys_bytes
    s.toolCalls += r.tool_calls
    if (r.tool !== null) {
      s.tools.push({name:String(r.tool || 'tool').trim() || 'tool',calls:r.tool_calls,bytes:Math.max(1,r.tool_bytes)})
    }
    result.set(r.sid,entry)
  }
  return result
}

export class JournalContent {
  private entries = new Map<string,Entry>()

  async read(db: string, ids: Set<string>, refresh = false) {
    const contentStats = new Map<string,SessionContentStats>()
    const estOutPerTurnBySession = new Map<string,number>()
    const keys = await querySqliteReadonly<{session_id:string; epoch:string; last_sequence:number; last_activity_at:number}>(
      db, 'SELECT session_id,epoch,last_sequence,last_activity_at FROM journal_chat_state')
    const versions = new Map(keys.map(r=>[r.session_id,JSON.stringify([r.epoch,r.last_sequence,r.last_activity_at])]))
    const next = new Map<string,Entry>()
    const needed: string[] = []
    for (const id of ids) {
      const cached = this.entries.get(id)
      if (!refresh && cached?.version && cached.version === versions.get(id)) next.set(id,cached)
      else needed.push(id)
    }
    // Do not tie up the worker's event loop with a synchronous whole-database
    // aggregate. A small batch yields between queries for live panels and RPCs.
    for (let i=0; i<needed.length; i+=48) {
      for (const [id,entry] of await readBatch(db,needed.slice(i,i+48),versions)) next.set(id,entry)
      if (i+48 < needed.length) await new Promise(resolve=>setTimeout(resolve,0))
    }
    this.entries = next
    for (const [id,{stats:s, turns}] of next) {
      const output = s.llmBytes + s.reasoningBytes
      if (output + s.toolBytes + s.userBytes + s.systemBytes > 0) contentStats.set(id,s)
      // Approximate block array overhead and mixed CJK/code/English chars per token.
      estOutPerTurnBySession.set(id,Math.round(output * 0.85 / 3.5 / Math.max(1,turns)))
    }
    return {contentStats,estOutPerTurnBySession}
  }
}
