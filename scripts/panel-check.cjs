// Browser regressions for the actual HTML, CSS and panel logic, with no host permissions.
const assert = require('node:assert/strict')

module.exports = async (browser, panel) => {
  const {page, errors} = await panel(browser, 'zh-CN', 'dark', 360, 800)
  const $ = selector => page.locator(selector)
  const last = name => page.evaluate(n => window.calls.filter(c => c.name === 'monitor.' + n).at(-1)?.args, name)
  const activeText = async selector => (await $(selector).innerText()).trim()
  const ready = () => $('#refreshBtn:not(.is-spinning)').waitFor()
  assert.ok((await $('.rank-row').nth(3).boundingBox()).y < 740)
  await page.selectOption('#sortSelect','cost')
  assert.match(await $('.rank-row').first().innerText(), /\$8\.40/)
  await page.click('[data-tab=models]')
  await page.selectOption('#sortSelect','speed')
  await page.evaluate(() => {
    window.listeners['monitor.tick']({...window.demo, modelLive:[{provider:'claude',model:'claude-haiku-4-5',liveSpeedTps:22}]})
  })
  assert.match(await $('.rank-row').first().innerText(), /claude-haiku-4-5/)
  await page.click('[data-tab=bots]')
  await page.click('#toolsToggle')
  await page.fill('#searchInput','Orion')
  await page.selectOption('#sortSelect','tokens')
  assert.equal(await activeText('.rank-tok-pct'), '31%')
  await page.click('#exportBtn')
  assert.equal((await last('exportCsv')).search,'Orion')
  await page.click('#toolsToggle')
  await page.click('[data-chart=live]')
  await page.click('[data-metric-btn=cost]')
  assert.ok(await $('[data-chart=trend].is-active').count())
  assert.match(await activeText('#chartMeta'), /\$/)
  await page.click('[data-metric-btn=speed]')
  await page.click('[data-chart=heatmap]')
  assert.equal(await $('.metric-btn.is-selected').getAttribute('data-metric-btn'),'tokens')
  assert.ok(await $('.heat-cell').count() > 360)
  assert.ok(await $('.heat-cell[aria-disabled=true]').count() > 0)
  await $('.heat-cell[role=button]').last().click()
  await $('#focusDay').waitFor()
  await page.click('[data-tab=sessions]')
  await $('.session-row').first().click()
  await page.click('[data-session-id]')
  assert.match((await last('openWorkspace')).sessionId,/demo-/)
  await page.click('#exportBtn')
  assert.equal((await last('exportCsv')).kind,'sessions')
  await page.click('#clearFocus')
  await ready()
  assert.equal(await $('[data-tab=sessions]').isVisible(),false)
  await page.click('[data-chart=trend]')
  await page.evaluate(()=> {window.delay=300})
  for (const r of ['today','30d']) {
    await page.click('#filterToggle')
    await page.click('[data-range="'+r+'"]')
  }
  await ready()
  assert.equal(await activeText('#heroTokens'), '48.90M')
  await page.evaluate(()=> {
    window.delay=0
    const foreign={ ...window.demo, summary: { ...window.demo.summary,liveSpeedTps:444 } }
    window.listeners['monitor.tick'](foreign)
    window.listeners['monitor.snapshot'](foreign)
  })
  await ready()
  assert.equal(await activeText('#heroTokens'),'48.90M')
  assert.equal(await activeText('#heroSpeed'),'87 tok/s')
  await page.click('#filterToggle')
  await page.selectOption('#agentSelect','claude')
  await ready()
  await page.click('[data-tab=projects]')
  await page.click('#wideBtn')
  const wide = await last('openWideDashboard')
  assert.deepEqual([wide.range,wide.tab,wide.agent],['30d','projects','claude'])
  await page.evaluate(require('./machine-gallery.cjs').machineFixture)
  await page.evaluate(() => {
    window.showDemoFleet(4)
    const [, server, , peer] = window.demo.machines
    Object.assign(server, {kind:'environment', status:'degraded', probeMode:'orca-env'})
    Object.assign(peer, {kind:'paired', status:'paired-only', probeMode:'none', probeTarget:null})
    Object.assign(window.demo.fleet, {onlineMachines:3, fullMetricsMachines:2, pairedOnlyMachines:1})
    Object.assign(window.demo.settings, {
      enablePeerTelemetryServer:true, peerTelemetryReady:true, peerTelemetryPort:19680, peerTelemetryToken:'manual-only'
    })
    const viewer = {id:'viewer', name:'Windows <pc>', code:'1234 5678 9ABC'}
    const candidate = {name:'Mac <img src=x>', target:'http://192.0.2.22:19680', linkedDeviceId:server.id}
    const local = {openUntil:0, pending:[], approved:[]}
    const request = window.orca.plugin.request
    window.orca.plugin.request = async (name, args) => {
      if (name !== 'monitor.lanPairing') return request(name, args)
      window.calls.push({name, args})
      switch (args.action) {
        case 'open': local.openUntil = Date.now() + 120000; break
        case 'state': if (local.openUntil) local.pending = [viewer]; break
        case 'approve': Object.assign(local, {openUntil:0, pending:[], approved:[viewer]}); break
        case 'revoke': local.approved = []; break
        case 'find': return {...local, candidates:[candidate]}
        case 'connect': return {...local, status:'waiting', code:viewer.code}
        case 'poll':
          window.demo.customMachines.push({id:'signed', mode:'http', signed:true, ...candidate})
          Object.assign(server, {customConfigId:'signed', probeMode:'http', status:'online', probeTarget:candidate.target})
          return {...local, status:'connected'}
      }
      return local
    }
  })
  await page.click('[data-view=machines]')
  // The user enabled remote probes after the panel's previous snapshot.
  await page.click('#probeNowBtn')
  await $('#probeNowBtn:enabled').waitFor()
  assert.match(await activeText('#fleetCoresSub'), /· 2 已配对$/)
  // Host and viewer pairing controls share the narrow sidebar. Never contact the network.
  const lan = action => $('#lanPairing [data-lan="' + action + '"]')
  const fits = () => $('#lanPairing').evaluate(el => el.scrollWidth <= el.clientWidth + 1)
  await lan('open').click()
  await page.clock.fastForward(2100)
  await lan('approve').waitFor()
  assert.equal(await activeText('#lanPairing .lan-code'), '1234 5678 9ABC')
  assert.match(await activeText('#lanPairing'), /Windows <pc>/)
  assert.ok(await fits())
  await lan('approve').click()
  assert.deepEqual(await last('lanPairing'), {action:'approve', id:'viewer'})
  await lan('revoke').click()
  assert.deepEqual(await last('lanPairing'), {action:'revoke', id:'viewer'})
  assert.equal(await lan('revoke').count(), 0)
  await page.click('#addMachineBtn')
  await page.selectOption('#mfMode', 'http')
  await page.fill('#mfTarget', 'http://192.0.2.33:19680')
  await page.click('#pairMachineBtn')
  assert.deepEqual(await last('lanPairing'), {action:'connect', target:'http://192.0.2.33:19680'})
  await lan('cancel').click()
  assert.equal(await $('#lanPairing .lan-code').count(), 0)
  await page.click('#cancelMachineFormBtn')
  await lan('find').click()
  assert.match(await activeText('#lanPairing'), /Mac <img src=x>/)
  assert.equal(await $('#lanPairing img').count(), 0)
  await $('[data-connect-lan=build]').click()
  assert.deepEqual(await last('lanPairing'), {action:'find', linkedDeviceId:'build'})
  await lan('connect').click()
  assert.deepEqual(await last('lanPairing'), {action:'connect', target:'http://192.0.2.22:19680', linkedDeviceId:'build'})
  assert.equal(await activeText('#lanPairing .lan-code'), '1234 5678 9ABC')
  assert.ok(await fits())
  await page.clock.fastForward(2100)
  await $('[data-delete-custom=signed]').waitFor()
  assert.equal(await $('[data-bind-machine=build]').count(), 0)
  assert.equal(await $('[data-bind-machine=lab]').count(), 1)
  await $('[data-machine-test=build]').click()
  assert.deepEqual(await last('testMachine'), {mode:'http', target:'http://192.0.2.22:19680', signed:true})
  await page.evaluate(() => { window.testResult = {ok:false, code:'unauthorized'} })
  await $('[data-machine-test=build]').click()
  assert.match(await activeText('[data-machine-id=build] .machine-feedback'), /重新配对/)
  await page.click('#exportBtn')
  assert.deepEqual(await last('exportCsv'),{kind:'machines'})

  // Auto-discovered entries have a reversible action, separate from deleting a saved probe.
  await page.evaluate(() => {
    const {demo} = window
    const peer = demo.machines.find(m => m.kind === 'paired')
    const all = demo.machines.concat(
      {...peer, id:'ssh-mm', name:'mm', kind:'ssh', status:'offline', probeMode:'ssh', probeTarget:'mm'},
      {...peer, id:'env:mini', name:'MacMini <img src=x>', kind:'environment', status:'degraded', probeMode:'orca-env'},
      {...peer, id:'wsl:linux', name:'Linux', kind:'wsl', status:'offline', probeMode:'wsl'}
    )
    const hidden = new Set()
    const update = () => {
      demo.machines = all.filter(m => !hidden.has(m.id))
      demo.hiddenMachines = all.filter(m => hidden.has(m.id)).map(({id,name,kind}) => ({id,name,kind}))
      demo.fleet.totalMachines = demo.machines.length
      demo.fleet.onlineMachines = demo.machines.filter(m => ['online','degraded'].includes(m.status)).length
    }
    update()
    const request = window.orca.plugin.request
    window.orca.plugin.request = async (name, args) => {
      if (name !== 'monitor.setMachineHidden') return request(name, args)
      window.calls.push({name, args})
      if (args.hidden) hidden.add(args.id)
      else hidden.delete(args.id)
      update()
      return {ok:true}
    }
  })
  await page.click('#refreshBtn')
  await ready()
  assert.equal(await $('#hiddenMachines').isVisible(), false)
  assert.deepEqual(await $('[data-hide-machine]').evaluateAll(nodes => nodes.map(n => n.dataset.hideMachine).sort()),
    ['ci', 'env:mini', 'ssh-mm', 'wsl:linux'])
  await page.click('[data-machine-layout=cards]')
  await page.click('[data-hide-machine="ssh-mm"]')
  assert.deepEqual(await last('setMachineHidden'), {id:'ssh-mm', hidden:true})
  assert.equal(await $('[data-machine-id="ssh-mm"]').count(), 0)
  await page.click('[data-machine-layout=list]')
  await page.click('[data-connect-lan="env:mini"]')
  await lan('connect').waitFor()
  await page.click('[data-hide-machine="env:mini"]')
  assert.deepEqual(await last('setMachineHidden'), {id:'env:mini', hidden:true})
  assert.equal(await lan('connect').count(), 0)
  await page.click('#probeNowBtn')
  await $('#probeNowBtn:enabled').waitFor()
  assert.equal(await $('[data-machine-id="ssh-mm"], [data-machine-id="env:mini"]').count(), 0)
  assert.equal(await activeText('#fleetOnline'), '3 / 5')
  assert.match(await activeText('#fleetCoresSub'), /· 2 已配对$/)
  if (!await $('#hiddenMachines[open]').count()) await page.click('#hiddenMachines summary')
  assert.equal(await $('[data-restore-machine]').count(), 2)
  assert.match(await activeText('#hiddenMachines'), /MacMini <img src=x>/)
  assert.equal(await $('#hiddenMachines img').count(), 0)
  assert.ok(await $('#hiddenMachines').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await page.click('[data-restore-machine="env:mini"]')
  assert.deepEqual(await last('setMachineHidden'), {id:'env:mini', hidden:false})
  assert.equal(await $('[data-machine-id="env:mini"]').count(), 1)
  assert.equal(await $('[data-machine-id="ssh-mm"]').count(), 0)
  await page.click('[data-restore-machine="ssh-mm"]')
  assert.equal(await $('[data-machine-id="ssh-mm"]').count(), 1)
  assert.equal(await $('#hiddenMachines').isVisible(), false)
  assert.equal(await last('deleteCustomMachine'), undefined)
  // A change made in the other panel must also arrive through the live tick.
  await page.evaluate(async () => {
    const query = window.calls.findLast(c => c.name === 'monitor.getSnapshot').args
    await window.orca.plugin.request('monitor.setMachineHidden', {id:'ci', hidden:true})
    window.listeners['monitor.tick'](window.makeSnapshot(query))
  })
  assert.equal(await $('[data-machine-id=ci]').count(), 0)
  assert.equal(await $('#hiddenMachines').isVisible(), true)
  await page.click('[data-view=tokens]')
  await page.reload()
  await $('.rank-row').first().waitFor()
  assert.equal(await $('[data-range].is-active').getAttribute('data-range'),'30d')
  assert.equal(await $('[data-tab].is-active').getAttribute('data-tab'),'projects')
  // Hourly charts have multiple points per date. Keep the exact selected hour.
  await page.evaluate(() => {
    window.demo.trends.forEach((point, i) => {
      point.date = '2026-12-15'
      point.timestamp = Date.now() - (6-i)*3600000
      point.label = (11 + i) + ':00'
    })
  })
  await page.click('#filterToggle')
  await page.click('[data-range=today]')
  await ready()
  const hit = await $('#chartHit').boundingBox()
  await $('#chartHit').click({position:{x:hit.width * .8,y:8}})
  await ready()
  await page.mouse.move(0,0)
  assert.match(await $('#chartHit').getAttribute('aria-label'), /16:00/)
  await $('#chartHit').focus()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await ready()
  assert.match(await $('#chartHit').getAttribute('aria-label'), /15:00/)
  assert.equal(await activeText('#focusDay'), '2026-12-15')
  await page.keyboard.press('Escape')
  await ready()
  await page.click('#filterToggle')
  await page.click('[data-range="30d"]')
  await ready()
  await page.click('#filterToggle')
  await page.selectOption('#sourceSelect','mac')
  await ready()
  assert.match(await activeText('#filterSummary'), /Mac mini/)
  await page.evaluate(()=> {
    const current = window.makeSnapshot({source:'mac',range:'30d',agent:'all'})
    window.listeners['monitor.tick']({...current,sourceError:'peer_unreachable:timeout'})
  })
  await $('#syncError').waitFor()
  assert.equal(await activeText('#heroSpeed'),'—')
  assert.equal(await $('#exportBtn').isDisabled(),true)
  await page.evaluate(() => window.listeners['monitor.snapshot']({
    ...window.makeSnapshot({source:'mac',range:'30d',agent:'all'}),
    sourceError:'peer_unreachable:timeout', bots:[], projects:[], summary:{totalTokens:0}
  }))
  assert.equal(await activeText('#heroTokens'),'48.90M')
  assert.equal(await $(".rank-row").count(), 7)
  await page.click('#remoteRetryBtn')
  await ready()
  assert.equal(await activeText('#heroSpeed'),'87 tok/s')
  await page.evaluate(() => {
    window.demo.sourceToday = '2026-12-16'
    window.demo.sourceTimeZone = 'Pacific/Auckland'
  })
  await page.click('#refreshBtn')
  await ready()
  await page.click('[data-chart=heatmap]')
  const latest = $('.heat-cell[role=button]').last()
  assert.equal(await latest.getAttribute('data-date'), '2026-12-16')
  await latest.click()
  await ready()
  assert.equal(await activeText('#focusDay'), '2026-12-16 · Pacific/Auckland')
  assert.deepEqual(errors,[])
  await page.close()

  const {page:wideTab, errors:wideErrors} = await panel(browser, 'en', 'dark')
  await wideTab.goto(wideTab.url() + '&token=demo&lang=en&tab=bots&sort=tokens')
  // Exercise the isolated panel independently of the worker's avatar filter.
  await wideTab.waitForSelector('.rank-row')
  await wideTab.evaluate(() => {
    const request = window.orca.plugin.request
    window.orca.plugin.request = async (name, input) => name === 'monitor.getBotAvatars'
      ? { avatars: {
          'bot-0': document.createElement('canvas').toDataURL('image/png'),
          'bot-1': 'data:image/png;base64,AAAA" title="extra',
          'bot-2': 'data:image/svg+xml;base64,AAAA',
          'bot-3': 17,
          'bot-4': 'data:image/png;base64,A==A'
        } }
      : request(name, input)
  })
  await wideTab.click('#refreshBtn')
  await wideTab.waitForSelector('#refreshBtn:not(.is-spinning)')
  await wideTab.waitForSelector('.stream-avatar', {state:'attached'})
  for (const selector of ['.stream-avatar', '.avatar-img']) {
    const images = wideTab.locator(selector)
    assert.equal(await images.count(), 1)
    assert.match(await images.first().getAttribute('src'), /^data:image\/png;base64,/)
    await images.first().evaluate(img => img.decode())
  }
  assert.equal(await wideTab.locator('img[title="extra"]').count(), 0)
  await wideTab.selectOption('#sortSelect','speed')
  assert.equal(await wideTab.locator('.rank-speed-col').nth(3).innerText(), 'Idle')
  await wideTab.click('[data-layout=grid]')
  assert.match(await wideTab.locator('.bento-foot').nth(3).innerText(), /Idle/)
  await wideTab.click('[data-layout=table]')
  await wideTab.click('[data-tab=projects]')
  await wideTab.selectOption('#sortSelect','cost')
  await wideTab.reload()
  await wideTab.waitForSelector('.rank-surface[data-sort=cost]')
  assert.equal(await wideTab.locator('[data-tab].is-active').getAttribute('data-tab'),'projects')
  assert.equal(new URL(wideTab.url()).searchParams.get('token'),'demo')
  await wideTab.click('#peakJump')
  await wideTab.waitForSelector('.session-row')
  assert.equal(await wideTab.locator('#focusDay').innerText(), '2026-12-14')
  await wideTab.reload()
  await wideTab.waitForSelector('.session-row')
  assert.equal(await wideTab.locator('#focusDay').innerText(), '2026-12-14')
  await wideTab.click('#clearFocus')
  await wideTab.waitForSelector('.rank-row')
  assert.equal(new URL(wideTab.url()).searchParams.has('focusDate'), false)
  assert.deepEqual(wideErrors, [])
  await wideTab.close()

  for (const [i, lang] of ['zh-CN','de','es','fr','ko','ja','zh-TW','en'].entries()) {
    const width = [320,360,380,420,540,680,980,1440][i]
    const {page:p, errors:problems} = await panel(browser,lang,i%2?'dark':'light',width,900)
    assert.equal(await p.locator('.brand-title').innerText(), width <= 540 ? 'Pulse Monitor' : 'Pulse Monitor for Orca')
    assert.ok(await p.locator('#liveBadgeText').evaluate(el => el.scrollWidth <= el.clientWidth + 1), lang)
    if (width > 800) {
      const wasDark = await p.locator('html.dark').count()
      await p.click('#themeToggleBtn')
      assert.equal(await p.locator('html.dark').count(), 1 - wasDark)
    }
    await p.click('#heroExpandBtn')
    if (width <= 540) await p.click('#compositionToggle')
    await p.click('[data-comp-mode=tools]')
    const hit = await p.locator('#chartHit').boundingBox()
    await p.locator("#chartHit").click({position: {x:hit.width*5/6,y:10}})
    await p.locator('#focusDay').waitFor()
    assert.equal(await p.locator('#focusDay').innerText(), '2026-12-14')
    await p.click('[data-tab=sessions]')
    await p.locator('.session-row').first().click()
    const overflow = await p.evaluate(() => Array.from(document.querySelectorAll('.topbar,.main-scroll,#tokensView,.section-toolbar,.breakdown-head,.hero-grid,.session-row,.comp-head'))
      .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.scrollWidth-el.clientWidth]))
    assert.deepEqual(overflow,[],lang)
    assert.deepEqual(problems,[],lang)
    await p.close()
  }
  console.log('Panel checks passed · filters, independent ticks, LAN pairing, machine visibility, export, recovery, drilldown, preferences, eight locales')
}
