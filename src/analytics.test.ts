import { assert, test } from 'orca/testing'
import { TokenCollector, type TokenEventRecord } from './token-collector'

const date = (month: number, day: number, hour = 0) => new Date(2026, month - 1, day, hour).getTime()
const now = date(12, 1, 12)

function event(timestamp: number, changes: Partial<TokenEventRecord> = {}): TokenEventRecord {
  return {
    id: String(timestamp), sessionId: 'session-1', workspaceId: 'folder:demo',
    source: 'codex-jsonl', timestamp, durationMs: 1000, provider: 'codex', model: 'gpt-5',
    entityKind: 'bot', entityId: 'demo', entityName: 'Demo',
    inputTokens: 80, freshInputTokens: 60, cacheReadTokens: 20, cacheWriteTokens: 0,
    outputTokens: 20, reasoningTokens: 0, totalTokens: 100, requests: 1,
    costUsd: 0.125, outputEstimated: false, ...changes
  }
}

// Seed the normalized events directly, without reading a real machine's logs or changing its clock.
function fixture(events: TokenEventRecord[]) {
  const collector = new TokenCollector({ homeDir: '/nonexistent', orcaDataDir: '/nonexistent' })
  Object.assign(collector, { events })
  return collector
}

test('drilling into a day outside the overview range only changes detail data', () => {
  const collector = fixture([
    event(date(3, 2)),
    event(date(3, 3) - 1, { model: 'gpt-6' }),
    event(date(3, 3)),
    event(date(3, 2), { provider: 'claude', sessionId: 'other' }),
    event(now, { entityKind: 'project', entityId: 'other' })
  ])
  const view = collector.buildUsageView('7d', 'codex', '2026-03-02', now)
  assert.equal(view.focusDate, '2026-03-02')
  assert.equal(view.summary.totalTokens, 100)
  assert.equal(view.trends.reduce((sum, day) => sum + day.tokens, 0), 100)
  assert.ok(view.trends.some(d => d.tokens === 100 && d.date === '2026-12-01'))
  assert.equal(view.heatmapStart, '2026-03-02')
  assert.equal(view.heatmap.find(d => d.date === view.focusDate)?.tokens, 200)
  assert.equal(view.focusSummary?.totalTokens, 200)
  assert.equal(view.breakdown.billing.output, 40)
  assert.equal(view.bots[0].totalTokens, 200)
  assert.equal(view.projects.length, 0)
  assert.equal(view.models.length, 2)
  assert.equal(view.sessions.length, 1)
  assert.equal(view.sessions[0].workspaceId, 'folder:demo')
  assert.equal(view.sessions[0].totalTokens, 200)
  assert.equal(view.sessions[0].firstActiveAt, date(3, 2))
  assert.equal(view.sessions[0].lastActiveAt, date(3, 3) - 1)
  assert.equal(view.sessions[0].costUsd, 0.25)
  const invalid = collector.buildUsageView('all', 'all', '2026-02-30', now)
  assert.equal(invalid.focusDate, null)
  assert.equal(invalid.previousSummary, null)
  assert.deepEqual(invalid.sessions, [])
})

test('today compares yesterday to the same time, while alerts count a whole previous day across month end', () => {
  const collector = fixture([
    event(date(11, 30, 11)),
    event(date(11, 30, 18)),
    event(date(12, 1)),
    event(date(12, 1, 9), { entityKind: 'project' }),
    event(date(12, 1, 14))
  ])
  const today = collector.buildUsageView('today', 'all', undefined, now)
  assert.equal(today.summary.totalTokens, 200)
  assert.equal(today.previousSummary?.totalTokens, 100)
  assert.equal(today.previousSummary?.costUsd, 0.125)
  assert.deepEqual(collector.getAlertUsage(now), {
    dailyTokens: 200, dailyCostUsd: 0.25, monthlyTokens: 200, monthlyCostUsd: 0.25,
    bots: [{ id: 'demo', name: 'Demo', today: 100, yesterday: 200 }]
  })
})

test('rolling windows never overlap, and cache savings use each model’s read discount', () => {
  const collector = fixture([
    event(now - 48 * 3600000 - 1),
    event(now - 48 * 3600000),
    event(now - 24 * 3600000, {
      inputTokens: 1000000, freshInputTokens: 0, cacheReadTokens: 1000000, totalTokens: 1000020
    }),
    event(now, {
      provider: 'claude', model: 'claude-sonnet-4-5', inputTokens: 1005000, freshInputTokens: 0,
      cacheReadTokens: 1000000, cacheWriteTokens: 5000, totalTokens: 1005020
    })
  ])
  const view = collector.buildUsageView('24h', 'all', undefined, now)
  assert.equal(view.summary.requests, 2)
  assert.equal(view.previousSummary?.requests, 1)
  assert.equal(view.summary.cacheSavingsUsd, 4.5) // (2 - 0.2) + (3 - 0.3)
  assert.equal(view.summary.sessions, 2)
})

test('live speeds follow the selected engine, even in a shared project', async () => {
  const collector = fixture([])
  const stream = (provider: string, tps: number) => ({
    provider, sessionId: provider, model: 'demo', entityKind: 'project', entityId: 'shared',
    state: 'running', updatedAt: Date.now(), startedAt: Date.now() - 2000,
    liveSpeedTps: tps, liveOutputSpeedTps: tps, turnTokens: 10
  })
  const activeSessions = new Map([['codex:1', stream('codex', 12)], ['claude:2', stream('claude', 30)]])
  Object.assign(collector, {
    activeSessions, lastFullRefreshAt: Date.now(), sampleActiveJournalSessions: async () => {},
    sampleActiveCodexAndClaudeFiles: async () => {}, sampleHostRunningAgents: async () => {}
  })
  await collector.sampleLiveSpeed()
  const view = collector.buildUsageView('today', 'claude')
  assert.equal(view.summary.liveSpeedTps, 30)
  assert.equal(view.speedSeries.at(-1)?.totalTps, 30)
  assert.equal(view.activeStreams[0].liveSpeedTps, 30)
  assert.equal(collector.getSpeedSeries('all').at(-1)?.totalTps, 42)
  assert.equal(collector.getSpeedSeries('gemini').at(-1)?.totalTps, 0)
  activeSessions.delete('claude:2')
  await collector.sampleLiveSpeed()
  assert.deepEqual(collector.getSpeedSeries('claude').map(s => s.totalTps), [30, 0])
  assert.equal(collector.getSpeedSeries('claude').at(-1)?.outputTps, 15)
})

test('model speeds aggregate concurrent streams before grouping by bot and clear independently between snapshots', () => {
  const collector = fixture([
    event(now, { model: 'a' }),
    event(now, { model: 'b' }),
    event(now, { provider: 'claude', model: 'a' })
  ])
  const stream = (provider: string, model: string, tps: number) => ({
    provider, model, entityKind: 'bot', entityId: 'demo', state: 'running',
    startedAt: now - 1000, updatedAt: now, turnTokens: 20,
    liveSpeedTps: tps, liveOutputSpeedTps: tps
  })
  const activeSessions = new Map([
    ['codex:1', stream('codex', 'a', 20.04)],
    ['codex:2', stream('codex', 'a', 10.04)],
    ['codex:3', stream('codex', 'b', 14)],
    ['claude:4', stream('claude', 'a', 22)],
    ['journal:1', stream('codex', 'a', 87)]
  ])
  Object.assign(collector, { activeSessions })
  const tick = () => collector.buildLiveView('today', 'all', null, now)
  const expected = [
    { provider: 'codex', model: 'a', liveSpeedTps: 30.1 },
    { provider: 'codex', model: 'b', liveSpeedTps: 14 },
    { provider: 'claude', model: 'a', liveSpeedTps: 22 }
  ]
  assert.deepEqual(tick().models, expected)
  const full = collector.buildUsageView('today', 'all', null, now)
  assert.deepEqual(full.models.map(({ provider, model, liveSpeedTps }) => ({ provider, model, liveSpeedTps })), expected)
  assert.deepEqual(collector.buildLiveView('today', 'codex', null, now).models, expected.slice(0, 2))
  assert.deepEqual(collector.buildLiveView('today', 'all', '2026-11-30', now).models, [])
  activeSessions.delete('codex:3')
  assert.deepEqual(tick().models, [expected[0], expected[2]])
  activeSessions.clear()
  assert.deepEqual(tick().models, [])
})

test('live counters honor separate drilldowns and expire at rolling, future-record and local midnight boundaries', () => {
  const collector = fixture([
    event(now - 24 * 3600000),
    event(date(12, 1, 1)),
    event(date(12, 1, 3)),
    event(now + 1000, { provider: 'claude', sessionId: 'other' })
  ])
  const today = collector.buildLiveView('today', 'all', null, now)
  assert.equal(today.summary.totalTokens, 200)
  const yesterday = collector.buildLiveView('today', 'all', '2026-11-30', now)
  assert.equal(yesterday.summary.totalTokens, 200)
  assert.equal(yesterday.bots[0].totalTokens, 100)
  assert.equal(collector.buildLiveView('24h', 'all', null, now).summary.totalTokens, 300)
  assert.equal(collector.buildLiveView('24h', 'all', null, now + 1).summary.totalTokens, 200)
  assert.equal(collector.getAlertUsage(now).dailyTokens, 200)
  assert.equal(collector.getAlertUsage(now + 1000).dailyTokens, 300)
  assert.equal(collector.buildLiveView('today', 'all', null, now + 1000).summary.totalTokens, 300)
  assert.equal(collector.buildLiveView('today', 'codex', null, now + 1000).summary.totalTokens, 200)
  const midnight = date(12, 2)
  assert.equal(collector.getAlertUsage(midnight).dailyTokens, 0)
  assert.equal(collector.buildLiveView('today', 'all', null, midnight).summary.totalTokens, 0)
})

test('53-week heatmap starts on Monday and retains a record at the exact boundary', () => {
  // Tuesday 2026-12-01 falls in the 53rd week starting from Monday 2025-12-01.
  const monday = new Date(2025, 11, 1).getTime()
  const collector = fixture([event(monday - 1), event(monday), event(now)])
  const view = collector.buildUsageView('all', 'all', null, now)
  assert.equal(view.heatmapStart, '2025-12-01')
  assert.deepEqual(view.heatmap.map(d => d.date), ['2025-12-01', '2026-12-01'])
  assert.equal(view.summary.totalTokens, 300)
})

test('a peer reports its own calendar day and time zone across midnight, even when its viewer is a day behind', () => {
  const instant = Date.parse('2026-11-30T16:01:00Z')
  const collector = fixture([event(instant - 120000), event(instant)])
  const original = process.env.TZ
  try {
    // Only the isolated test process changes zone. Both snapshots use identical timestamps.
    process.env.TZ = 'Asia/Shanghai'
    const peer = collector.buildUsageView('today', 'all', '2026-12-01', instant)
    process.env.TZ = 'America/Los_Angeles'
    const viewer = collector.buildUsageView('today', 'all', '2026-11-30', instant)
    assert.equal(peer.sourceToday, '2026-12-01')
    assert.equal(peer.sourceTimeZone, 'Asia/Shanghai')
    assert.equal(peer.summary.totalTokens, 100)
    assert.equal(peer.focusSummary?.totalTokens, 100)
    assert.equal(peer.heatmap.at(-1)?.date, peer.sourceToday)
    assert.equal(peer.trends.at(-1)?.date, peer.sourceToday)
    assert.equal(viewer.sourceToday, '2026-11-30')
    assert.equal(viewer.sourceTimeZone, 'America/Los_Angeles')
    assert.equal(viewer.summary.totalTokens, 200)
    assert.equal(viewer.focusSummary?.totalTokens, 200)
    const time = new Intl.DateTimeFormat('en-GB', { timeZone: peer.sourceTimeZone, hour: '2-digit', minute: '2-digit' })
    assert.equal(time.format(peer.sessions[0].firstActiveAt), '00:01')
  } finally {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  }
})

test('cost drivers use the same windows as the headline, partition by entity, and compare calendar days by clock time', () => {
  const t = date(12,1,12)
  const c = fixture([
    event(date(11,29,16),{costUsd:8}),
    event(date(11,30,8),{costUsd:2}),
    event(date(11,30,14),{costUsd:5}),
    event(date(12,1,7),{costUsd:3}),
    event(date(12,1,8),{costUsd:4,entityId:'p',entityKind:'project',entityName:'Repo'}),
    event(t,{costUsd:1,provider:'claude',model:'same-name'}),
    event(t+1,{costUsd:600})
  ])
  const today = c.buildUsageView('today','all',null,t)
  assert.equal(today.costComparison?.currentCostUsd,8)
  assert.equal(today.costComparison?.previousCostUsd,2)
  assert.equal(today.costComparison?.bots[0].current,4)
  assert.equal(today.costComparison?.projects[0].previous,0)
  assert.equal(today.costComparison?.models.length,2)
  assert.equal(today.previousSummary?.costUsd,today.costComparison?.previousCostUsd)
  assert.equal(c.buildUsageView('today','codex',null,t).costComparison?.currentCostUsd,7)
  assert.equal(c.buildUsageView('all','all',null,t).costComparison,null)
  const yesterday = c.buildUsageView('all','codex','2026-11-30',t)
  assert.equal(yesterday.costComparison?.previousCostUsd,8)
  assert.equal(yesterday.costComparison?.currentCostUsd,7)
  assert.equal(yesterday.focusSummary?.costUsd,yesterday.costComparison?.currentCostUsd)
  assert.equal(c.buildUsageView('all','all','2026-12-01',t).costComparison?.previousCostUsd,2)
})

test('cost drivers are bounded in both directions without cutting the total', () => {
  const c = fixture(Array.from({length:16},(_,i) => event(i<8 ? now-3600_000 : date(11,30,2),
    {entityId:'bot'+i,entityName:'same',costUsd:i+1})))
  const data=c.buildUsageView('today','all',null,now).costComparison!
  assert.equal(data.bots.length,10)
  assert.equal(data.currentCostUsd,36)
  assert.equal(data.previousCostUsd,100)
  assert.equal(data.bots[0].id,'bot7')
  assert.equal(data.bots[5].id,'bot15')
})
