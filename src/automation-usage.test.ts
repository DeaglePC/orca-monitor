import { panelRequest } from './panel-test-client'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { journalColumns, readJournalTurns, type JournalTurnCache } from './automation-usage'
import { MachineCollector } from './machine-collector'
import { OrcaCliRunner } from './orca-paths'
import { TokenCollector } from './token-collector'
import * as workerModule from './worker'

interface FixtureDb {
  exec(sql: string): void
  prepare(sql: string): { run(...params: unknown[]): void }
  close(): void
}

const noon = new Date(2026, 11, 2, 12).getTime()
const now = noon + 60_000
const today = '2026-12-02'

// Independent profile, journal and provider files. Never open the host's databases.
async function fixture(check: (db: FixtureDb, dir: string, collector: TokenCollector) => Promise<void>) {
  const sqlite = 'node:' + 'sqlite'
  const { DatabaseSync } = await import(sqlite) as { DatabaseSync: new (file: string) => FixtureDb }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pulse-automation-'))
  try {
    const profile = path.join(dir, 'profiles', 'local-default')
    await fs.mkdir(profile, { recursive: true })
    const registry = new DatabaseSync(path.join(profile, 'profile-state.db'))
    try {
      registry.exec('CREATE TABLE profile_state_documents (domain TEXT, payload TEXT)')
      registry.prepare('INSERT INTO profile_state_documents VALUES (?, ?)').run('bots', JSON.stringify([
        { id: 'bot-1', name: 'Reporter', folder: 'reporter', folderWorkspaceId: 'ws' }
      ]))
    } finally {
      registry.close()
    }
    const db = new DatabaseSync(path.join(dir, 'agent-session-domain.db'))
    try {
      db.exec(`
        CREATE TABLE agent_session_records (session_id TEXT PRIMARY KEY, record_json TEXT);
        CREATE TABLE journal_items (session_id TEXT, epoch INTEGER, item_id TEXT, kind TEXT,
          provider_turn_id TEXT, payload_json TEXT, PRIMARY KEY (session_id, epoch, item_id));
      `)
      const insert = db.prepare('INSERT INTO agent_session_records VALUES (?, ?)')
      for (const provider of ['antigravity', 'claude', 'codex']) {
        insert.run(provider, JSON.stringify({
          provider, location: { workspaceId: 'folder:ws' },
          providerHandleChain: [{ handle: { threadId: 'provider-thread' } }]
        }))
      }
      await check(db, dir, new TokenCollector({ homeDir: dir, orcaDataDir: dir }))
    } finally {
      db.close()
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

function task(runId: string, trigger = 'scheduled', name = 'Briefing', id = 'task-1') {
  return { runId, trigger, automation: { id, name, bot: { botId: 'bot-1' }, prompt: 'PRIVATE_PROMPT' } }
}

function turn(db: FixtureDb, index: number, tokens: number, automationRun?: ReturnType<typeof task>,
  session = 'antigravity', timestamp = noon + index) {
  const insert = db.prepare('INSERT INTO journal_items VALUES (?, ?, ?, ?, ?, ?)')
  const userItemId = 'user-' + index
  insert.run(session, 1, userItemId, 'message', null, JSON.stringify({
    body: { role: 'user', blocks: ['PRIVATE_MESSAGE'], automationRun }
  }))
  insert.run(session, 1, 'turn-' + index, 'turn', 'provider-turn-' + index, JSON.stringify({
    body: {
      userItemId, completedAt: timestamp,
      contextUsage: { used: { kind: 'estimate', model: 'gpt-5', usage: { inputTokens: tokens - 1, outputTokens: 1 } } }
    }
  }))
}

test('a reused chat separates scheduled, manually triggered and ordinary usage per day and provider', () =>
  fixture(async (db, dir, collector) => {
    turn(db, 1, 70, task('PRIVATE_RUN_1', 'scheduled', 'Old name'))
    turn(db, 2, 30, task('PRIVATE_RUN_1'))
    turn(db, 3, 50, task('PRIVATE_RUN_2'))
    turn(db, 4, 21, task('PRIVATE_RUN_3', 'manual'))
    turn(db, 5, 18, task('PRIVATE_RUN_4', 'scheduled', 'Briefing', 'task-2'))
    turn(db, 6, 11)
    // An unrelated epoch or session can reuse the user item ID.
    db.prepare('INSERT INTO journal_items VALUES (?, ?, ?, ?, ?, ?)').run(
      'antigravity', 0, 'user-6', 'message', null, JSON.stringify({ body: { automationRun: task('wrong') } })
    )
    turn(db, 6, 8, task('PRIVATE_RUN_5', 'unknown'), 'claude')
    turn(db, 7, 220, task('previous-day'), 'antigravity', noon - 86400000)
    const turns = await readJournalTurns(path.join(dir, 'agent-session-domain.db'))
    assert.equal(turns.length, 8)
    assert.ok(!JSON.stringify(turns).includes('PRIVATE_PROMPT'))
    await collector.refreshAll(true)
    const day = collector.buildUsageView('all', 'antigravity', today, now)
    assert.equal(day.summary.totalTokens, 420)
    assert.equal(day.focusSummary?.totalTokens, 200)
    assert.equal(day.bots[0].totalTokens, 200)
    assert.equal(day.sessions.length, 1)
    assert.equal(day.sessions[0].totalTokens, 200)
    const tasks = day.bots[0].automations!
    assert.deepEqual(day.sessions[0].automations, tasks)
    assert.deepEqual(tasks.map(({ id, name, trigger, runs, requests, totalTokens }) =>
      [id, name, trigger, runs, requests, totalTokens]), [
      ['task-1', 'Briefing', 'scheduled', 2, 3, 150],
      ['task-1', 'Briefing', 'manual', 1, 1, 21],
      ['task-2', 'Briefing', 'scheduled', 1, 1, 18]
    ])
    const taskCost = tasks.reduce((sum, t) => sum + t.costUsd, 0)
    assert.ok(taskCost > 0 && taskCost < day.bots[0].costUsd)
    assert.ok(!JSON.stringify(day).includes('PRIVATE_'))
    const other = collector.buildUsageView('today', 'claude', today, now)
    assert.equal(other.sessions[0].automations?.[0].trigger, 'other')
    assert.equal(other.bots[0].automations?.[0].totalTokens, 8)
    assert.equal(collector.buildUsageView('all', 'all', '2026-12-01', now).bots[0].automations?.[0].totalTokens, 220)
  }))

test('Codex attribution requires both thread and turn, counts JSONL deltas once and drops stale labels on refresh', () =>
  fixture(async (db, dir, collector) => {
    turn(db, 1, 999, task('PRIVATE_RUN_1'), 'codex')
    const root = path.join(dir, '.codex', 'sessions')
    await fs.mkdir(root, { recursive: true })
    for (const id of ['provider-thread', 'other-thread']) {
      const marker = (type: string) => ({ type: 'event_msg', payload: { type, turn_id: 'provider-turn-1' } })
      const usage = (n: number) => ({
        type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: n } } }
      })
      const records = [
        { type: 'session_meta', payload: { id, cwd: path.join(dir, '.orca', 'bots', 'reporter') } },
        marker('task_started'), usage(30), usage(30),
        { type: 'turn_context', payload: { turn_id: 'provider-turn-1' } }, usage(50),
        marker('task_complete'), usage(65), marker('task_started'), marker('turn_aborted'), usage(75),
        { type: 'turn_context', payload: { turn_id: 'different-turn' } }, usage(100)
      ]
      await fs.writeFile(path.join(root, id + '.jsonl'), records.map((record, i) =>
        JSON.stringify({ timestamp: new Date(noon + i).toISOString(), ...record })).join('\n'))
    }
    await collector.refreshAll(true)
    const snapshot = () => collector.buildUsageView('today', 'codex', today, now)
    const view = snapshot()
    assert.equal(view.summary.totalTokens, 200)
    assert.equal(view.bots[0].totalTokens, 200)
    assert.equal(view.sessions.length, 2)
    assert.equal(view.bots[0].automations?.length, 1)
    const [run] = view.bots[0].automations!
    assert.deepEqual([run.totalTokens, run.requests, run.runs], [50, 2, 1])
    assert.deepEqual(view.sessions.find(s => s.sessionId === 'provider-thread')?.automations, [run])
    assert.equal(view.sessions.find(s => s.sessionId === 'other-thread')?.automations, undefined)
    db.exec("DELETE FROM journal_items WHERE kind = 'message'")
    await collector.refreshAll(true)
    assert.equal(snapshot().bots[0].automations, undefined)
    assert.equal(snapshot().summary.totalTokens, 200)
  }))

async function codexLog(dir: string, session: string, n: number, tokens: number, end?: string) {
  const root = path.join(dir, '.codex', 'sessions')
  await fs.mkdir(root, { recursive: true })
  const records: object[] = [
    { type:'session_meta', payload:{ id:session, cwd:path.join(dir,'.orca','bots','reporter') } },
    { type:'turn_context', payload:{ turn_id:'provider-turn-'+n, model:'gpt-5' } },
    { type:'event_msg', payload:{ type:'token_count', info:{ total_token_usage:{
      input_tokens:tokens-1, output_tokens:1, total_tokens:tokens
    } } } }
  ]
  if (end) records.push({ type:'event_msg', payload:{type:end, turn_id:'provider-turn-'+n} })
  const file = path.join(root,session+'.jsonl')
  await fs.writeFile(file, records.map(r => JSON.stringify({ timestamp:new Date(noon+n).toISOString(), ...r })).join('\n')+'\n')
  return file
}

test('Claude shares an exact response with Orca once and keeps the task, even when the log lives outside the Bot folder', () =>
  fixture(async (db,dir,collector) => {
    turn(db,1,100,task('r1'),'claude')
    turn(db,2,50,task('r2'),'claude')
    const root = path.join(dir,'.claude','projects','sample')
    await fs.mkdir(root,{recursive:true})
    const log = (sessionId:string) => JSON.stringify({ timestamp:new Date(noon+1).toISOString(), type:'assistant', cwd:dir,
      sessionId, message:{ id:'provider-turn-1', model:'claude-sonnet-4-6', usage:{input_tokens:99,output_tokens:1} } })+'\n'
    await fs.writeFile(path.join(root,'claude.jsonl'),log('claude'))
    await fs.writeFile(path.join(root,'other.jsonl'),log('other'))
    await collector.refreshAll(true)
    const view = collector.buildUsageView('all','claude',today,now)
    assert.equal(view.summary.totalTokens,250)
    assert.equal(view.summary.requests,3)
    assert.equal(view.bots[0].automations?.[0].totalTokens,150)
    assert.equal(view.sessions.find(s=>s.sessionId==='other')?.automations,undefined)
    assert.equal(view.sessions.find(s=>s.sessionId==='claude')?.automations?.[0].runs,2)
  }))

test('a Codex log only supersedes its own turn in a native chat spanning multiple threads', () =>
  fixture(async (db,dir,collector) => {
    db.prepare('UPDATE agent_session_records SET record_json=? WHERE session_id=?').run(JSON.stringify({
      provider:'codex', location:{workspaceId:'folder:ws'},
      providerHandleChain:['provider-thread','another-thread'].map(threadId=>({handle:{threadId}}))
    }),'codex')
    turn(db,2,999,task('r2'),'codex')
    turn(db,3,300,task('r3','manual'),'codex')
    await codexLog(dir,'provider-thread',2,200)
    await collector.refreshAll(true)
    const view = collector.buildUsageView('all','codex',today,now)
    assert.equal(view.summary.totalTokens,500)
    assert.deepEqual(view.bots[0].automations?.map(a=>[a.trigger,a.totalTokens]),[['manual',300],['scheduled',200]])
  }))

test('a Codex session without a handle chain still attributes exactly matched turns', () =>
  fixture(async (db,dir,collector) => {
    db.prepare('UPDATE agent_session_records SET record_json=? WHERE session_id=?').run(JSON.stringify({provider:'codex'}),'codex')
    turn(db,4,999,task('r4'),'codex')
    await codexLog(dir,'codex',4,400)
    await collector.refreshAll(true)
    const view = collector.buildUsageView('all','codex',today,now)
    assert.equal(view.summary.totalTokens,400)
    assert.equal(view.bots[0].automations?.[0].totalTokens,400)
  }))

test('the modern journal refreshes only changed revisions, handles orphan turns and drops deleted sessions', () =>
  fixture(async (db,dir) => {
    db.exec(`ALTER TABLE journal_items ADD COLUMN turn_marker INTEGER DEFAULT 0;
      CREATE TABLE journal_chat_state(session_id TEXT,epoch TEXT,last_sequence INTEGER,last_activity_at REAL);
      INSERT INTO journal_chat_state VALUES ('codex','v1',1,10),('claude','v2',1,10)`)
    // Existing fixture writers target the original six-column format.
    const add = (id:string, index:number) => db.prepare(
      'INSERT INTO journal_items VALUES (?,1,?,?,NULL,?,1)').run(id,'t'+index,'turn',JSON.stringify({body:{turnId:'t'+index}}))
    add('codex',1)
    add('claude',2)
    add('orphan',3)
    const dbPath = path.join(dir,'agent-session-domain.db')
    const cache: JournalTurnCache = new Map()
    const options = {cache,columns:await journalColumns(dbPath),refresh:false}
    const read = () => readJournalTurns(dbPath,options)
    const first = await read()
    assert.equal(first.length,3)
    const prior = cache.get('codex')
    const orphan = cache.get('orphan')
    add('claude',4)
    db.exec("UPDATE journal_chat_state SET last_sequence=2 WHERE session_id='claude'")
    assert.equal((await read()).length,4)
    assert.equal(cache.get('codex'),prior)
    assert.ok(cache.get('orphan') !== orphan)
    assert.equal(cache.get('claude')?.rows.length,2)
    db.exec("DELETE FROM journal_items WHERE session_id='claude'")
    assert.equal((await read()).length,2)
    assert.equal(cache.has('claude'),false)
    db.exec("UPDATE agent_session_records SET record_json=json_set(record_json,'$.updatedAt',77) WHERE session_id='codex'")
    await read()
    assert.ok(cache.get('codex') !== prior)
    const normalized = (rows:object[]) => rows.map(r=>JSON.stringify(r)).sort()
    assert.deepEqual(normalized(await read()),normalized(await readJournalTurns(dbPath)))
    assert.ok(!JSON.stringify(await read()).includes('PRIVATE_'))
  }))

test('explicit Codex thread and turn fields beat a shared chain when two threads reuse the same turn ID', () =>
  fixture(async (db,dir,collector) => {
    turn(db,5,888,task('r5'),'codex')
    db.exec(`ALTER TABLE journal_items ADD COLUMN codex_thread_id TEXT;
      ALTER TABLE journal_items ADD COLUMN codex_turn_id TEXT;
      UPDATE journal_items SET codex_thread_id='other',codex_turn_id='provider-turn-1' WHERE kind='turn'`)
    await codexLog(dir,'provider-thread',1,110)
    await codexLog(dir,'other',1,80)
    await collector.refreshAll(true)
    const day = collector.buildUsageView('all','codex',today,now)
    assert.equal(day.summary.totalTokens,190)
    assert.equal(day.bots[0].automations?.[0].totalTokens,80)
    assert.equal(day.sessions.find(s=>s.sessionId==='provider-thread')?.automations,undefined)
  }))

test('completed and aborted Codex turns stop immediately, including terminal markers appended after a live sample', () =>
  fixture(async (_db,dir,collector) => {
    const file = await codexLog(dir,'done',1,100,'task_complete')
    await codexLog(dir,'cancelled',2,50,'turn_aborted')
    await collector.refreshAll(true)
    await collector.sampleLiveSpeed()
    collector.notifyAgentStatus('folder:ws','done',Date.now()-500,'failure')
    const bot = collector.buildUsageView('all').bots[0]
    assert.equal(collector.getBotSignal(bot.id,bot.active).state,'failed')
    assert.equal(collector.getBotPulse().running,0)
    const prior = await fs.readFile(file,'utf8')
    const start = prior+JSON.stringify({type:'event_msg',payload:{type:'task_started',turn_id:'next'}})+'\n'
    await fs.writeFile(file,start)
    await collector.sampleLiveSpeed()
    assert.equal(collector.getBotPulse().running,1)
    await fs.writeFile(file,start+JSON.stringify({type:'event_msg',payload:{type:'turn_aborted',turn_id:'next'}})+'\n')
    await collector.sampleLiveSpeed()
    assert.equal(collector.getBotPulse().running,0)
    assert.equal(collector.buildUsageView('all').summary.totalTokens,150)
  }))

test('a refreshed registry renames a cached log without requiring a worker restart', () =>
  fixture(async (_db,dir,collector) => {
    await codexLog(dir,'example',1,150)
    await collector.refreshAll(true)
    const name = () => collector.buildUsageView('all','all',today,now).sessions[0].entityName
    assert.equal(name(),'Reporter')
    const mod = 'node:'+'sqlite'
    const { DatabaseSync } = await import(mod)
    const profile = new DatabaseSync(path.join(dir,'profiles','local-default','profile-state.db'))
    try {
      profile.exec("UPDATE profile_state_documents SET payload=json_set(payload,'$[0].name','Renamed') WHERE domain='bots'")
    } finally { profile.close() }
    await collector.refreshAll(true)
    assert.equal(name(),'Renamed')
  }))

test('an exclusive lock preserves the last good totals and the next ordinary refresh recovers immediately', () =>
  fixture(async (db,_dir,collector) => {
    turn(db,1,100,task('r1'))
    const total = () => collector.buildUsageView('all').summary.totalTokens
    await collector.refreshAll(true)
    assert.equal(total(),100)
    db.exec('BEGIN EXCLUSIVE')
    try {
      await collector.refreshAll(true)
      assert.equal(collector.historyUnavailable,true)
      assert.equal(total(),100)
    } finally { db.exec('ROLLBACK') }
    turn(db,2,20)
    await collector.refreshAll()
    assert.equal(collector.historyUnavailable,false)
    assert.equal(total(),120)
    db.exec('DELETE FROM journal_items')
    await collector.refreshAll(true)
    assert.equal(total(),0)
  }))

test('a mixed project and Bot session stays a single session but drill-down CSV uses only the selected Bot', () =>
  fixture(async (db,dir,tokenCollector) => {
    turn(db,2,200,task('r2'),'codex')
    const log = await codexLog(dir,'provider-thread',1,100)
    const first = (await fs.readFile(log,'utf8')).replace(path.join(dir,'.orca','bots','reporter'),dir)
    const second = [
      {type:'turn_context',payload:{turn_id:'provider-turn-2',model:'gpt-5'}},
      {type:'event_msg',payload:{type:'token_count',info:{total_token_usage:{input_tokens:298,output_tokens:2,total_tokens:300}}}}
    ]
    await fs.writeFile(log,first+second.map(r=>JSON.stringify({timestamp:new Date(noon+2).toISOString(),...r})).join('\n'))
    await tokenCollector.refreshAll(true)
    const view = tokenCollector.buildUsageView('all','codex',today,now)
    assert.equal(view.sessions.length,1)
    assert.equal(view.sessions[0].totalTokens,300)
    const share = view.sessions[0].botShares![0]
    assert.deepEqual([share.entityId,share.totalTokens,share.automations?.[0].id],['bot-1',200,'task-1'])
    class OfflineCli extends OrcaCliRunner {
      override async runJson<T>(): Promise<T | null> { return null }
    }
    const machineCollector = new MachineCollector({cliRunner:new OfflineCli(),orcaDataDir:dir,isRemoteProbeEnabled:()=>false})
    workerModule.setWorkerDepsForTest({tokenCollector,machineCollector,disablePolling:true})
    try {
      const worker = await mountWorker(workerModule,{host:mockHost({})})
      try {
        const query = {kind:'sessions' as const,range:'all' as const,focusDate:today}
        const csv = (await panelRequest(worker, 'monitor.exportCsv',{...query,botId:'bot-1',taskId:'task-1'})).csv
        assert.equal(csv.split('\n').length,2)
        assert.ok(csv.includes('Reporter,codex,gpt-5,provider-thread,,200,1,'))
        assert.ok((await panelRequest(worker, 'monitor.exportCsv',query)).csv.includes(',,300,2,'))
      } finally { await worker.deactivate() }
    } finally { workerModule.setWorkerDepsForTest(null) }
  }))

test('legacy journals without turn links preserve usage without guessing the task', () =>
  fixture(async (db, _dir, collector) => {
    turn(db, 1, 70, task('legacy'))
    db.exec(`
      ALTER TABLE journal_items RENAME TO original;
      CREATE TABLE journal_items AS SELECT session_id, kind, payload_json FROM original;
    `)
    await collector.refreshAll(true)
    const view = collector.buildUsageView('all', 'all', today, now)
    assert.equal(view.bots[0].totalTokens, 70)
    assert.equal(view.bots[0].automations, undefined)
    assert.equal(view.sessions[0].automations, undefined)
  }))

test('Bot and session CSVs match task names and preserve a single row per entity', () =>
  fixture(async (db, dir, tokenCollector) => {
    turn(db, 1, 50, task('PRIVATE_RUN_1', 'scheduled', 'Morning, digest'))
    turn(db, 2, 20, task('PRIVATE_RUN_2', 'manual', 'Morning, digest'))
    turn(db, 3, 30)
    class OfflineCli extends OrcaCliRunner {
      override async runJson<T>(): Promise<T | null> { return null }
    }
    const machineCollector = new MachineCollector({
      cliRunner: new OfflineCli(), orcaDataDir: dir, isRemoteProbeEnabled: () => false
    })
    workerModule.setWorkerDepsForTest({ tokenCollector, machineCollector, disablePolling: true })
    try {
      const worker = await mountWorker(workerModule, { host: mockHost({}) })
      try {
        for (const kind of ['bots', 'sessions'] as const) {
          const query = { kind, range: 'all' as const, focusDate: today }
          const { csv } = await panelRequest(worker, 'monitor.exportCsv', { ...query, search: 'DIGEST' })
          const lines = csv.split('\n')
          assert.equal(lines.length, 2)
          assert.ok(lines[0].endsWith('ScheduledTokens,AutomationTokens,AutomationBreakdownJSON'))
          assert.ok(lines[1].includes(',100,'))
          assert.ok(lines[1].includes(',50,70,"[{""id"":""task-1"",""name"":""Morning, digest""'))
          assert.ok(!csv.includes('PRIVATE_'))
          const empty = await panelRequest(worker, 'monitor.exportCsv', { ...query, search: 'unmatched' })
          assert.equal(empty.csv, lines[0])
          if (kind === 'sessions') {
            const exact = { ...query, botId:'bot-1', taskId:'task-1' }
            assert.equal((await panelRequest(worker, 'monitor.exportCsv', exact)).csv, csv)
            assert.equal((await panelRequest(worker, 'monitor.exportCsv', {...exact,botId:'other'})).csv, lines[0])
            assert.equal((await panelRequest(worker, 'monitor.exportCsv', {...exact,taskId:'other'})).csv, lines[0])
          }
        }
      } finally {
        await worker.deactivate()
      }
    } finally {
      workerModule.setWorkerDepsForTest(null)
    }
  }))

test('an unrelated local Codex file cannot erase another workspace’s usage and context size cannot be billed as new tokens', () =>
  fixture(async (db,dir,collector) => {
    turn(db,1,87,task('run-1'),'codex')
    db.prepare('INSERT INTO journal_items VALUES (?,?,?,?,?,?)').run('codex',1,'report','turn',null,
      JSON.stringify({body:{completedAt:noon+2,contextUsage:{used:{kind:'report',usedTokens:12345}}}}))
    const root = path.join(dir,'.codex','sessions')
    await fs.mkdir(root,{recursive:true})
    const stamp = new Date(noon).toISOString()
    await fs.writeFile(path.join(root,'other.jsonl'),[
      {timestamp:stamp,type:'session_meta',payload:{id:'separate-thread',cwd:dir}},
      {timestamp:stamp,type:'event_msg',payload:{type:'token_count',info:{total_token_usage:{input_tokens:30}}}}
    ].map(row=>JSON.stringify(row)).join('\n'))
    await collector.refreshAll(true)
    const data=collector.buildUsageView('all','codex',today,now)
    assert.equal(data.summary.totalTokens,117)
    assert.equal(data.bots[0].automations?.[0].totalTokens,87)
  }))

test('modern indexed journal only projects turn accounting and lookup IDs, even with invalid neighboring records', () =>
  fixture(async (db,dir) => {
    turn(db,1,73,task('run-1'),'codex')
    db.exec(`ALTER TABLE journal_items ADD COLUMN turn_marker INTEGER DEFAULT 1;
      UPDATE agent_session_records SET record_json=json_set(record_json,'$.lastTurn.prompt','PRIVATE_PROFILE_DETAIL');
      UPDATE journal_items SET payload_json=json_set(payload_json,'$.body.result','PRIVATE_TURN') WHERE kind='turn';
      INSERT INTO journal_items VALUES ('a',1,'broken','turn',NULL,'bad JSON',1);`)
    const rows = await readJournalTurns(path.join(dir,'agent-session-domain.db'))
    assert.equal(rows.length,1)
    assert.equal(rows[0].provider,'codex')
    assert.equal(rows[0].workspace_id,'folder:ws')
    assert.ok(!JSON.stringify(rows).includes('PRIVATE_'))
    assert.ok(rows[0].thread_ids?.includes('provider-thread'))
    assert.equal(JSON.parse(rows[0].payload_json).body.contextUsage.used.usage.inputTokens,72)
  }))

test('live samples project usage only, tolerate corrupt items and stop on an explicitly completed turn', () =>
  fixture(async (db, _dir, collector) => {
    turn(db,1,91,task('PRIVATE_RUN'))
    db.exec(`CREATE TABLE journal_chat_state(session_id TEXT,workspace_id TEXT,last_activity_at REAL);
      UPDATE agent_session_records SET record_json=json_set(record_json,'$.lastTurn.prompt','PRIVATE_PROMPT');
      UPDATE journal_items SET payload_json=json_set(payload_json,'$.body.state','running','$.body.result','PRIVATE_TURN') WHERE kind='turn';
      INSERT INTO journal_items VALUES ('antigravity',1,'malformed','message',NULL,'{');
      INSERT INTO journal_items VALUES ('antigravity',1,'partial','turn',NULL,'{');`)
    db.prepare('INSERT INTO journal_chat_state VALUES (?,?,?)').run('antigravity','folder:ws',Date.now())
    await collector.sampleLiveSpeed()
    const [stream] = collector.getActiveStreams()
    assert.equal(stream.entityId,'bot-1')
    assert.equal(stream.state,'running')
    assert.equal(stream.model,'gpt-5')
    assert.equal(stream.turnTokens,91)
    assert.ok(!JSON.stringify(stream).includes('PRIVATE_'))
    db.exec(`UPDATE journal_items SET payload_json=json_set(payload_json,'$.body.state','completed') WHERE item_id='turn-1'`)
    await collector.sampleLiveSpeed()
    assert.equal(collector.getActiveStreams()[0].state,'recent')
  }))
