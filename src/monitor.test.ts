import { panelRequest } from './panel-test-client'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { AlertMonitor } from './alerts'
import { avatarPage } from './avatar-loader'
import { botSignal, buildTasks, emptyBotHistory, readBotHistory } from './bot-monitor'
import { MachineCollector } from './machine-collector'
import { OrcaCliRunner } from './orca-paths'
import { PAGE_ID, SIDEBAR_ID, PageNavigation, pagePluginKey } from './page-navigation'
import { TokenCollector } from './token-collector'
import type { BotUsageRow, TaskSummary } from './types'
import * as workerModule from './worker'

const now = new Date(2026, 11, 14, 12).getTime()
const hour = 3600_000
const bots = [
  { id:'blue', name:'Blue', folderWorkspaceId:'w1', agent:'codex' },
  { id:'red', name:'Red', folderWorkspaceId:'w2', agent:'claude', paused:true }
]
const tasks = [
  { id:'poll', name:'=Check', bot:{ botId:'blue' }, enabled:true, nextRunAt:now+hour, prompt:'PRIVATE_PROMPT' },
  { id:'quiet', name:'No records', bot:{ botId:'blue' }, enabled:false, nextRunAt:now+hour },
  { id:'other', name:'=Check', bot:{ botId:'red' }, enabled:true },
  { id:'unowned', name:'Unrelated', enabled:true }
]
const fixtureRuns = ['completed','dispatch_failed','dispatch_failed','skipped_overlap','pending','running','replaced',
  'dispatch_failed','dispatch_failed','completed'].map((status,i) => ({
  id:'PRIVATE_ID_'+i, automationId:'poll', startedAt:now-i*hour, status, trigger:i ? 'scheduled':'manual',
  error:i===2 ? 'Cancelled before Orca saw it finish.' : 'PRIVATE_ERROR',
  errorCode:i===7 ? 'runCancelled':undefined, result:'PRIVATE_RESULT'
}))
const meta = new Map(bots.map(b=>[b.id,b]))

test('large image sets page below the panel response limit without repeating or skipping Bots', () => {
  const uri = 'data:image/png;base64,'+'A'.repeat(48*1024)
  const avatars = Object.fromEntries(Array.from({length:48}, (_,i) => ['测试Bot-'+i,uri]))
  let cursor = ''
  let pages = 0
  const received: string[] = []
  for (;;) {
    const reply = avatarPage(avatars,cursor)
    pages++
    assert.ok(Buffer.from(JSON.stringify(reply)).length < 1024*1024)
    received.push(...Object.keys(reply.avatars))
    if (!reply.nextAfter) break
    assert.ok(reply.nextAfter > cursor)
    cursor = reply.nextAfter
    delete avatars[cursor]
  }
  assert.ok(pages > 1)
  assert.deepEqual(received,Array.from({length:48},(_,i)=>'测试Bot-'+i).sort())
})

interface Database {
  exec(sql: string): void
  prepare(sql: string): { run(...values: unknown[]): unknown }
  close(): void
}
async function fixture(check: (dir:string, profile:string) => Promise<void>, legacy=false) {
  const moduleName = 'node:'+'sqlite'
  const { DatabaseSync } = await import(moduleName) as { DatabaseSync:new (file:string) => Database }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'pulse-health-'))
  try {
    const profileDir = path.join(dir,'profiles','local-default')
    await fs.mkdir(profileDir,{recursive:true})
    const profile = path.join(profileDir,'profile-state.db')
    const db = new DatabaseSync(profile)
    try {
      db.exec('CREATE TABLE profile_state_documents(domain TEXT, payload TEXT)')
      const doc = db.prepare('INSERT INTO profile_state_documents VALUES (?, ?)')
      doc.run('bots',JSON.stringify(bots))
      doc.run('automations',JSON.stringify(tasks))
      const runs = [...fixtureRuns, fixtureRuns[0], {...fixtureRuns[0],id:'orphan',automationId:'gone'},
        {...fixtureRuns[0], id:2}]
      if (legacy) doc.run('automationRuns',JSON.stringify(runs))
      else {
        db.exec('CREATE TABLE profile_state_automation_runs(payload TEXT)')
        const insert = db.prepare('INSERT INTO profile_state_automation_runs VALUES (?)')
        for (const r of runs) insert.run(JSON.stringify(r))
        insert.run('{corrupt')
      }
    } finally { db.close() }
    const journal = new DatabaseSync(path.join(dir,'agent-session-domain.db'))
    try {
      journal.exec(`CREATE TABLE agent_session_records(session_id TEXT PRIMARY KEY, record_json TEXT);
        CREATE TABLE journal_chat_state(session_id TEXT, workspace_id TEXT, last_activity_at REAL)`)
      const record = journal.prepare('INSERT INTO agent_session_records VALUES (?,?)')
      const chat = journal.prepare('INSERT INTO journal_chat_state VALUES (?,?,?)')
      for (const [id,workspace,state,at] of [['s','folder:w1','settled',now-1000],['old','folder:w1','open',now-9*hour],
        ['other','folder:w2','open',now-1000],['unbound','folder:w3','open',now]]) {
        chat.run(id,workspace,at)
        record.run(id,JSON.stringify({lastTurn:{state,at,outcome:state==='settled'?'failure':undefined,prompt:'PRIVATE_CHAT'}}))
      }
    } finally { journal.close() }
    await check(dir,profile)
  } finally { await fs.rm(dir,{recursive:true,force:true}) }
}

function row(id:string, name:string): BotUsageRow {
  return { id,name,automations:[
    {id:'poll',name:'Old name',trigger:'manual',runs:2,totalTokens:40,requests:5,costUsd:.07,lastActiveAt:now-hour},
    {id:'poll',name:'Old name',trigger:'scheduled',runs:3,totalTokens:50,requests:6,costUsd:.08,lastActiveAt:now}
  ] } as BotUsageRow
}

for (const legacy of [false,true]) {
  test(`bot history (${legacy?'document':'run table'}) keeps outcomes, distinct runs and billed requests separate`, () =>
    fixture(async(dir,profile) => {
      const h = await readBotHistory(profile,dir,meta,now)
      assert.equal(h.available,true)
      assert.equal(h.tasks.size,3)
      assert.equal(h.runs.length,fixtureRuns.length)
      assert.equal(h.chats.size,2)
      const data = buildTasks([row('blue','Blue'),row('red','Red')],h,now-7*hour,now)
      assert.equal(data.length,4)
      const poll = data.find(t=>t.botId==='blue' && t.id==='poll')!
      assert.equal(poll.name,'=Check')
      assert.equal(poll.nextRunAt,now+hour)
      assert.equal(poll.totalTokens,90)
      assert.equal(poll.requests,11)
      assert.equal(poll.lastActiveAt,now)
      assert.deepEqual(poll.counts,{completed:1,failed:1,skipped:1,cancelled:2,running:1,pending:1,unknown:1})
      assert.deepEqual(poll.attributed,{manual:2,scheduled:3,other:0})
      assert.equal(poll.recent.length,6)
      assert.deepEqual(poll.recent[0],{state:'completed',time:now,trigger:'manual'})
      const quiet = data.find(t=>t.id==='quiet')!
      assert.equal(quiet.enabled,false)
      assert.equal(quiet.nextRunAt,null)
      assert.equal(quiet.counts?.failed,0)
      assert.equal(data.find(t=>t.botId==='red' && t.id==='poll')!.counts,null)
      assert.ok(!JSON.stringify(data).includes('PRIVATE_'))
      assert.ok(!JSON.stringify([...h.chats.values(),...h.tasks.values()]).includes('PRIVATE_'))
      const blue = botSignal(h,'blue',false,false,undefined,now)
      assert.equal(blue.state,'failed')
      assert.equal(blue.openChats,0)
      assert.equal(botSignal(h,'blue',false,false,undefined,now+24*hour).state,'idle')
      assert.equal(botSignal(h,'red',true,true,undefined,now).state,'paused')
      assert.equal(botSignal(h,'red',false,false,undefined,now).state,'running')
      assert.equal(botSignal(h,'red',false,true,{state:'waiting',at:now},now).state,'waiting')
    },legacy))
}

for (const lock of ['profile', 'journal']) {
  test(`a transient ${lock} lock during a Bot-only sample keeps the previous tasks and chat state`, () =>
    fixture(async (dir,profile) => {
      const collector = new TokenCollector({orcaDataDir:dir,homeDir:dir})
      await collector.refreshAll(true)
      const before = collector.getBotHistory()
      const revision = collector.taskRevision
      assert.equal(before.tasks.size,3)
      assert.equal(before.chats.size,2)
      const mod = 'node:'+'sqlite'
      const { DatabaseSync } = await import(mod)
      const db = new DatabaseSync(lock === 'profile' ? profile : path.join(dir,'agent-session-domain.db'))
      try {
        db.exec('BEGIN EXCLUSIVE')
        await collector.sampleBotHistory(Date.now()+6000)
        assert.equal(collector.getBotHistory().tasks.size,3)
        assert.equal(collector.getBotHistory().chats.size,2)
        assert.equal(collector.getBotHistory(),before)
        assert.equal(collector.taskRevision,revision)
        assert.equal(collector.historyUnavailable,true)
        if (lock === 'profile') db.exec('DELETE FROM profile_state_automation_runs')
        else db.exec('DELETE FROM journal_chat_state')
        db.exec('COMMIT')
      } finally { db.close() }
      await collector.sampleLiveSpeed()
      assert.equal(collector.historyUnavailable,false)
      assert.equal(collector.getBotHistory().runs.length,lock === 'profile' ? 0 : fixtureRuns.length)
      assert.equal(collector.getBotHistory().chats.size,lock === 'journal' ? 0 : 2)
    }))
}

test('missing optional chat columns and invalid legacy documents do not block valid automation rows', () =>
  fixture(async (dir,profile) => {
    const mod = 'node:'+'sqlite'
    const { DatabaseSync } = await import(mod)
    const journal = new DatabaseSync(path.join(dir,'agent-session-domain.db'))
    const registry = new DatabaseSync(profile)
    try {
      journal.exec('ALTER TABLE journal_chat_state RENAME COLUMN workspace_id TO legacy_workspace')
      registry.exec(`INSERT INTO profile_state_documents VALUES
        ('automations','{bad'),('automationRuns','{bad'),('automationRuns','[null,2,"bad"]')`)
    } finally {
      journal.close()
      registry.close()
    }
    const collector = new TokenCollector({orcaDataDir:dir,homeDir:dir})
    await collector.refreshAll(true)
    const history = collector.getBotHistory()
    assert.equal(collector.historyUnavailable,false)
    assert.equal(history.chats.size,0)
    assert.equal(history.tasks.size,3)
    assert.equal(history.runs.length,fixtureRuns.length)
    assert.equal(history.available,true)
  },true))

test('without a local run log, no schedule, false zero counts or unrelated task is invented', async () => {
  const h = await readBotHistory(null,'/nonexistent',meta,now)
  assert.equal(h.available,false)
  const rows = buildTasks([row('blue','Blue')],null,0,now)
  assert.equal(rows.length,1)
  assert.equal(rows[0].counts,null)
  assert.equal(rows[0].enabled,null)
  assert.deepEqual(rows[0].recent,[])
  const malformed = row('blue','Blue')
  malformed.automations![0].requests = -1
  malformed.automations![1].costUsd = NaN
  assert.deepEqual(buildTasks([malformed],h,0,now),[])
})

test('bot failures are opt-in and baseline silently, respect cooldown per task and never replay the same failed run', () => {
  const monitor = new AlertMonitor()
  let count = 0
  const h = emptyBotHistory()
  h.available = true
  for (const id of ['poll','ping']) h.tasks.set(id,{id,botId:'blue',name:id,enabled:true,nextRunAt:null})
  const add = (taskId='poll') => {
    h.runs.unshift({id:'run'+count++,state:'failed',time:now,taskId,trigger:'scheduled'})
    return {...h,runs:h.runs.slice()}
  }
  assert.deepEqual(monitor.botFailures(add(),now),[])
  monitor.configure({botFailureAlerts:true,alertCooldownMin:5},'zh-CN')
  assert.deepEqual(monitor.botFailures(add(),now),[])
  assert.deepEqual(monitor.botFailures(add(),now+1000),['Bot 任务失败 · poll'])
  assert.deepEqual(monitor.botFailures(add(),now+2000),[])
  assert.deepEqual(monitor.botFailures(add('ping'),now+3000),['Bot 任务失败 · ping'])
  assert.deepEqual(monitor.botFailures({...h},now+hour),[])
  assert.deepEqual(monitor.botFailures(add(),now+hour),['Bot 任务失败 · poll'])
  monitor.configure({},'en')
  assert.deepEqual(monitor.botFailures(add(),now+2*hour),[])
})

const install = {pluginKey:'local.pulse-monitor',panels:[{id:PAGE_ID}],source:{reference:'/example/dev'},status:'running'}
class PreviewCli extends OrcaCliRunner {
  calls: string[] = []
  fail = false
  override async runJson<T>(args:readonly string[]):Promise<T|null> {
    this.calls.push(args.join(' '))
    if (args[0] !== 'plugin') return null
    if (args[1] === 'list') return {plugins:[install]} as T
    if (this.fail) throw new Error('CLI failed')
    return {opened:true} as T
  }
}

test('native page uses the matching installation only, transfers a launch once, and drops a failed launch', async () => {
  const other = {...install,pluginKey:'publisher.pulse-monitor',source:{reference:'/other'}}
  assert.equal(pagePluginKey([other,install],'/example/dev'),'local.pulse-monitor')
  assert.equal(pagePluginKey([other,install],'/elsewhere'),null)
  assert.equal(pagePluginKey([{...install,panels:[{id:SIDEBAR_ID}]}],'/example/dev'),null)
  const cli = new PreviewCli()
  const nav = new PageNavigation(cli)
  const options = {view:'bots',botId:'b'}
  assert.deepEqual(await Promise.all([nav.open(options),nav.open(options)]),[true,true])
  assert.deepEqual(nav.surface(SIDEBAR_ID),{page:false,launch:null})
  assert.deepEqual(nav.surface(PAGE_ID),{page:true,launch:options})
  assert.equal(nav.surface(PAGE_ID).launch,null)
  assert.deepEqual(cli.calls,['plugin list --json','plugin open local.pulse-monitor --panel monitor-page --json'])
  cli.fail=true
  assert.equal(await nav.open(options),false)
  assert.equal(nav.surface(PAGE_ID).launch,null)
})

test('large native dashboards transfer every execution without crossing panel boundaries', () =>
  fixture(async dir => {
    const cli = new PreviewCli()
    const tokenCollector = new TokenCollector({orcaDataDir:dir,homeDir:dir})
    await tokenCollector.refreshAll(true)
    const history = tokenCollector.getBotHistory()
    for (let i=0; i<1100; i++) {
      const id = 'batch-'+i
      history.tasks.set(id,{id,name:'任务 '+i,botId:'blue',enabled:true,nextRunAt:null})
      for (let n=0; n<6; n++) history.runs.push({
        id:id+'-'+n,taskId:id,time:now-n*hour,state:'completed',trigger:'scheduled'
      })
    }
    const machineCollector = new MachineCollector({cliRunner:cli,orcaDataDir:dir,isRemoteProbeEnabled:()=>false})
    workerModule.setWorkerDepsForTest({cliRunner:cli,tokenCollector,machineCollector,disablePolling:true})
    try {
      const worker = await mountWorker(workerModule,{host:mockHost({})})
      try {
        const page = {panel:PAGE_ID}
        const result = await worker.request('monitor.getSnapshot',{range:'all'},page)
        if (!('transfer' in result)) throw new Error('Expected a segmented reply')
        assert.ok(Buffer.from(JSON.stringify(result)).length<1024*1024)
        assert.ok(result.text.length < result.total)
        await assert.rejects(()=>worker.request('monitor.readPart',
          {transfer:result.transfer,offset:result.text.length},{panel:SIDEBAR_ID}))
        const snapshot = await panelRequest(worker,'monitor.getSnapshot',{range:'all'},page)
        const batch = snapshot.tasks!.filter(task=>task.id.startsWith('batch-'))
        assert.equal(batch.length,1100)
        assert.equal(batch.reduce((count,task)=>count+task.recent.length,0),6600)
        assert.equal(worker.refusals.length,0)
      } finally { await worker.deactivate() }
    } finally { workerModule.setWorkerDepsForTest(null) }
  }))

test('Orca page, sidebar, bot command, status events, live tick, CSV and refresh share the worker without sharing filters', () =>
  fixture(async dir => {
    const cli = new PreviewCli()
    const tokenCollector = new TokenCollector({orcaDataDir:dir,homeDir:dir})
    const machineCollector = new MachineCollector({cliRunner:cli,orcaDataDir:dir,isRemoteProbeEnabled:()=>false})
    workerModule.setWorkerDepsForTest({cliRunner:cli,tokenCollector,machineCollector,disablePolling:true})
    try {
      const worker = await mountWorker(workerModule,{host:mockHost({})})
      try {
        const page = {panel:PAGE_ID}
        const side = {panel:SIDEBAR_ID}
        assert.deepEqual(await worker.request('monitor.surface',{},side),{page:false,launch:null})
        assert.deepEqual(await worker.request('monitor.openPage',{view:'machines',machineId:'local'},side),{ok:true})
        assert.equal((await worker.request('monitor.surface',{},page)).launch?.machineId,'local')
        await worker.command('pulse-monitor.openBots')
        assert.equal((await worker.request('monitor.surface',{},page)).launch?.view,'bots')
        assert.ok(worker.posts.some(p=>p.event==='monitor.navigate'))
        await panelRequest(worker, 'monitor.getSnapshot',{range:'today'},side)
        const all = await panelRequest(worker, 'monitor.getSnapshot',{range:'all'},page)
        assert.equal(all.hasRunHistory,true)
        assert.equal(all.tasks!.length,3)
        assert.equal(all.bots.find(b=>b.id==='red')?.signal?.state,'paused')
        assert.ok(!JSON.stringify(all).includes('PRIVATE_'))
        const time = Date.now()
        await worker.emit('agent.status.changed',{workspaceId:'w1',workspaceListId:'folder:w1',paneKey:'p',state:'blocked',receivedAt:time})
        await worker.emit('agent.status.changed',{workspaceId:'w1',paneKey:'sibling',state:'working',receivedAt:time+10})
        await worker.emit('agent.status.changed',{workspaceId:'w1',paneKey:'sibling',state:'done',receivedAt:time+20})
        const tick = await panelRequest(worker, 'monitor.getTick',{range:'all'},page)
        assert.equal(tick.botLive.find(b=>b.id==='blue')?.signal?.state,'waiting')
        await worker.command('pulse-monitor.openPage')
        assert.deepEqual((await worker.request('monitor.surface',{},page)).launch,
          {view:'bots',source:'local',agent:'all',filter:'attention',botId:'blue'})
        await worker.emit('agent.status.changed',{workspaceId:'w1',paneKey:'p',state:'done',receivedAt:time+100})
        await worker.command('pulse-monitor.openPage')
        assert.equal((await worker.request('monitor.surface',{},page)).launch,null)
        const filtered = await panelRequest(worker, 'monitor.getSnapshot',{range:'all',agent:'codex'},page)
        assert.equal(filtered.hasRunHistory,false)
        assert.deepEqual(filtered.tasks,[])
        assert.equal(filtered.bots[0].signal,undefined)
        const task: TaskSummary = all.tasks!.find(t=>t.id==='poll')!
        const csv = await panelRequest(worker, 'monitor.exportCsv',{range:'all',kind:'automations',ids:[JSON.stringify([task.botId,task.id])]},page)
        assert.equal(csv.csv.split('\n').length,2)
        assert.ok(csv.csv.includes("'=Check"))
        assert.ok(!csv.csv.includes('PRIVATE_'))
        const botsCsv = await panelRequest(worker, 'monitor.exportCsv',{kind:'botHealth',range:'all',ids:['red']},page)
        assert.ok(botsCsv.csv.includes('paused'))
        assert.ok(!botsCsv.csv.includes('Blue'))
        const none = await panelRequest(worker, 'monitor.exportCsv',{kind:'botHealth',ids:[]},page)
        assert.equal(none.csv.split('\n').length,1)
        await worker.command('pulse-monitor.refresh')
        assert.equal((worker.posts.find(p=>p.event==='monitor.snapshot')?.payload as {range:string})?.range,'today')
        assert.deepEqual(worker.refusals,[])
      } finally { await worker.deactivate() }
    } finally { workerModule.setWorkerDepsForTest(null) }
  }))

test('waiting reminders honor a continuous threshold, one notice per wait, and cooldown after resuming', () => {
  const monitor = new AlertMonitor()
  const rows = [{id:'one',name:'Echo',since:now}]
  assert.deepEqual(monitor.waitingBots(rows,now+hour),[])
  monitor.configure({botWaitingMinutes:3,alertCooldownMin:10},'zh-CN')
  assert.deepEqual(monitor.waitingBots(rows,now+179999),[])
  assert.deepEqual(monitor.waitingBots(rows,now+180000),['Bot 等待处理 · Echo'])
  assert.deepEqual(monitor.waitingBots(rows,now+240000),[])
  assert.deepEqual(monitor.waitingBots([],now+300000),[])
  const back = [{...rows[0],since:now+310000}]
  assert.deepEqual(monitor.waitingBots(back,now+520000),[])
  assert.deepEqual(monitor.waitingBots(back,now+900000),['Bot 等待处理 · Echo'])
  assert.deepEqual(monitor.waitingBots(back,now+hour),[])
  monitor.configure({},'en')
  assert.deepEqual(monitor.waitingBots(rows,now+hour*2),[])
})

test('late or repeated events do not regress a Bot or reset its waiting period, and finishing overrides an older chat sample', () =>
  fixture(async dir => {
    const collector = new TokenCollector({orcaDataDir:dir,homeDir:dir})
    await collector.refreshAll(true)
    collector.notifyAgentStatus('w1','blocked',now,undefined,now-1000)
    collector.notifyAgentStatus('folder:w1','waiting',now+2000)
    collector.notifyAgentStatus('folder:w1','done',now+500)
    assert.deepEqual(collector.getBotPulse(now+5000).waiting,[{id:'blue',name:'Blue',since:now-1000}])
    assert.equal(collector.getBotSignal('blue',true,now+3000).state,'waiting')
    collector.notifyAgentStatus('w1','done',now+6000,'success')
    assert.equal(collector.getBotSignal('blue',false,now+6000).state,'idle')
    assert.equal(collector.getBotPulse().waiting.length,0)
    const history = emptyBotHistory()
    history.chats.set('blue',{lastActivityAt:now,lastOutcome:null,openSince:now-1000,openChats:1})
    assert.equal(botSignal(history,'blue',false,false,{state:'done',outcome:'success',at:now+50,event:true},now+500).state,'idle')
    assert.equal(botSignal(history,'blue',false,false,{state:'done',at:now+50},now+500).state,'running')
  }))

test('a settled native chat supersedes stale activity and old permission requests but a newer stream can resume', () => {
  const h = emptyBotHistory()
  h.chats.set('blue',{lastActivityAt:now,lastOutcome:'success',openSince:null,openChats:0})
  for (const state of ['waiting','working'] as const) {
    assert.equal(botSignal(h,'blue',false,true,{state,at:now-2,event:true},now+1,now-2).state,'idle')
  }
  const failed = {state:'failed' as const,at:now+1,event:true,outcome:'failure' as const}
  assert.equal(botSignal(h,'blue',false,true,failed,now+4,now).state,'failed')
  assert.equal(botSignal(h,'blue',false,true,failed,now+4,now+2).state,'running')
})

test('a prefixed Bot workspace preserves all active panes and the earliest pending permission', () =>
  fixture(async (dir,profile) => {
    const mod = 'node:'+'sqlite'
    const { DatabaseSync } = await import(mod)
    const db = new DatabaseSync(profile)
    try {
      db.exec("UPDATE profile_state_documents SET payload=json_set(payload,'$[0].folderWorkspaceId','folder:w1') WHERE domain='bots'")
    } finally { db.close() }
    const collector = new TokenCollector({orcaDataDir:dir,homeDir:dir})
    await collector.refreshAll(true)
    const notify = (pane:string,state:string,delta:number) =>
      collector.notifyAgentStatus('folder:w1',state,now+delta,undefined,undefined,pane)
    const status = () => collector.getBotSignal('blue',false,now+100)
    notify('one','waiting',10)
    notify('two','waiting',20)
    notify('three','working',25)
    assert.equal(status().since,now+10)
    notify('one','done',30)
    assert.equal(status().since,now+20)
    notify('two','done',35)
    assert.equal(status().state,'running')
    notify('three','done',40)
    notify('one','waiting',15)
    assert.equal(status().state,'idle')
  }))

test('a long first usage scan cannot delay a Bot permission warning or produce zero-value budget alerts', () =>
  fixture(async dir => {
    const cli = new PreviewCli()
    const collector = new TokenCollector({orcaDataDir:dir,homeDir:dir})
    await collector.refreshAll(true)
    collector.notifyAgentStatus('folder:w1','blocked',Date.now()-300_000)
    Object.defineProperty(collector,'initialScanPending',{get:()=>true})
    let finish!: () => void
    const gate = new Promise<void>(resolve=>{ finish=resolve })
    collector.sampleLiveSpeed = async () => {
      await gate
      return {timestamp:Date.now(),totalTps:0,outputTps:0,activeStreams:0}
    }
    let usageRead = false
    const read = collector.getAlertUsage.bind(collector)
    collector.getAlertUsage = () => { usageRead=true; return read() }
    const host = mockHost({
      settings:{botWaitingMinutes:1,dailyTokenLimit:50},
      results:{'notifications.show':{delivered:true},'statusBar.update':{ok:true}}
    })
    const machineCollector = new MachineCollector({cliRunner:cli,orcaDataDir:dir,isRemoteProbeEnabled:()=>false})
    workerModule.setWorkerDepsForTest({tokenCollector:collector,machineCollector,cliRunner:cli})
    try {
      const worker = await mountWorker(workerModule,{host})
      try {
        const limit = Date.now()+3000
        while (!worker.posts.length && Date.now()<limit) await new Promise(resolve=>setTimeout(resolve,15))
        assert.ok(worker.posts.some(p=>p.event==='monitor.invalidate'))
        assert.ok(JSON.stringify(host.callsOf('statusBar.update')).includes('! 1 Bot'))
        assert.ok(JSON.stringify(host.callsOf('notifications.show')).includes('Blue'))
        assert.equal(usageRead,false)
      } finally { finish(); await worker.deactivate() }
    } finally { workerModule.setWorkerDepsForTest(null) }
  }))

test('the native page can use Bot and machine metadata while history is loading and later receive a complete snapshot', () =>
  fixture(async dir => {
    const collector = new TokenCollector({orcaDataDir:dir,homeDir:dir})
    await collector.refreshAll(true)
    let warming = true
    Object.defineProperty(collector,'initialScanPending',{get:()=>warming})
    const cli = new PreviewCli()
    const machines = new MachineCollector({cliRunner:cli,orcaDataDir:dir,isRemoteProbeEnabled:()=>false})
    workerModule.setWorkerDepsForTest({cliRunner:cli,tokenCollector:collector,machineCollector:machines,disablePolling:true})
    try {
      const worker = await mountWorker(workerModule,{host:mockHost({settings:{dailyTokenLimit:300}})})
      try {
        const options={allowPending:true,range:'all' as const}
        const first=await panelRequest(worker, 'monitor.getSnapshot',options,{panel:PAGE_ID})
        assert.equal(first.loadingHistory,true)
        assert.equal(first.tasks!.length,3)
        assert.ok(first.machines.length)
        assert.equal(first.budgets,undefined)
        warming=false
        const done=await panelRequest(worker, 'monitor.getSnapshot',options,{panel:PAGE_ID})
        assert.equal(done.loadingHistory,undefined)
        assert.equal(done.budgets?.dailyTokenLimit,300)
      } finally { await worker.deactivate() }
    } finally { workerModule.setWorkerDepsForTest(null) }
  }))

test('the Bot sampler detects an in-place status change without a second token scan or a false invalidation', () =>
  fixture(async (dir,profile) => {
    const collector = new TokenCollector({orcaDataDir:dir,homeDir:dir})
    await collector.refreshAll()
    const t = Date.now()
    const revision = collector.taskRevision
    const initial = collector.getBotHistory()
    assert.equal(initial.runs[5].state,'running')
    const moduleName = 'node:'+'sqlite'
    const {DatabaseSync} = await import(moduleName) as { DatabaseSync:new(file:string)=>Database }
    const db = new DatabaseSync(profile)
    try {
      db.exec(`UPDATE profile_state_automation_runs SET payload=json_set(payload,'$.status','completed')
        WHERE json_valid(payload) AND json_extract(payload,'$.id')='PRIVATE_ID_5'`)
    } finally { db.close() }
    await collector.sampleBotHistory(t+1500)
    assert.equal(collector.getBotHistory(),initial)
    await collector.sampleBotHistory(t+6000)
    assert.equal(collector.getBotHistory().runs[5].state,'completed')
    assert.equal(collector.taskRevision,revision+1)
    await collector.sampleBotHistory(t+12000)
    assert.equal(collector.taskRevision,revision+1)
  }))

test('a new task failing before its first poll is reported, imported failures are not', () => {
  const alerts = new AlertMonitor()
  alerts.configure({botFailureAlerts:true},'en')
  const base = emptyBotHistory()
  base.available = true
  alerts.botFailures(base, now)
  const fresh = emptyBotHistory()
  fresh.available = true
  for (const [id, offset] of [['imported',-hour],['fresh',2000]] as const) {
    fresh.tasks.set(id,{id,name:id,botId:'blue',enabled:true,nextRunAt:null})
    fresh.runs.push({id,taskId:id,time:now+offset,state:'failed',trigger:'scheduled'})
  }
  assert.deepEqual(alerts.botFailures(fresh,now+5000),['Bot task failed · fresh'])
})
