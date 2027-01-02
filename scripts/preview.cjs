// Build an offline preview with the real HTML, CSS and scripts and a fake
// Orca bridge. No account, worker, server, machine access or browser dependency.
// node scripts/preview.cjs /tmp/pulse-preview.html
const { readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')
const { demoData, snapshot } = require('./demo-data.cjs')
const { machineFixture } = require('./machine-gallery.cjs')

function preview() {
  const query = new URLSearchParams(location.search)
  // A sample file should never read or modify preferences from other dashboards.
  const memory = new Map()
  window.previewStorage = {
    getItem:key=>memory.get(key) ?? null,
    setItem:(key,value)=>memory.set(key,String(value))
  }
  const storeKey = key => 'pulse-preview.'+query.get('remember')+'.'+key
  const lang = query.get('lang') || 'zh-CN'
  const zh = lang.startsWith('zh')
  const types = ['running','running','running','waiting','failed','idle','idle','paused','idle','idle']
  const names = zh ? ['每日仓库巡检','发布检查','每周用量报告','收件箱整理','构建检查','更新文档','依赖巡检','项目清理','服务巡检','日志摘要']
    : ['Daily repository audit','Release checks','Weekly usage report','Inbox triage','Build checks','Update docs','Dependency audit','Project cleanup','Service health','Log summary']
  const hour = 3600000
  const now = Date.now()
  window.showDemoFleet(5)
  window.demo.settings.remoteProbeEnabled = false
  window.demo.sourceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  function populate(args) {
    const d = window.makeSnapshot(args)
    d.generatedAt = Date.now()
    for (const m of d.machines) if (m.status === 'online') {
      const offset = Math.floor((d.generatedAt - m.collectedAt)/2000)*2000
      m.history.timestamps = m.history.timestamps.map(time => time+offset)
      for (const key of ['cpu','mem','netRx','netTx','diskIo']) {
        const values = m.history[key]
        const shift = Math.min(values.length,offset/2000)
        m.history[key] = values.slice(shift).concat(Array(shift).fill(values.at(-1)))
      }
      m.lastSeenAt += offset
      m.collectedAt = d.generatedAt
    }
    const full = !args.focusDate && args.source === 'local' && args.agent === 'all'
    d.hasRunHistory = full
    if (args.range === 'today') {
      const day = window.focusFixture(d.sourceToday)
      d.summary = {...day.focusSummary,liveSpeedTps:87,activeStreams:3}
      d.previousSummary = window.focusFixture(d.trends.at(-2).date).focusSummary
      if (!args.focusDate) {
        for (const key of ['projects','models','breakdown']) d[key] = day[key]
        d.bots = day.bots.map((b,i) => ({ ...b, active:i<3, liveSpeedTps:d.bots[i].liveSpeedTps, lastActiveAt:d.bots[i].lastActiveAt }))
      }
    }
    if (args.agent !== 'all') d.bots = d.bots.filter(b => b.agent === args.agent)
    d.tasks = d.bots.map(b => {
      const i = +b.id.slice(4)
      const state = types[i]
      b.liveOutputSpeedTps = Math.round(b.liveSpeedTps*.45)
      if (b.sparkline?.length) {
        b.sparkline = b.liveSpeedTps > 0 ? b.sparkline.map(n => Math.round(n * b.liveSpeedTps / b.sparkline.at(-1))) : []
      }
      b.paused = state === 'paused'
      if (full) b.signal = { state, since:i<=3 ? now - (i+1)*360000 : null,openChats:i<=3?1:0,
        lastActivityAt:b.lastActiveAt,lastOutcome:i===4?'failure':'success' }
      const runs = i===7 ? [] : Array.from({length:i===0?4:6},(_,j) => ({
        state:i===4&&j===0 || i===1&&j===2 ? 'failed' : i===0&&j===0 ? 'running' : j===4 ? 'skipped' : 'completed',
        time:now-i*600000-j*hour, trigger:j===2 ? 'manual' : 'scheduled'
      }))
      const counts = { completed:0,failed:0,skipped:0,cancelled:0,running:0,pending:0,unknown:0 }
      runs.forEach(r=>counts[r.state]++)
      const id = 'task-'+i
      const name = names[i]
      const amount = i===0 ? .85 : .26
      const charge = {id,name,trigger:'scheduled',runs:i===0?4:2,totalTokens:Math.floor(b.totalTokens*amount),
        costUsd:b.costUsd*amount,requests:Math.floor(b.requests*amount),lastActiveAt:b.lastActiveAt}
      b.automations = i===7 || !b.totalTokens ? [] : ['scheduled','manual'].map((trigger,j) => ({
        ...charge,trigger,runs:j===1 ? 1 : charge.runs-1,
        costUsd:charge.costUsd*(j ? .25 : .75),totalTokens:j ? Math.floor(charge.totalTokens/4) : Math.ceil(charge.totalTokens*.75),
        requests:j ? Math.floor(charge.requests/4) : Math.ceil(charge.requests*.75)
      }))
      if (args.focusDate) d.sessions.find(s=>s.entityId===b.id).automations = b.automations
      return {...charge,botId:b.id,botName:b.name,enabled:full ? i!==7 : null,
        nextRunAt:full && i!==7 ? now+(i+1)*hour:null, counts:full?counts:null, recent:full?runs:[],
        attributed:{scheduled:b.automations[0]?.runs||0,manual:b.automations[1]?.runs||0,other:0},...(i===7?{totalTokens:0,costUsd:0,requests:0,lastActiveAt:null}:{})}
    })
    if (args.focusDate && args.agent !== 'all') d.sessions = d.sessions.filter(s=>s.provider===args.agent)
    if (args.focusDate) d.tasks = []
    const current = (d.focusSummary||d.summary).costUsd
    d.costComparison = args.range === 'all' && !args.focusDate ? null : {
      currentCostUsd:current,previousCostUsd:args.focusDate ? d.heatmap[d.heatmap.findIndex(t=>t.date===args.focusDate)-1]?.costUsd||0 : d.previousSummary.costUsd,
      ...Object.fromEntries(['bots','projects','models'].map(key=>[key,d[key].slice(0,4).map((r,i)=>({
        id:r.id||r.model,name:r.name||r.model,current:r.costUsd,previous:r.costUsd*[.70,.9,1.14,2.6][i]
      }))]))
    }
    if (query.has('empty')) Object.assign(d,{bots:[],tasks:[],machines:[],sessions:[],hasRunHistory:false,models:[],projects:[],
      activeStreams:[],trends:[],heatmap:[],speedSeries:[],costComparison:null,breakdown:null,previousSummary:null,focusSummary:null,
      summary:Object.fromEntries(Object.keys(d.summary).map(k=>[k,0])),fleet:Object.fromEntries(Object.keys(d.fleet).map(k=>[k,0]))})
    if (query.has('pending')) d.loadingHistory = window.loadingHistory !== false
    if (query.has('error') || window.offline) d.sourceError = 'peer_unreachable: demo'
    return d
  }
  window.errors = []
  window.addEventListener('error',e=>window.errors.push(e.message+' '+e.lineno))
  window.addEventListener('unhandledrejection',e=>window.errors.push(String(e.reason)))
  window.calls = []
  window.listeners = {}
  const side = query.has('side')
  const launch = query.has('view') ? Object.fromEntries(query.entries())
    : !query.has('test') && !side ? {view:'bots',botId:'bot-0'} : null
  window.previewBridge = {
    locale:lang,
    storage:{
      get:async key => query.has('remember') ? JSON.parse(sessionStorage.getItem(storeKey(key))||'{}') : {
        driversOpen:query.has('drivers'),driversTab:query.get('drivers')||'bots'
      },
      set:async (key, val) => {
        window.lastPrefs=structuredClone(val)
        if (query.has('remember')) sessionStorage.setItem(storeKey(key), JSON.stringify(val))
      }
    },
    files:{saveAs:async file => { window.download=file }},
    plugin:{
      on:(name, fn) => { window.listeners[name]=fn },
      request:async (name, args) => {
        window.calls.push({name,args})
        switch (name) {
          case 'monitor.surface': return {page:!side,launch}
          case 'monitor.getSnapshot': {
            if (window.delay) await new Promise(resolve=>setTimeout(resolve, window.delay))
            window.lastData=populate(args)
            return structuredClone(window.lastData)
          }
          case 'monitor.getBotAvatars': return {avatars:{}}
          case 'monitor.getPreferences': return {}
          case 'monitor.getTick': {
            const data = populate(args)
            return {...data,botLive:data.bots,projectLive:data.projects}
          }
          case 'monitor.openPage': {
            if (!query.has('test')) location.search = new URLSearchParams({lang,...args})
            return {ok:true}
          }
          case 'monitor.openWorkspace':
            return {ok:false,message:zh?'预览使用模拟数据，不会打开真实工作区。':'Demo data. No real workspace is opened.'}
          case 'monitor.exportCsv': return {filename:'demo.csv',csv:'Demo'}
          case 'monitor.probeMachinesNow':
          case 'monitor.setMachineHidden':
          case 'monitor.saveCustomMachine':
          case 'monitor.deleteCustomMachine':
            throw new Error(zh?'预览不会更改机器设置。':'Demo only. Machine settings are unchanged.')
          default: return {ok:true}
        }
      }
    }
  }
  if (!query.has('test')) {
    document.title = 'Pulse Monitor 2.0 · '+(zh?'模拟数据预览':'Sample data')
    const footer = document.querySelector('.footer-bar')
    const text = document.createElement('span')
    text.textContent = zh?'演示数据 · 仅供预览':'Demo data · Preview only'
    footer.insertBefore(text,footer.firstChild)
    document.getElementById('footerInfo').style.display='none'
    document.getElementById('exportBtn').style.display='none'
  }
}

function buildPreview() {
  const read = file => readFileSync(path.join(__dirname,'..','src',file),'utf8')
    .replaceAll('window.orca','window.previewBridge')
    .replaceAll('localStorage.','window.previewStorage.')
  const bootstrap = [demoData,snapshot,machineFixture,preview].map(fn=>'('+fn.toString()+')();').join('\n')
  return read('panel.html')
    .replace(/<link rel="stylesheet" href="\.\/([^"]+)" \/>/g,(_,file)=>'<style>\n'+read(file)+'\n</style>')
    .replace(/<script src="\.\/([^"]+)"><\/script>/g,(_,file)=>'<script>\n'+(file==='monitor.js' ? bootstrap+'\n':'')+read(file)+'\n</script>')
}
if (require.main === module) {
  const out = process.argv[2]
  if (!out || !out.endsWith('.html')) throw new Error('Supply an output .html path')
  writeFileSync(out,buildPreview())
}
module.exports = {buildPreview}
