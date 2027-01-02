import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as os from 'node:os'
import { test, assert } from 'orca/testing'
import { usageLines, usageBoundary } from './usage-lines'
import { TokenCollector } from './token-collector'
import { JournalContent } from './journal-content'

async function temporary(run:(dir:string)=>Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'pulse-usage-'))
  try { await run(dir) } finally { await fs.rm(dir,{recursive:true,force:true}) }
}

test('chunk reader preserves multi-byte characters, line numbers, incomplete tails and the sampled byte boundary', () =>
  temporary(async dir => {
    const file=path.join(dir,'sample')
    const line='a'.repeat(512*1024-1)+'你好世界'
    const text=line+'\r\n\nlast\n'
    await fs.writeFile(file,text+'incomplete')
    const size=Buffer.from(text).length
    const read=async (from:number, to:number) => {
      const data=[]
      for await (const s of usageLines(file,from,to)) data.push(s)
      return data
    }
    assert.deepEqual(await read(0,size),[line,'','last'])
    assert.deepEqual(await read(size,size+10),['incomplete'])
    assert.equal(await usageBoundary(file,size+10),undefined)
    assert.ok(await usageBoundary(file,size))
    assert.deepEqual(await read(size,size),[])
  }))

test('Codex delta and Claude streaming deduplication survive appends, partial records and log rewrite', () =>
  temporary(async dir => {
    const codex=path.join(dir,'.codex','sessions')
    const claude=path.join(dir,'.claude','projects')
    await fs.mkdir(codex,{recursive:true})
    await fs.mkdir(claude,{recursive:true})
    const c=path.join(codex,'a.jsonl'), a=path.join(claude,'b.jsonl')
    const ts = new Date(Date.now()-10000).toISOString()
    const usage = (n:number) => JSON.stringify({type:'event_msg',timestamp:ts,payload:{type:'token_count',
      info:{total_token_usage:{input_tokens:n,output_tokens:10}}}})
    const meta = (id:string) => JSON.stringify({type:'session_meta',timestamp:ts,payload:{id,cwd:dir}})+'\n'
    const claudeMsg = (n:number) => JSON.stringify({type:'assistant',timestamp:ts,cwd:dir,message:{
      id:'msg-1',model:'claude-sonnet-4',role:'assistant',usage:{input_tokens:10,output_tokens:n},content:'content'
    }})+'\n'
    const first=meta('codex-s')+usage(30)+'\n'
    await fs.writeFile(c, first)
    await fs.writeFile(a,claudeMsg(5))
    const collector = new TokenCollector({homeDir:dir,orcaDataDir:dir})
    const sum=async () => {
      await collector.refreshAll(true)
      return collector.buildUsageView('all','all').summary
    }
    assert.equal((await sum()).totalTokens,55)
    await fs.writeFile(c,first+usage(30)+'\n'+usage(70)+'\n')
    await fs.writeFile(a,claudeMsg(5)+claudeMsg(22))
    const grown=await sum()
    assert.equal(grown.totalTokens,112)
    assert.equal(grown.requests,3)
    await fs.writeFile(c,first+usage(30)+'\n'+usage(70)+'\n'+usage(99).slice(0,-2))
    assert.equal((await sum()).totalTokens,112)
    await fs.writeFile(c,first+usage(30)+'\n'+usage(70)+'\n'+usage(99)+'\n')
    assert.equal((await sum()).totalTokens,141)
    await fs.writeFile(c,meta('new-session')+usage(200)+'\n'+' '.repeat(640)+'\n')
    assert.equal((await sum()).totalTokens,242)
    await fs.writeFile(c,meta('reset')+usage(7)+'\n')
    assert.equal((await sum()).totalTokens,49)
  }))

test('historical totals and alerts include files beyond the former 200 Codex / 250 Claude cutoffs', () =>
  temporary(async dir=>{
    const codex = path.join(dir,'.codex','sessions')
    const claude = path.join(dir,'.claude','projects','sample')
    for (const folder of [codex,claude]) await fs.mkdir(folder,{recursive:true})
    const timestamp = new Date(Date.now()-10).toISOString()
    const token = JSON.stringify({timestamp,type:'event_msg',payload:{type:'token_count',info:{total_token_usage:{input_tokens:10}}}})
    const msg = JSON.stringify({timestamp,message:{id:'m',model:'claude-sonnet-4-6',usage:{input_tokens:10}}})
    for (let i=0; i<251; i++) {
      if (i<201) await fs.writeFile(path.join(codex,'c-'+i+'.jsonl'),token+'\n')
      await fs.writeFile(path.join(claude,'a-'+i+'.jsonl'),msg+'\n')
    }
    const collector = new TokenCollector({homeDir:dir,orcaDataDir:dir})
    await collector.refreshAll(true)
    assert.equal(collector.buildUsageView('all').summary.totalTokens,4520)
    assert.equal(collector.getAlertUsage(Date.parse(timestamp)+1).dailyTokens,4520)
  }))

test('journal content uses session revisions and identical semantic weights, and handles quoted IDs safely', () =>
  temporary(async dir=>{
    const file=path.join(dir,'sessions.db')
    const mod='node:'+'sqlite'
    const {DatabaseSync}=await import(mod)
    const db=new DatabaseSync(file)
    try {
      db.exec('CREATE TABLE journal_items(session_id TEXT,kind TEXT,payload_json TEXT); CREATE TABLE journal_chat_state(session_id TEXT,epoch TEXT,last_sequence INTEGER,last_activity_at REAL)')
      const id = "test'); --"
      db.prepare('INSERT INTO journal_chat_state VALUES (?,?,?,?)').run(id,'epoch',1,99)
      const add=(kind:string,body:object) => db.prepare('INSERT INTO journal_items VALUES (?,?,?)').run(id,kind,JSON.stringify({body}))
      add('turn',{})
      add('message',{role:'assistant',blocks:['abcdefgh']})
      add('message',{role:'user',blocks:['abc']})
      add('message',{role:'reasoning',blocks:['xy']})
      add('tool-call',{name:'shell',input:'abcd',output:'12'})
      const store=new JournalContent()
      const read=() => store.read(file,new Set([id]))
      const first=await read()
      const stats=first.contentStats.get(id)!
      assert.equal(stats.llmBytes,12)
      assert.equal(stats.reasoningBytes,6)
      assert.equal(stats.toolCalls,1)
      assert.equal(stats.userBytes,7)
      assert.deepEqual(stats.tools,[{name:'shell',calls:1,bytes:6}])
      assert.equal(first.estOutPerTurnBySession.get(id),4)
      assert.equal((await read()).contentStats.get(id),stats)
      add('tool-call',{name:'shell',input:'x',output:'12345'})
      db.exec('UPDATE journal_chat_state SET last_sequence=2')
      const updated = await read()
      assert.equal(updated.contentStats.get(id)?.toolCalls,2)
      assert.equal(updated.contentStats.get(id)?.tools[0].bytes,12)
      assert.equal((await store.read(file,new Set())).contentStats.size,0)
    } finally { db.close() }
  }))
