// Self-contained browser fixtures. All names, IDs, addresses and usage are fictional.
function demoData() {
  const now = Date.now()
  const iso = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
  const tokens = [384,253,184,126,94,71,60,41,19,8].map(n => n * 10000)
  const money = [6.1,8.4,4.4,2.8,1.56,1.4,.97,.9,.56,.27]
  const models = ['gpt-5.3-codex','claude-sonnet-4-6','gemini-3-pro','gpt-5-mini','claude-haiku-4-5']
  const engines = ['codex','claude','gemini','codex','claude']
  const tools = ['shell','read_file','edit_file','write_file','search','apply_patch','list_files','fetch']
  const weights = [34,19,15,12,8,6,4,2]
  function stats(n, costUsd, i=0) {
    const [toolCalls,reasoning,llmOutput,userPrompt] = [0.372,0.251,0.155,0.118].map(r => Math.round(n*r))
    const outputTokens = Math.round(n*.155)
    const inputTokens = n-outputTokens
    const cacheReadTokens = Math.round(inputTokens*(.857 - i*.016))
    const cacheWriteTokens = Math.round(n*.003)
    return {
      totalTokens:n, costUsd, outputTokens, inputTokens, cacheReadTokens, cacheWriteTokens,
      freshInputTokens:inputTokens-cacheReadTokens-cacheWriteTokens, cacheHitRate:cacheReadTokens/inputTokens,
      requests:Math.round(n/7483), sessions:Math.round(n/147619), avgSpeedTps:39+i, peakSpeedTps:102,
      liveSpeedTps:0, activeStreams:0, cacheSavingsUsd: 12.65,
      composition:{toolCalls,reasoning,llmOutput,userPrompt,systemContext:n-toolCalls-reasoning-llmOutput-userPrompt,
        totalAttributed:n,toolCallCount:Math.round(n/18731),estimated:true}
    }
  }
  function breakdown(summary) {
    return { composition:summary.composition, billing:{cacheRead:summary.cacheReadTokens,
      freshInput:summary.freshInputTokens,output:summary.outputTokens,cacheWrite:summary.cacheWriteTokens},
      topTools:tools.map((name,i) => ({name,calls:Math.round(summary.composition.toolCallCount*weights[i]/100),
        tokens:Math.round(summary.composition.toolCalls*weights[i]/100),sharePercent:weights[i]})) }
  }
  const bots = ['Orion','Atlas','Nova','Pixel','Echo','Lyra','Sage','Luna','Halo','Iris'].map((name,i) => ({
    ...stats(tokens[i],money[i],i), id:'bot-'+i, name, agent:engines[i%5], model:models[i%5],
    hostId:'local',workspaceId:'workspace-'+i,active:i<3,liveSpeedTps:[42,26,19][i]||0,
    lastActiveAt:now-(i<3?0:i*6e5), sparkline:[2,3,8,12,10,17,9,12,14,22,18,21,16,28,32,29,36,41,42].map(x=>Math.round(x/(i+1)))
  }))
  const summary = {...stats(12400000,27.36),liveSpeedTps:87,activeStreams:3}
  function groups(rows) {
    return { ...stats(rows.reduce((n,r)=>n+r.totalTokens,0),rows.reduce((n,r)=>n+r.costUsd,0)),
      active:rows.some(r=>r.active),liveSpeedTps:rows.reduce((n,r)=>n+r.liveSpeedTps,0),lastActiveAt:rows[0].lastActiveAt }
  }
  function grouped(rows) {
    return {
      projects:['meridian','api-gateway','studio-web','docs','mobile-kit','design-system','cli'].map((name,i) => {
        const subset = rows.filter((_,j)=>j%7===i)
        return {...groups(subset), name, id:'p'+i, kind:'git',path:'~/projects/'+name, hostId:'local',
          agents:subset.map(r=>r.agent),workspaceId:'workspace-'+i }
      }),
      models:models.map((model,i)=>({...groups(rows.filter(r=>r.model===model)),model,provider:engines[i]}))
    }
  }
  const trends = [1.17,1.84,1.39,2.38,1.79,2.54,1.29].map((n,i)=>{
    const timestamp = now-(6-i)*86400000
    const date = iso(new Date(timestamp))
    return {...stats(Math.round(n*1e6),[2.84,3.8,3.14,5.02,4.16,5.33,3.07][i]), label:date.slice(5).replace('-','/'),
      timestamp,date,tokens:Math.round(n*1e6),avgSpeedTps:[46,37,50,32,43,39,29][i],hitRate:[.78,.85,.93,.84,.88,.86,.82][i]}
  })
  const heatmap = Array.from({length:347},(_,i)=>{
    const tokens = Math.round(10000 * (i*37%23)**1.6 * (.88+.62*Math.sin(i/23)))
    return {date:iso(new Date(now-(353-i)*86400000)),tokens,requests:Math.round(tokens/7500),costUsd:tokens/450000,hitRate:tokens ? .77+.08*Math.sin(i/12)+.09*Math.sin(i*i*1.317)+.05*Math.cos(i*2.8) : 0}
  }).concat(trends)
  const speedSeries = Array.from({length:60},(_,i)=>({
    timestamp:now-(59-i)*2000,totalTps:i===59?87:Math.round(54+18*Math.sin(i/2)+14*Math.cos(i*.55)+9*Math.sin(i*1.9)),
    outputTps:0, activeStreams:3
  }))
  speedSeries.forEach((p,i) => {p.outputTps=speedSeries.slice(Math.max(i-4,0),i+1).reduce((n,r)=>n+r.totalTps,0)/Math.min(5,i+1)})
  window.demo = {
    generatedAt:now,sourceToday:iso(new Date(now)),sourceTimeZone:'Asia/Shanghai',sourceId:'local',range:'7d',agentFilter:'all',availableAgents:['codex','claude','gemini'],summary,bots,
    previousSummary:stats(10700000,30.28,3), ...grouped(bots), trends,speedSeries,heatmap,heatmapStart:heatmap[0].date,
    activeStreams:bots.slice(0,3).map(r=>({...r,state:'running',entityKind:'bot',entityName:r.name,entityId:r.id,turnTokens:1048})),
    tokenSources:[{id:'local',name:'Studio',kind:'local'},{id:'mac',name:'Mac mini',kind:'lan-http',endpoint:'http://192.0.2.11:19680/telemetry'}],
    breakdown:breakdown(summary),settings:{currency:'USD',language:'auto',refreshIntervalSec:2},machines:[],customMachines:[],
    fleet:{totalMachines:0,onlineMachines:0,avgCpuPercent:0,totalCpuCores:0,totalMemBytes:0,usedMemBytes:0,
      memPercent:0,totalNetRxBps:0,totalNetTxBps:0,pairedOnlyMachines:0}
  }
  window.focusFixture = (day) => {
    const bucket = heatmap.find(t=>t.date===day) || {tokens:0,costUsd:0}
    const focusSummary = stats(bucket.tokens,bucket.costUsd)
    const rows = bots.map((bot,i)=>{
      const share = [126,55,26,18,11,8,4,3,2,1][i]/254
      return {...bot,...stats(Math.round(bucket.tokens*share),bucket.costUsd*share,i),active:false,liveSpeedTps:0,
        lastActiveAt:new Date(day+'T16:00:00').getTime()-i*1400000}
    })
    return {focusSummary,bots:rows,...grouped(rows),breakdown:breakdown(focusSummary),sessions:rows.map((r,i)=>({
      ...r, entityName:r.name,entityKind:'bot',entityId:r.id,provider:r.agent,sessionId:'demo-'+day+'-'+r.name.toLowerCase(),
      firstActiveAt:r.lastActiveAt-1360000,tools:tools.slice(i%5,i%5+3)
    }))}
  }
}

function snapshot() {
  window.makeSnapshot = ({source, range, agent, focusDate}) => {
    const copy = structuredClone(window.demo)
    const data = { ...copy,sourceId:source,sourceName:copy.tokenSources.find(s=>s.id===source)?.name,range,agentFilter:agent,focusDate }
    if (focusDate) Object.assign(data, window.focusFixture(focusDate))
    if (range === 'today') data.summary.totalTokens = 1290000
    if (range === '30d') data.summary.totalTokens = 48900000
    return data
  }
}
module.exports = { demoData, snapshot }
