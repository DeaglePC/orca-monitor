// Native page and quick sidebar. The classic panel and optional loopback
// dashboard share collection, machine controls and the usage visualizations.
window.createPulseMonitor = function createPulseMonitor(api) {
  'use strict';
  const {
    $, state, bridge, t, getLang, fmtTokens, fmtInt, fmtPct, fmtMoney, fmtSpeed, fmtRelative, fmtBytesRate,
    escHtml: esc, renderBotAvatarHtml: avatar, renderProjectGlyphHtml,
    triggerLabel, machineHealth, machineText, machineKindLabel, readPref, writePref, flushPrefs,
    copyToClipboard, showToast, renderBreakdown, renderMachines, switchToView, bindBreakdownEvents,
    renderBudgets
  } = api;
  const main = document.querySelector('.main-scroll');
  const snap = () => state.snapshot;
  const pending = () => snap()?.loadingHistory === true;
  const money = n => pending() ? '—' : fmtMoney(n);
  const sum = (rows, key) => rows.reduce((n, r) => n + (Number(r[key]) || 0), 0);
  const taskKey = row => JSON.stringify([row.botId, row.id]);
  const pinKey = bot => JSON.stringify([state.source, bot.id]);
  const activeTime = bot => Math.max(bot.lastActiveAt || 0, bot.signal?.lastActivityAt || 0);
  const numRuns = task => task.counts ? Object.values(task.counts).reduce((s,n) => s+n,0) : null;
  const attributed = task => task.attributed.scheduled + task.attributed.manual + task.attributed.other;
  const lastRun = task => task.recent[0]?.time || task.lastActiveAt || 0;
  const pressed = selected => `aria-pressed="${selected}"`;
  const btn = (action,label,id = '',cls = 'pill-btn') =>
    `<button type="button" class="${cls}" data-pm="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
  const label = (text, cls = '') => `<span class="pm-cut ${cls}" title="${esc(text)}">${esc(text)}</span>`;
  const stat = (name,value,extra = '',hint = '') =>
    `<div class="pm-stat"${hint ? ` title="${esc(hint)}" aria-description="${esc(hint)}" tabindex="0"` : ''}><span>${esc(name)}</span><strong class="mono">${esc(value)}</strong>${extra}</div>`;
  const fact = (name,value,detail='') =>
    `<div class="pm-fact"><span>${esc(name)}</span><strong title="${esc(detail || value)}">${esc(value)}</strong></div>`;
  const section = (title, html, action='') =>
    `<section class="pm-block"><div class="pm-block-head"><h3>${esc(title)}</h3>${action}</div>${html}</section>`;
  const empty = msg => `<div class="pm-empty">${esc(msg)}</div>`;
  const safeState = new Set(['unknown','waiting','running','paused','idle','failed','completed','skipped','cancelled','pending','disabled','enabled','unavailable']);
  function badge(key, caption) {
    const status = safeState.has(key) ? key : 'unknown';
    return `<span class="pm-status pm-${status}"><i></i>${esc(caption || t('pm_'+status))}</span>`;
  }
  function time(value, short = false) {
    if (!value || !Number.isFinite(value)) return '—';
    const options = {hour:'2-digit',minute:'2-digit',hourCycle:'h23'};
    if (!short) Object.assign(options,{month:'short', day:'numeric'});
    try { return new Date(value).toLocaleString(getLang(), {...options, timeZone:snap().sourceTimeZone || undefined}); }
    catch { return new Date(value).toLocaleString(getLang(), options); }
  }
  function dayOf(value) {
    if (!value) return null;
    const opts = {year:'numeric',month:'2-digit',day:'2-digit'};
    let parts;
    try { parts = new Intl.DateTimeFormat('en-CA', {...opts,timeZone:snap().sourceTimeZone || undefined}).formatToParts(value); }
    catch { parts = new Intl.DateTimeFormat('en-CA',opts).formatToParts(value); }
    return ['year','month','day'].map(k => parts.find(p => p.type === k).value).join('-');
  }
  // A live refresh should preserve keyboard focus, scroll, and any text the
  // user is selecting. Never recreate the input or sort controls on a tick.
  const rendered = new WeakMap();
  function replace(el, html) {
    if (rendered.get(el) === html) return;
    const selection = window.getSelection();
    if (!selection?.isCollapsed && el.contains(selection?.anchorNode)) return;
    const current = document.activeElement;
    const key = el.contains(current) ? current.dataset.pm : null;
    const id = current?.dataset.id;
    const top = el.scrollTop;
    el.innerHTML = html;
    rendered.set(el, html);
    el.scrollTop = top;
    if (key) [...el.querySelectorAll('[data-pm]')].find(b => b.dataset.pm === key && b.dataset.id === id)?.focus({preventScroll:true});
  }
  let visible = [];
  let pins = new Set();
  let restoring = false;
  let position = null;
  let lastSelected = '';
  const watch = () => state.view === 'bots' || state.view === 'automations';
  const viewKey = name => state.view + '.' + name;
  const get = (name,fallback='') => readPref(viewKey(name),fallback);
  const set = (name,value) => writePref(viewKey(name),value);
  const scrollAreas = () => ({main, list:$('monitorList'), detail:$('monitorDetail'),
    machines:$('machinePicker'), sessions:$('pmSessionIndex')});
  function savePosition() {
    if (restoring || position) return;
    for (const [key, el] of Object.entries(scrollAreas())) {
      if (el?.clientHeight) set('scroll.'+key, Math.round(el.scrollTop));
    }
  }
  function recall(view, reset = false) {
    position = {};
    for (const key in scrollAreas()) {
      position[key] = reset ? 0 : readPref(view + '.scroll.' + key,0);
    }
  }
  function switchPosition(view, reset) {
    savePosition();
    recall(view, reset);
  }
  function restorePosition() {
    if (!position) return;
    restoring = true;
    for (const [key, el] of Object.entries(scrollAreas())) {
      if (el?.clientHeight) el.scrollTop = position[key] || 0;
    }
    position = null;
    // New links and restored selections can be outside the visible viewport.
    for (const element of [$('monitorList'), $('machinePicker'), $('pmSessionIndex')]) {
      if (!element?.clientHeight) continue;
      const selected = element.querySelector('[aria-pressed=true]');
      if (!selected) continue;
      const box = element.getBoundingClientRect(), item = selected.getBoundingClientRect();
      if (item.top < box.top || item.bottom > box.bottom) element.scrollTop += item.top - box.top - box.height/3;
    }
    restoring = false;
  }
  async function persist() {
    savePosition();
    await flushPrefs();
  }
  function resetDay(keepDrill = false) {
    writePref('sessionKey','');
    if (!keepDrill) {
      writePref('drill',null);
      writePref('weekEnd','');
    }
    writePref('tokens.scroll.sessions',0);
  }
  function resetScope() {
    if (watch()) {
      set('selected','');
      $('monitorList').scrollTop = 0;
    }
  }
  function target(view, id = '', filter = 'all') {
    writePref(view+'.selected',id);
    writePref(view+'.query','');
    writePref(view+'.filter',filter);
    writePref(view+'.scroll.list',0);
    writePref(view+'.scroll.detail',0);
    lastSelected = '';
  }
  function init(launch) {
    const stored = readPref('pins',[]);
    pins = new Set(Array.isArray(stored) ? stored.filter(p => typeof p === 'string') : []);
    if (launch?.view === 'machines' && launch.machineId) writePref('machineId',launch.machineId);
    if (launch?.view === 'bots') target('bots',launch.botId,launch.filter);
    if (launch?.view === 'automations') target('automations',launch.taskId ? taskKey({botId:launch.botId, id:launch.taskId}) : '',launch.filter);
    if (launch?.sessionKey) writePref('sessionKey',launch.sessionKey);
    recall(state.view, !!launch?.view);
  }
  main.addEventListener('scroll',() => {
    if (document.body.classList.contains('is-page')) savePosition();
  }, {capture:true,passive:true});

  async function openPage(opts) {
    if ($('wideBtn').disabled) return;
    $('wideBtn').disabled = true;
    try {
      const res = await bridge.request('monitor.openPage',opts);
      if (!res?.ok) showToast(t('pageHelp'),5500);
    } catch { showToast(t('pageHelp'),5500); }
    finally { $('wideBtn').disabled = false; }
  }

  function botState(bot) {
    if (state.stale) return 'unknown';
    if (bot.signal?.state) return bot.signal.state;
    if (bot.paused) return 'paused';
    if (bot.active || bot.liveSpeedTps > 0) return 'running';
    return state.source === 'local' && state.agent === 'all' ? 'idle' : 'unknown';
  }
  function taskState(task) {
    if (state.stale) return 'unknown';
    if (task.enabled === false) return 'disabled';
    if (task.counts?.running) return 'running';
    if (task.counts?.pending) return 'pending';
    return task.recent[0]?.state || (task.enabled ? 'enabled' : 'unavailable');
  }
  // Ranking, search and badges all ask the same ownership question. Index a
  // new snapshot once instead of filtering every task on every comparison.
  let indexedTasks;
  const tasksByBot = new Map();
  function owned(bot) {
    if (indexedTasks !== snap().tasks) {
      indexedTasks = snap().tasks;
      tasksByBot.clear();
      for (const task of indexedTasks || []) {
        if (!tasksByBot.has(task.botId)) tasksByBot.set(task.botId,[]);
        tasksByBot.get(task.botId).push(task);
      }
    }
    return tasksByBot.get(bot.id) || [];
  }
  const lastFailed = task => task.recent[0]?.state === 'failed';
  function needsAttention(bot) {
    return ['waiting','failed'].includes(botState(bot)) || owned(bot).some(lastFailed);
  }
  function botBadge(bot) {
    const key = botState(bot);
    return badge(key, key === 'failed' ? t('pm_lastFailure') : null);
  }
  function waitingTime(bot) {
    const since = bot.signal?.since;
    if (botState(bot) !== 'waiting' || !Number.isFinite(since) || since <= 0) return '';
    const seconds = Math.max(0,Math.floor((Date.now()-since)/1000));
    return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,'0')).join(':');
  }
  function botActivity(bot) {
    const duration = waitingTime(bot);
    if (duration) return t('pm_waitTime')+' '+duration;
    return botState(bot) === 'running' && !pending() ? fmtSpeed(bot.liveSpeedTps) : fmtRelative(activeTime(bot));
  }
  function counts() {
    if (!snap()) return;
    const botCount = snap().focusDate ? 0 : snap().bots.filter(b => botState(b) === 'running').length;
    const failures = (snap().tasks || []).filter(lastFailed).length;
    $('navBotCount').textContent = botCount ? String(botCount) : '';
    $('navBotCount').title = t('pm_running');
    $('navTaskCount').textContent = failures ? String(failures) : '';
    $('navTaskCount').title = t('pm_latestFailed');
  }
  function spark(bot, full = false) {
    const series = (bot.sparkline || []).slice(-24).map(n => Number.isFinite(n) ? Math.max(0,n) : 0);
    if (state.stale || series.length < 2 || !series.some(n => n > 0)) return '';
    const max = Math.max(1, ...series);
    const w = full ? 440 : 68, h = full ? 68 : 22;
    const points = series.map((n,i) => `${(i*w/(series.length-1)).toFixed(1)},${(h*(.92-.84*n/max)).toFixed(1)}`).join(' ');
    const graph = `<svg class="pm-spark ${full ? 'pm-full' : ''}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      ${full ? `<defs><linearGradient id="pm-live-area" x1="0" x2="0" y1="0" y2="1">
         <stop stop-color="currentColor" stop-opacity=".25"/><stop offset="1" stop-color="currentColor" stop-opacity=".02"/>
       </linearGradient></defs>` : ''}
      <polygon fill="${full ? 'url(#pm-live-area)' : 'currentColor'}" opacity="${full ? 1 : .1}" points="0,${h} ${points} ${w},${h}"/>
      <polyline fill="none" stroke="currentColor" stroke-width="${full ? 2 : 1.5}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" points="${points}"/>
    </svg>`;
    if (!full) return graph;
    const last = series.length - 1;
    return `<div class="pm-wave">
      <div class="pm-plot" style="--point-x:100%;--point-y:${92-84*series[last]/max}%">
        ${graph}<i class="pm-cursor" aria-hidden="true"></i>
        <input type="range" data-pm="sample" data-id="${esc(bot.id)}" data-series="${series.join(',')}" min="0" max="${last}"
          step="1" value="${last}" aria-label="${esc(t('pm_samples'))}" aria-valuetext="${esc(t('pm_newest')+' · '+fmtSpeed(series[last]))}">
      </div>
      <div class="pm-axis"><span>${esc(t('pm_window')(series.length))}</span><output>${esc(t('pm_newest'))}</output></div>
    </div>`;
  }
  function showSample(input, index) {
    const plot = input.parentElement;
    const series = input.dataset.series.split(',').map(Number);
    const end = series.length-1;
    const i = Math.max(0,Math.min(index,end));
    const current = i === end;
    const where = current ? t('pm_newest') : (i+1)+'/'+series.length;
    const value = where+' · '+fmtSpeed(series[i]);
    input.value = i;
    input.setAttribute('aria-valuetext',value);
    plot.style.setProperty('--point-x',100*i/end+'%');
    plot.style.setProperty('--point-y',92-84*series[i]/Math.max(1,...series)+'%');
    plot.classList.toggle('pm-inspecting',!current);
    plot.nextElementSibling.querySelector('output').textContent = current ? where : value;
  }
  function machineBadge(row) {
    const m = row.m;
    if (row.stale && m.status !== 'offline') return badge('pending',machineText('stale'));
    if (m.status === 'online') return row.hot ? badge('pending',t('pm_critical')) : badge('running',t('statusOnline'));
    if (m.status === 'offline') return badge('failed',t('statusOffline'));
    return badge('idle',m.status === 'degraded' ? t('statusDegraded') : t('statusPaired'));
  }
  function machineLine(row, action, selected = false) {
    const m = row.m;
    const values = m.status === 'online' && !row.stale ? [
      ['resCpu', m.cpu], ['resMemory',m.memory], ['resDisk',m.disk]
    ].map(([key,item]) => `<span class="${item.usagePercent >= 90 ? 'pm-warn' : ''}">${esc(t(key))} <b class="mono">${Math.round(item.usagePercent)}%</b></span>`).join('') : '';
    return `<button class="pm-machine" type="button" data-pm="${action}" data-id="${esc(m.id)}" ${action === 'machine' ? pressed(selected) : ''}>
      <span class="pm-row">${label(m.name,'pm-name')}${machineBadge(row)}</span>
      <span class="pm-metrics">${values || esc([machineKindLabel(m), fmtRelative(row.last)].filter(Boolean).join(' · '))}</span>
    </button>`;
  }
  function machinePicker(rows) {
    const selected = rows.find(r => r.m.id === readPref('machineId','')) || rows[0];
    writePref('machineId',selected.m.id);
    replace($('machinePicker'),rows.map(r => machineLine(r,'machine',r === selected)).join(''));
    return selected;
  }
  // Keep one timestamp on all four graphs while a machine is selected.
  // The collector rotates its samples, so storing a numeric index would
  // silently move the cursor to a different reading on every live tick.
  let inspected = null;
  function historyPicker(row) {
    const card = $('machinesGrid').querySelector('.machine-card');
    const m = row?.m;
    const history = m?.history;
    const times = history?.timestamps;
    const end = times?.length - 1;
    const fields = ['cpu','mem','netRx','netTx','diskIo'];
    if (!card || m?.status !== 'online' || !(end > 0) ||
        fields.some(k => history[k]?.length !== times.length)) {
      $('pmHistory')?.remove();
      card?.classList.remove('pm-sampling');
      inspected = null;
      return;
    }
    const format = stamp => new Date(stamp).toLocaleTimeString(getLang(),{hour12:false});
    if (inspected?.id !== m.id || !times.includes(inspected.stamp)) inspected = null;
    let bar = $('pmHistory');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'pmHistory';
      bar.innerHTML = '<strong></strong><time class="mono"></time><input type="range" min="0" step="1"><time class="mono"></time><button type="button" class="pill-btn"></button>';
    }
    if (bar.parentNode !== card) card.querySelector('.machine-body').before(bar);
    card.classList.add('pm-sampling');
    const slider = bar.querySelector('input');
    const reset = bar.querySelector('button');
    const labels = bar.querySelectorAll('time');
    const traces = card.querySelectorAll('.pm-trace');
    bar.querySelector('strong').textContent = t('pm_samples');
    slider.setAttribute('aria-label',t('pm_samples'));
    slider.max = end;
    labels[0].textContent = format(times[0]);
    labels[1].textContent = format(times[end]);
    function select(i) {
      inspected = i === end ? null : {id:m.id,stamp:times[i]};
      const values = [history.cpu[i].toFixed(1)+'%',history.mem[i].toFixed(1)+'%',
        '↓ '+fmtBytesRate(history.netRx[i])+' · ↑ '+fmtBytesRate(history.netTx[i]),'I/O '+fmtBytesRate(history.diskIo[i])];
      slider.value = i;
      slider.setAttribute('aria-valuetext',[format(times[i]),...values].join(' · '));
      reset.textContent = inspected ? format(times[i])+' ↺' : t('pm_newest');
      reset.title = t('pm_newest');
      reset.setAttribute('aria-label',t('pm_newest')+' · '+format(times[end]));
      reset.disabled = !inspected;
      card.style.setProperty('--sample-x', (i/end*100)+'%');
      card.classList.toggle('pm-inspecting',!!inspected);
      traces.forEach((el,k) => { el.querySelector('span').textContent = values[k]; });
    }
    slider.oninput = () => select(slider.valueAsNumber);
    reset.onclick = () => { select(end); slider.focus({preventScroll:true}); };
    traces.forEach(el => {
      el.onclick = ev => {
        const bounds = el.getBoundingClientRect();
        select(Math.round(end * Math.min(1,Math.max(0,(ev.clientX-bounds.left)/bounds.width))));
      };
    });
    select(inspected ? times.indexOf(inspected.stamp) : end);
  }
  function loading() {
    const live = snap().bots.filter(b => botState(b) === 'running').length;
    const extra = state.view === 'tokens' && document.body.classList.contains('is-page')
      ? btn('watchNow',t('navBotHealth')+' · '+live+' '+t('pm_running')+' ›','','pm-link') : '';
    replace($('loadingHistory'),`<span class="pm-spinner" aria-hidden="true"></span><span>${esc(t('pm_loading'))}</span>${extra}`);
  }
  function overview() {
    const {summary, bots, tasks = [], machines, fleet, settings} = snap();
    const hot = bots.filter(b => ['running','waiting','failed'].includes(botState(b)));
    const failed = tasks.filter(lastFailed);
    const order = { waiting:0, failed:1, running:2 };
    hot.sort((a,b) => order[botState(a)] - order[botState(b)] ||
      (botState(a)==='waiting' ? (a.signal?.since || Infinity) - (b.signal?.since || Infinity) : 0) || b.liveSpeedTps - a.liveSpeedTps);
    const rows = machines.map(m => machineHealth(m,Date.now(),Math.max(30,(settings.refreshIntervalSec || 2)*3)*1000));
    rows.sort((a,b) => a.priority - b.priority || b.m.cpu.usagePercent - a.m.cpu.usagePercent);
    renderBudgets();
    const budgets = $('budgetStrip').classList.contains('is-hidden') ? '' : `<div class="pm-budgets">${$('budgetStrip').innerHTML}</div>`;
    const more = key => btn(key,t('pm_all')+' ›','','pm-link');
    const list = hot.length ? hot : bots.filter(b => b.lastActiveAt).sort((a,b) => activeTime(b)-activeTime(a));
    replace($('overviewView'), `<div class="pm-quick">
      <button type="button" class="pm-today" data-pm="quickUsage">
        <span class="pm-row"><b>${esc(t('rangeToday'))} · ${esc(t('localMachine'))}</b><span>${esc(t('navUsage'))} ›</span></span>
        <span class="pm-today-cost mono">${money(summary.costUsd)}</span>
        <span class="pm-metrics"><span>${fmtTokens(summary.totalTokens)} Token</span><span>${fmtInt(summary.requests)} ${esc(t('requests'))}</span>
        <span>${state.stale ? '—' : fmtSpeed(summary.liveSpeedTps)}</span></span>
      </button>${budgets}
      ${section(t('navBotHealth')+' · '+hot.filter(b => botState(b)==='running').length+' '+t('pm_running'),
        list.slice(0,5).map(b => `<button class="pm-quick-item" type="button" data-pm="quickBot" data-id="${esc(b.id)}">
          ${avatar(b, false)}<span class="pm-ident">${label(b.name,'pm-name')}${label(botActivity(b))}</span>
          ${botBadge(b)}</button>`).join('') || empty(t('noData')),more('quickBot'))}
      ${section(t('navTasks')+' · '+tasks.length,
        failed.length ? failed.slice(0,3).map(task => `<button class="pm-quick-item" type="button" data-pm="quickTask" data-id="${esc(taskKey(task))}">
          <span class="pm-ident">${label(task.name,'pm-name')}${label(task.botName+' · '+fmtRelative(lastRun(task)))}</span>${badge('failed')}</button>`).join('')
        : `<div class="pm-quiet">${esc(snap().hasRunHistory ? t('pm_noIssues') : t('pm_unavailable'))}</div>`, more('quickTask'))}
      ${section(t('navMachines')+` · ${fleet.onlineMachines}/${fleet.totalMachines}`,
        rows.slice(0,3).map(r => machineLine(r,'quickMachine')).join('') || empty(t('noData')),more('quickMachine'))}
      ${btn('quickOpen',t('openCenter')+' ↗','','pm-link pm-open')}
    </div>`);
  }

  function summary(rows, tasks) {
    const filters = tasks ? [
      ['all','allTasks',() => true],
      ['running','pm_running',r => r.counts?.running > 0],
      ['latestFailed','pm_latestFailed',lastFailed],
      ['failed','pm_failedTasks',r => r.counts?.failed > 0],
      ['disabled','pm_disabled',r => r.enabled === false]
    ] : [
      ['all','allBots',() => true],
      ['running','pm_running',b => botState(b) === 'running'],
      ['attention','needsAttention',needsAttention],
      ['paused','pm_paused',b => botState(b) === 'paused'],
      ['pinned','pm_favorites',b => pins.has(pinKey(b))]
    ];
    const selected = filters.find(f => f[0] === get('filter')) || filters[0];
    const limited = state.agent !== 'all' || state.source !== 'local';
    const history = snap().hasRunHistory;
    const html = filters.map(([key,name,test]) => {
      const missing = tasks ? (key === 'disabled' ? limited : key !== 'all' && (!history || key === 'running' && state.stale)) :
        (['attention','running'].includes(key) && state.stale) || (key === 'attention' && limited);
      const value = missing ? '—' : fmtInt(rows.filter(test).length);
      const tone = key === 'running' ? 'pm-running' : key === 'attention' || key === 'latestFailed' ? 'pm-failed' :
        key === 'failed' ? 'pm-pending' : 'pm-idle';
      return `<button class="pm-filter ${tone}" type="button" data-pm="filter" data-id="${key}" ${pressed(key === selected[0])} ${missing ? 'disabled' : ''}>
        <span>${key === 'all' ? '' : '<i></i>'}${esc(t(name))}</span><b class="mono">${value}</b></button>`;
    }).join('');
    const total = `<div class="pm-total"><span>${esc(t('ttCost'))}<span>· ${esc(t('pm_period'))}</span></span><b class="mono">${money(sum(rows,'costUsd'))}</b></div>`;
    replace($('monitorSummary'),html + total);
    const scope = $('monitorScope');
    scope.classList.toggle('is-hidden',!limited && history);
    scope.textContent = limited ? t('pm_coverage') : history ? '' : t('pm_historyMissing');
    if ($('monitorSummary').querySelector('[disabled][aria-pressed=true]')) {
      set('filter','all');
      return summary(rows,tasks);
    }
    return selected[2];
  }
  function controls(tasks) {
    const input = $('monitorSearch');
    const sort = $('monitorSort');
    const query = String(get('query',''));
    if (input.value !== query) input.value = query;
    input.placeholder = t(tasks ? 'taskSearch':'automationSearch');
    input.setAttribute('aria-label',input.placeholder);
    const sorts = [['issues','sortIssues'],['cost','sortCost'],['tokens','sortTokens'],['recent','sortRecent'],
      tasks ? ['runs','sortRuns'] : ['speed','sortSpeed']];
    sort.setAttribute('aria-label',t('sortBy'));
    replace(sort,sorts.map(([value,k]) => `<option value="${value}">${esc(t(k))}</option>`).join(''));
    sort.value = get('sort','issues');
    if (!sort.value) sort.value = 'issues';
    return { query:query.trim().toLowerCase(), sort:sort.value };
  }
  function rank(row,tasks,sort) {
    if (sort === 'tokens') return row.totalTokens;
    if (sort === 'cost') return row.costUsd;
    if (sort === 'recent') return tasks ? lastRun(row) : activeTime(row);
    if (sort === 'runs') return numRuns(row) ?? attributed(row);
    if (sort === 'speed') return row.liveSpeedTps;
    if (tasks) return lastFailed(row) ? 4 : row.counts?.running ? 3 : row.counts?.failed ? 2 : row.enabled ? 1 : 0;
    return (pins.has(pinKey(row)) ? 8 : 0) + (botState(row) === 'waiting' ? 5 : needsAttention(row) ? 4 :
      botState(row) === 'running' ? 3 : row.paused ? 0 : 1);
  }
  function listRow(row,tasks,selected,sort) {
    const id = tasks ? taskKey(row) : row.id;
    const status = tasks ? badge(taskState(row)) : botBadge(row);
    const bot = tasks ? {id:row.botId,name:row.botName} : row;
    const desc = tasks ? [row.botName,fmtRelative(lastRun(row))] : [row.model || row.agent,botActivity(row)];
    const failed = tasks ? row.counts?.failed : owned(row).filter(lastFailed).length;
    const failures = failed ? t(tasks ? 'pm_failureCount':'pm_taskFailureCount')(fmtInt(failed)) : '';
    const metric = pending() ? '—' : sort === 'tokens' ? fmtTokens(row.totalTokens)+' tk' : sort === 'runs' ?
      t('automationRuns')(fmtInt(numRuns(row) ?? attributed(row))) : fmtMoney(row.costUsd);
    return `<button type="button" class="pm-item" data-pm="select" data-id="${esc(id)}" ${pressed(selected)}>
      ${avatar(bot, !tasks && botState(row)==='running')}
      <span class="pm-ident">
        <span class="pm-name-line">${!tasks && pins.has(pinKey(row)) ? '<span class="pm-star">★</span>' : ''}${label(row.name,'pm-name')}
          ${failures ? `<span class="pm-issue ${tasks && !lastFailed(row) ? 'pm-past':''}">${esc(failures)}</span>` : ''}</span>
        ${label(desc.filter(Boolean).join(' · '))}
      </span>
      ${!tasks && botState(row)==='running' ? spark(row) : ''}
      <span class="pm-trailing">${status}<span class="mono">${esc(metric)}</span></span>
    </button>`;
  }

  function render() {
    if (!snap()) return;
    if (state.view === 'overview') return overview();
    if (!watch()) return;
    const tasks = state.view === 'automations';
    const rows = (tasks ? snap().tasks : snap().bots) || [];
    const test = summary(rows,tasks);
    const {query, sort} = controls(tasks);
    const matches = r => !query || (tasks ? [r.name,r.botName,r.id] :
      [r.name, r.model, r.agent, ...owned(r).map(t => t.name)]).join(' ').toLowerCase().includes(query);
    visible = rows.filter(row => test(row) && matches(row)).sort((a,b) =>
      rank(b,tasks,sort) - rank(a,tasks,sort) ||
      (!tasks && sort==='issues' && botState(a)==='waiting' && botState(b)==='waiting'
        ? (a.signal?.since || Infinity) - (b.signal?.since || Infinity) : 0) ||
      b.costUsd - a.costUsd || a.name.localeCompare(b.name));
    const id = r => tasks ? taskKey(r) : r.id;
    const selected = visible.find(r => id(r) === get('selected')) || visible[0];
    const msg = t(rows.length ? 'noMatch':'noData');
    const filtered = query || get('filter','all') !== 'all';
    const count = `${fmtInt(visible.length)} / ${fmtInt(rows.length)}`;
    replace($('monitorResults'),`<span>${esc(t(tasks ? 'navTasks' : 'navBotHealth'))} · ${count}</span>
      ${filtered ? btn('clear',t('resetFilters'),'','pm-link') : pending() ? '' : `<span class="mono">${fmtTokens(sum(visible,'totalTokens'))} Token</span>`}`);
    const key = selected ? id(selected) : '';
    const changed = lastSelected !== state.view + key;
    lastSelected = state.view + key;
    if (selected && !pending()) set('selected',key);
    replace($('monitorList'), visible.map(r => listRow(r,tasks,r === selected,sort)).join('') || empty(msg));
    replace($('monitorDetail'),selected ? (tasks ? taskDetail(selected) : botDetail(selected)) : empty(msg));
    if (changed) {
      $('monitorDetail').scrollTop = 0;
      const active = $('monitorList').querySelector('[aria-pressed=true]');
      if (active && !position && $('monitorList').scrollHeight > $('monitorList').clientHeight) {
        const bounds = $('monitorList').getBoundingClientRect(), line = active.getBoundingClientRect();
        if (line.top < bounds.top || line.bottom > bounds.bottom) $('monitorList').scrollTop += line.top - bounds.top - bounds.height / 3;
      }
    }
  }
  function header(icon,name,sub,status,tools) {
    return `<div class="pm-heading">${icon}<div class="pm-title">
      <div class="pm-row"><h2>${esc(name)}</h2>${status}</div>
      <div class="pm-caption">${esc(sub)}</div>
    </div><div class="pm-actions">${tools}</div></div>`;
  }
  function usageStats(row,extra) {
    return `<div class="pm-stats">${stat(t('ttCost'),fmtMoney(row.costUsd))}${stat('Token',fmtTokens(row.totalTokens))}
      ${stat(t('requestsLabel'),fmtInt(row.requests))}${extra}</div>`;
  }
  function drillLink(row) {
    return row.lastActiveAt ? btn('sessions',t('pm_sessionJump')+' ›',row.id,'pm-link') : '';
  }
  function botDetail(bot) {
    const signal = bot.signal;
    const pinned = pins.has(pinKey(bot));
    const tasks = owned(bot);
    const local = state.source === 'local' && bot.workspaceId;
    const key = botState(bot);
    const actions = `<button type="button" class="pill-btn pm-pin" data-pm="pin" data-id="${esc(bot.id)}" ${pressed(pinned)}>
       <svg viewBox="0 0 24 24" width="14" height="14" fill="${pinned ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
         <path d="m12 3 2.85 5.8 6.4.92-4.63 4.52 1.09 6.38L12 17.6l-5.71 3.02 1.09-6.38-4.63-4.52 6.4-.92z"/>
       </svg>${esc(t(pinned ? 'pm_unpin' : 'pm_pin'))}</button>` +
      (local ? btn('workspace',t('openInOrca')+' ↗',bot.workspaceId,'pill-btn is-accent') : '');
    const graph = spark(bot,true);
    const [speed,unit] = fmtSpeed(bot.liveSpeedTps).split(' ');
    const live = `<div class="pm-activity">
      <div class="pm-speed"><span>${esc(t('pm_live'))}</span><strong class="mono">${speed} <small>${unit}</small></strong>
        ${bot.liveOutputSpeedTps !== bot.liveSpeedTps && Number.isFinite(bot.liveOutputSpeedTps)
          ? `<span>${esc(t('pm_output'))} · ${fmtSpeed(bot.liveOutputSpeedTps)}</span>` : ''}</div>
      ${graph}
    </div>`;
    const latest = activeTime(bot);
    const waiting = waitingTime(bot);
    const taskLinks = tasks.map(task => `<button type="button" class="pm-task-link" data-pm="task" data-id="${esc(taskKey(task))}">
      <span class="pm-ident">${label(task.name,'pm-name')}${label(task.nextRunAt ? t('pm_next')+' · '+time(task.nextRunAt) : t('pm_latest')+' · '+time(task.recent[0]?.time))}</span>
      ${badge(taskState(task))}<strong class="mono">${money(task.costUsd)}</strong><span>›</span></button>`).join('');
    return header(avatar(bot,false),bot.name,[bot.agent,bot.model].filter(Boolean).join(' · '),botBadge(bot),actions)
      + (key === 'failed' ? `<div class="pm-warning pm-failure">${esc(t('pm_failRecent'))} · ${esc(time(signal?.lastActivityAt || latest))}</div>` : '')
      + (waiting ? `<div class="pm-warning pm-wait-duration">
          <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
          <span>${esc(t('pm_waitTime'))}</span><strong class="mono">${waiting}</strong>
          <span>${esc(t('pm_since')+' '+time(signal.since))}</span>
        </div>` : '')
      + (pending() || state.stale || (!graph && key !== 'running') ? '' : live) + `<div class="pm-facts">
        ${fact(t('pm_activity'),fmtRelative(latest),time(latest))}
        ${signal ? fact(t('pm_open'), state.stale ? '—' : fmtInt(signal.openChats)) : ''}
        ${signal?.since && !waiting && !state.stale ? fact(t('pm_since'),time(signal.since)) : ''}
        ${pending() ? '' : fact(t('peak'),fmtSpeed(bot.peakSpeedTps))}
        ${pending() ? '' : fact(t('avg'),fmtSpeed(bot.avgSpeedTps))}
      </div>`
      + (pending() ? '' : section(t('pm_period'),usageStats(bot,stat(t('sessionTab'),fmtInt(bot.sessions))) +
        `<div class="pm-facts">${fact(t('ttCacheHit'),bot.totalTokens ? fmtPct(bot.cacheHitRate):'—')}
          ${fact(t('cacheReadShort'),fmtTokens(bot.cacheReadTokens))}${fact(t('pm_output'),fmtTokens(bot.outputTokens))}</div>`,drillLink(bot)))
      + section(t('automations')+' · '+tasks.length,taskLinks || empty(t('pm_noTasks')),
        tasks.length ? `<span class="mono">${money(sum(tasks,'costUsd'))}</span>` : '');
  }

  function taskDetail(task) {
    const bot = snap().bots.find(row => row.id === task.botId);
    const c = task.counts;
    const finished = c && c.completed + c.failed;
    const rate = finished ? fmtPct(c.completed/finished) : '—';
    const stateText = task.enabled == null ? t('pm_unavailable') : t(task.enabled ? 'pm_enabled' : 'pm_disabled');
    const triggers = ['scheduled','manual','other'].filter(key => key !== 'other' || task.attributed[key]);
    const charges = triggers.map(key => {
      const rows = (bot?.automations || []).filter(r => r.id === task.id && r.trigger === key);
      const runs = t('automationRuns')(fmtInt(task.attributed[key]));
      return fact(triggerLabel(key), rows.length
        ? [runs, fmtTokens(sum(rows,'totalTokens'))+' tk', fmtMoney(sum(rows,'costUsd'))].join(' · ') : runs);
    }).join('');
    const meta = [task.botName,stateText];
    if (task.nextRunAt) meta.push(t('pm_next')+' '+time(task.nextRunAt));
    const top = header(avatar({id:task.botId,name:task.botName},false),task.name,meta.join(' · '),
      badge(taskState(task)),btn('bot',t('pm_botLink')+' ›',task.botId));
    const extra = c ? ['cancelled','skipped','running','pending','unknown'].filter(k => c[k])
      .map(key => t('pm_'+key)+' '+fmtInt(c[key])).join(' · ') : '';
    return top + runHistory(task)
      + (c ? section(t('pm_period'), `<div class="pm-stats pm-outcomes">${stat(t('sortRuns'),fmtInt(numRuns(task)))}${stat(t('pm_completed'),fmtInt(c.completed))}
          ${stat(t('pm_failures'),fmtInt(c.failed))}${stat(t('pm_rate'),rate,'',t('pm_rateHint'))}</div>`,esc(extra)) : '')
      + (pending() ? '' : section(t('pm_attributed'), usageStats(task,stat(t('pm_costShare'),bot?.costUsd ? fmtPct(task.costUsd/bot.costUsd):'—')) +
          `<div class="pm-facts">${charges}</div>`, drillLink(task)));
  }

  const runMarks = {
    completed:'M3 8l3 3 7-7', failed:'M4 4l8 8m0-8-8 8',
    skipped:'M4 4l5 4-5 4zm8 0v8', cancelled:'M3 8h10',
    running:'M2 8h3l2-5 2 10 2-5h3', pending:'M8 4v4l3 2'
  };
  function runHistory(task) {
    const rows = task.recent;
    if (!rows.length) return section(t('pm_recent'),empty(t(task.counts ? 'pm_noRuns' : 'pm_unavailable')));
    const sameDay = dayOf(rows[0].time) === dayOf(rows.at(-1).time);
    const chips = rows.map((r,i) => {
      const key = safeState.has(r.state) ? r.state : 'unknown';
      const stamp = time(r.time);
      const caption = [i === 0 ? t('pm_newest') : '',stamp,triggerLabel(r.trigger),t('pm_'+key)].filter(Boolean).join(' · ');
      const short = sameDay ? time(r.time,true) : dayOf(r.time).slice(5).replace('-','/');
      return `<button type="button" data-pm="run" data-id="${i}" class="pm-run pm-${key}" ${pressed(i===0)}
        aria-label="${esc(caption)}" title="${esc(caption)}">
        <span aria-hidden="true"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor"
          stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${runMarks[key] || 'M5 6a3 3 0 1 1 4 3l-1 1m0 2v.2'}"/></svg></span>
        <time class="mono" datetime="${new Date(r.time).toISOString()}">${esc(short)}</time>
      </button>`;
    }).reverse().join('');
    const info = rows.map((r,i) => `<span class="pm-run-info" data-index="${i}" ${i ? 'hidden':''}>
      ${esc([i ? '' : t('pm_newest'),time(r.time),triggerLabel(r.trigger)].filter(Boolean).join(' · '))}${badge(r.state)}</span>`).join('');
    return section(t('pm_recent'),`<div class="pm-runs" role="group" aria-label="${esc(t('pm_recent'))}">${chips}</div>`,
      `<span class="pm-run-labels">${info}</span>`);
  }
  function inspectRun(button, select = false) {
    const section = button.closest('.pm-block');
    const id = button.dataset.id;
    for (const info of section.querySelectorAll('.pm-run-info')) info.hidden = info.dataset.index !== id;
    if (select) {
      for (const el of section.querySelectorAll('.pm-run')) el.setAttribute('aria-pressed',String(el === button));
    }
  }

  function explorer() {
    const box = $('dayExplorer');
    const d = snap();
    const on = state.tab === 'sessions' && Boolean(state.focusDate && d.focusSummary);
    $('tokensView').classList.toggle('is-exploring',on);
    box.classList.toggle('is-hidden',!on);
    if (!on) return false;
    const date = state.focusDate;
    const days = new Map((d.heatmap || []).map(r => [r.date,r]));
    const cost = state.metric === 'cost';
    const format = v => cost ? fmtMoney(v) : fmtTokens(v);
    const dayMs = 86400000;
    const shift = (day,i) => new Date(Date.parse(day+'T00:00:00Z')+i*dayMs).toISOString().slice(0,10);
    const today = /^\d{4}-\d\d-\d\d$/.test(d.sourceToday) ? d.sourceToday : date;
    let end = readPref('weekEnd','');
    if (!/^\d{4}-\d\d-\d\d$/.test(end) || date > end || date < shift(end,-6)) {
      end = shift(date,3) > today ? today : shift(date,3);
      writePref('weekEnd',end);
    }
    const week = Array.from({length:7},(_,i) => {
      const key = shift(end,i-6);
      const daily = key === date ? {...d.focusSummary,tokens:d.focusSummary.totalTokens} : days.get(key);
      const known = daily || (d.heatmapStart && key >= d.heatmapStart && key <= today);
      return {key, amount:known ? Number(daily?.[cost?'costUsd':'tokens']) || 0 : null};
    });
    const peak = Math.max(.00001,...week.map(x=>x.amount || 0));
    const timezone = state.source !== 'local' && d.sourceTimeZone;
    const day = d.focusSummary;
    const detail = cost ? fmtTokens(day.totalTokens)+' Token' : fmtMoney(day.costUsd);
    const summary = `<div class="pm-day-sum">
      <div class="pm-row"><input aria-label="${esc(t('pm_date'))}" type="date" id="pmDate" max="${esc(today)}" value="${esc(date)}">
        ${timezone ? label(timezone,'pm-quiet') : ''}</div>
      <strong class="mono">${format(cost ? day.costUsd : day.totalTokens)}</strong>
      <span class="pm-caption">${detail} · ${fmtInt(day.requests)} ${esc(t('requests'))}</span>
      <div class="pm-row"><div class="segmented">${['tokens','cost'].map(k =>
        `<button type="button" class="seg-btn ${(k==='cost')===cost?'is-active':''}" data-pm="dayMetric" data-id="${k}" ${pressed((k==='cost')===cost)}>${k==='cost'?esc(t('ttCost')):'Token'}</button>`
      ).join('')}</div>${btn('clearDay',t('clearDay'),'','pm-link')}</div>
    </div>`;
    replace(box,summary+`<div class="pm-week" role="group" aria-label="${esc(t('dayHint'))}">${week.map(({key,amount}) =>
      `<button type="button" class="pm-day" data-pm="day" data-id="${key}" ${pressed(key===date)} aria-label="${key} · ${amount==null ? '—' : format(amount)}">
        <span class="pm-column"><i style="height:${((amount || 0)/peak*71).toFixed(2)}%"><b class="mono">${amount==null ? '—':format(amount)}</b></i></span>
        <span class="mono">${key.slice(5).replace('-','/')}</span>
      </button>`).join('')}</div>`);
    return true;
  }
  function filterSessions(rows) {
    const scope = $('sessionFilter');
    const drill = readPref('drill',null);
    scope.classList.toggle('is-hidden',state.tab !== 'sessions' || !drill);
    if (state.tab !== 'sessions' || !drill) return rows;
    scope.innerHTML = `${label(drill.label)}${btn('resetDrill',t('resetFilters')+' ×','','pm-link')}`;
    return rows.flatMap(r => Array.isArray(r.botShares) ? r.botShares : [r])
      .filter(r => r.entityKind === 'bot' && r.entityId === drill.botId &&
      (!drill.taskId || r.automations?.some(task => task.id === drill.taskId)));
  }
  function sessionDetail(row) {
    const session = row.sessionId;
    const cost = state.metric === 'cost';
    const metric = cost ? 'costUsd' : 'totalTokens';
    const share = snap().focusSummary?.[metric];
    const dayLabel = t(cost ? 'pm_dayShare':'pm_dayTokens');
    const actions = state.source === 'local' && row.workspaceId
      ? `<button type="button" class="pill-btn is-accent" data-open-ws="${esc(row.workspaceId)}" data-session-id="${esc(session)}">${esc(t('openInOrca'))} ↗</button>` : '';
    const icon = row.entityKind === 'bot' ? avatar({id:row.entityId,name:row.entityName},false) : renderProjectGlyphHtml({name:row.entityName},row.provider,false);
    return header(icon,row.entityName,[row.provider,row.model, `${time(row.firstActiveAt,true)} – ${time(row.lastActiveAt,true)}`].filter(Boolean).join(' · '),'',actions)
      + usageStats(row,stat(dayLabel, share ? fmtPct(row[metric]/share) : '—'))
      + sessionTasks(row,metric,share,dayLabel)
      + (row.tools?.length ? `<div class="pm-tools">${row.tools.map(name => `<span class="wt-pill mono">${esc(name)}</span>`).join('')}</div>` : '')
      + (session ? `<div class="pm-session-id">${label(session,'mono')}${btn('copy',t('copyId'),session)}</div>` : '');
  }
  function sessionTasks(row,metric,share,dayLabel) {
    const tasks = row.automations || [];
    if (!tasks.length) return '';
    const tasksHtml = tasks.map(task => {
      const amount = task[metric];
      const ratio = row[metric] ? amount/row[metric] : null;
      return `<div class="pm-session-task">
        <div class="pm-row"><strong title="${esc(task.id)}">${esc(task.name)}</strong><span>${esc(triggerLabel(task.trigger))} · ${esc(t('automationRuns')(fmtInt(task.runs)))}</span></div>
        <div class="pm-row"><span>${esc(dayLabel)} <b class="mono">${share ? fmtPct(amount/share) : '—'}</b></span>
          <span>${esc(t('pm_within'))} <b class="mono">${ratio == null ? '—' : fmtPct(ratio)}</b></span></div>
        <span class="pm-track"><i style="width:${Math.min(100, Math.max(0,ratio*100)).toFixed(1)}%"></i></span>
        <span class="mono">${fmtInt(task.totalTokens)} Token · ${fmtMoney(task.costUsd)}</span>
      </div>`;
    }).join('');
    const other = row.totalTokens - sum(tasks,'totalTokens');
    return tasksHtml+(other > 0 ? `<div class="pm-row pm-quiet"><span>${esc(t('otherUsage'))}</span><span class="mono">${fmtTokens(other)} Token · ${fmtMoney(Math.max(0,row.costUsd-sum(tasks,'costUsd')))}</span></div>` : '');
  }
  function sessions(rows) {
    const body = $('breakdownBody');
    if (!rows.length) {
      body.innerHTML = empty(t(state.search || readPref('drill',null) ? 'noMatch':'noData'));
      return;
    }
    const selected = rows.find(r => r.id === readPref('sessionKey','')) || rows[0];
    writePref('sessionKey', selected.id);
    const top = $('pmSessionIndex')?.scrollTop || 0;
    const focused = $('pmSessionIndex')?.contains(document.activeElement);
    body.innerHTML = `<div class="pm-sessions">
      <div class="pm-scroll" id="pmSessionIndex">
      ${rows.map(row => {
        const subtitle = [time(row.firstActiveAt,true)+'–'+time(row.lastActiveAt,true), row.model, ...new Set((row.automations || []).map(t => t.name))];
        return `<button type="button" class="pm-item" data-pm="session" data-id="${esc(row.id)}" ${pressed(selected === row)}>
          ${row.entityKind === 'bot' ? avatar({id:row.entityId,name:row.entityName},false) : renderProjectGlyphHtml({name:row.entityName},row.provider,false)}
          <span class="pm-ident">${label(row.entityName,'pm-name')}${label(subtitle.filter(Boolean).join(' · '))}</span>
          <span class="pm-trailing mono"><strong>${fmtMoney(row.costUsd)}</strong><span>${fmtTokens(row.totalTokens)} tk</span></span></button>`;
      }).join('')}</div>
      <section class="pm-detail">${sessionDetail(selected)}</section>
    </div>`;
    bindBreakdownEvents(body);
    $('pmSessionIndex').scrollTop = top;
    if (focused) $('pmSessionIndex').querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  }
  function drillToDay(row,tasks) {
    const date = dayOf(row.lastActiveAt);
    if (!date) return;
    resetDay();
    writePref('drill',{
      botId: tasks ? row.botId : row.id,
      taskId: tasks ? row.id : null,
      label: tasks ? row.botName+' · '+row.name : row.name
    });
    state.search = $('searchInput').value = '';
    state.focusDate = date;
    state.focusTimestamp = null;
    state.tab = 'sessions';
    state.chartMode = 'trend';
    if (tasks || !['tokens','cost'].includes(state.metric)) state.metric = 'cost';
    state.sort = 'recent';
    Promise.resolve(switchToView('tokens',true)).then(() => {
      if (state.view === 'tokens' && state.focusDate === date && !state.stale) {
        document.querySelector('.breakdown-head').scrollIntoView({block:'nearest'});
        $('pmSessionIndex')?.querySelector('button')?.scrollIntoView({block:'nearest'});
      }
    });
  }

  function deltaAmount(n) {
    const amount = Math.abs(n) < .00005 ? 0 : n;
    return (amount > 0 ? '+' : amount < 0 ? '−' : '') + fmtMoney(Math.abs(amount));
  }
  function costDrivers() {
    const box = $('costDrivers'), data = snap().costComparison;
    const groups = [['bots','tabBots'],['projects','tabProjects'],['models','tabModels']]
      .filter(([id]) => Array.isArray(data?.[id]) && data[id].length);
    box.classList.toggle('is-hidden',!groups.length);
    if (!groups.length) return;
    const delta = data.currentCostUsd - data.previousCostUsd;
    const key = groups.find(([id]) => id === readPref('driversTab','bots'))?.[0] || groups[0][0];
    const drivers = data[key];
    // Use the largest change in the direction of the overall bill, including
    // savings. The first row of the grouped list is usually an increase.
    const first = drivers.reduce((a,b) =>
      (b.current-b.previous - (a.current-a.previous)) * (delta < 0 ? -1 : 1) > 0 ? b : a);
    const open = readPref('driversOpen',false);
    const max = drivers.reduce((peak,r) => Math.max(peak,Math.abs(r.current - r.previous)),.00005);
    const change = n => `<strong class="mono ${Math.abs(n)<.00005 ? '' : n > 0 ? 'pm-warn' : 'pm-down'}">${esc(deltaAmount(n))}</strong>`;
    const row = r => {
      const diff = r.current - r.previous;
      const width = Math.abs(diff) < .00005 ? 0 : Math.abs(diff)/max*50;
      return `<div class="pm-driver">${label(r.name)}
        <span class="pm-track"><i class="${diff < 0 ? 'pm-decrease':''}" style="width:${width.toFixed(1)}%"></i></span>
        <span class="mono">${r.previous ? fmtMoney(r.previous) : esc(t('pm_new'))} → ${fmtMoney(r.current)}</span>${change(diff)}</div>`;
    };
    replace(box,`<button type="button" class="pm-delta" data-pm="toggleCost" aria-expanded="${open}">
      <strong>${esc(t('pm_delta'))}</strong>${change(delta)}<span>${esc(t(state.focusDate ? 'pm_dayBefore' : 'previous'))}</span>
      <span class="pm-lead">${label(first.name)}${change(first.current - first.previous)}</span><span>${open ? '⌃' : '⌄'}</span></button>
      ${open ? `<div class="pm-driver-body"><div class="segmented">${groups.map(([id,name]) =>
        `<button type="button" data-pm="driverTab" class="seg-btn ${id === key ? 'is-active':''}" data-id="${id}" ${pressed(id === key)}>${esc(t(name))}</button>`).join('')}</div>
        ${drivers.map(row).join('')}</div>` : ''}`);
  }

  function exportOptions() {
    if (watch()) {
      const tasks = state.view === 'automations';
      return {kind: tasks ? 'automations' : 'botHealth', ids:visible.map(row => tasks ? taskKey(row) : row.id), search:''};
    }
    const drill = state.tab === 'sessions' && readPref('drill',null);
    return drill ? {botId:drill.botId,taskId:drill.taskId || undefined} : {};
  }

  // Stacked layouts place details below the index. Scroll only inside the
  // monitor and only as far as needed to reveal the selection.
  function revealDetails(selector) {
    if (!window.matchMedia('(max-width: 760px)').matches) return;
    const detail = main.querySelector(selector);
    if (!detail?.clientHeight) return;
    const bounds = main.getBoundingClientRect();
    const rect = detail.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      main.scrollTop += Math.min(rect.top - bounds.top - 10,rect.bottom - bounds.bottom + 10);
    }
  }

  $('monitorSearch').addEventListener('input',ev => {
    set('query',ev.target.value);
    $('monitorList').scrollTop = 0;
    render();
  });
  $('dayExplorer').addEventListener('change',ev => {
    if (ev.target.id === 'pmDate' && ev.target.value && ev.target.validity.valid) void api.selectDay(ev.target.value,null,true,true);
  });
  $('monitorSort').addEventListener('change',ev => {
    set('sort',ev.target.value);
    $('monitorList').scrollTop = 0;
    render();
  });
  $('monitorDetail').addEventListener('pointermove',ev => {
    const input = ev.target;
    if (input.dataset.pm !== 'sample') return;
    const box = input.getBoundingClientRect();
    showSample(input,Math.round((ev.clientX - box.left) * Number(input.max) / box.width));
  });
  $('monitorDetail').addEventListener('input',ev => {
    if (ev.target.dataset.pm === 'sample') showSample(ev.target,ev.target.valueAsNumber);
  });
  for (const event of ['pointerover','focusin']) {
    $('monitorDetail').addEventListener(event, ev => {
      const button = ev.target.closest('.pm-run');
      if (button) inspectRun(button);
    });
  }
  for (const event of ['pointerout','focusout']) {
    $('monitorDetail').addEventListener(event, ev => {
      if (ev.target.dataset.pm === 'sample') return showSample(ev.target,Number(ev.target.max));
      const button = ev.target.closest('.pm-run');
      if (button && !button.contains(ev.relatedTarget)) inspectRun(button.parentElement.querySelector('[aria-pressed=true]'));
    });
  }
  main.addEventListener('keydown',ev => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    if (!['select','session','machine','run'].includes(ev.target.dataset.pm)) return;
    const run = ev.target.dataset.pm === 'run';
    let target;
    if (ev.key === (run ? 'ArrowLeft' : 'ArrowUp')) target = ev.target.previousElementSibling;
    else if (ev.key === (run ? 'ArrowRight' : 'ArrowDown')) target = ev.target.nextElementSibling;
    else if (ev.key === 'Home') target = ev.target.parentElement.firstElementChild;
    else if (ev.key === 'End') target = ev.target.parentElement.lastElementChild;
    else return;
    ev.preventDefault();
    if (target?.dataset.pm) {
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'nearest'});
      target.click();
    }
  });
  main.addEventListener('click', async ev => {
    const button = ev.target.closest('button[data-pm]');
    if (!button || button.disabled) return;
    const {pm:action, id} = button.dataset;
    if (action === 'run') return inspectRun(button,true);
    if (action === 'watchNow') return switchToView('bots');
    if (action === 'clearDay') return api.selectDay(null);
    if (action === 'day') return api.selectDay(id,null,true,true);
    if (action === 'dayMetric') {
      state.metric = id;
      if (state.chartMode === 'live') state.chartMode = 'trend';
      writePref('metric',id);
      explorer();
      return renderBreakdown();
    }
    const local = {range:'today',source:'local',agent:'all'};
    if (action === 'quickOpen') return openPage({});
    if (action === 'quickUsage') return openPage({...local,view:'tokens',tab:'bots'});
    if (action === 'quickBot') return openPage({...local,view:'bots',botId:id});
    if (action === 'quickTask') {
      const [botId,taskId] = id ? JSON.parse(id) : [];
      return openPage({...local,view:'automations',botId,taskId});
    }
    if (action === 'quickMachine') return openPage({view:'machines',machineId:id});
    if (action === 'toggleCost' || action === 'driverTab') {
      if (action === 'toggleCost') writePref('driversOpen', !readPref('driversOpen',false));
      else writePref('driversTab',id);
      return costDrivers();
    }
    if (action === 'machine') {
      writePref('machineId',id);
      renderMachines();
      return revealDetails('#machinesGrid');
    }
    if (action === 'session' || action === 'resetDrill') {
      if (action === 'session') writePref('sessionKey',id);
      else resetDay();
      renderBreakdown();
      if (action === 'session') revealDetails('.pm-sessions .pm-detail');
      return;
    }
    if (action === 'copy') return showToast(await copyToClipboard(id) ? t('copied') : t('toastCopyFailed'));
    if (action === 'workspace' && state.source === 'local') {
      await persist();
      try {
        const reply = await bridge.request('monitor.openWorkspace',{workspaceId:id});
        if (!reply.ok) showToast(reply.message || t('toastOpenWorkspaceFailed'));
      } catch { showToast(t('toastOpenWorkspaceFailed')); }
      return;
    }
    if (action === 'task' || action === 'bot') {
      const view = action === 'task' ? 'automations' : 'bots';
      target(view,id);
      await switchToView(view,true);
      return revealDetails('#monitorDetail');
    }
    if (action === 'sessions') {
      const tasks = state.view === 'automations';
      const selected = visible.find(r => (tasks ? taskKey(r) : r.id) === get('selected'));
      if (selected) drillToDay(selected,tasks);
      return;
    }
    if (action === 'select') set('selected',id);
    if (action === 'clear' || action === 'filter') {
      const next = action === 'clear' || get('filter') === id ? 'all' : id;
      if (action === 'clear') set('query','');
      set('filter',next);
      set('selected','');
      $('monitorList').scrollTop = 0;
    }
    if (action === 'pin') {
      const key = pinKey({id});
      if (pins.has(key)) pins.delete(key);
      else pins.add(key);
      writePref('pins',[...pins]);
      $('monitorList').scrollTop = 0;
    }
    render();
    if (action === 'select') revealDetails('#monitorDetail');
  });
  return { init, counts, render, loading, machinePicker, historyPicker, explorer, costDrivers, filterSessions, sessions, resetDay, resetScope,
    persist, switchPosition, restorePosition, openPage, exportOptions };
};
