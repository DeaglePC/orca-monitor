// Pulse Monitor Dashboard UI (CC Switch v7 × T3 Code aesthetic).
// Features: real Orca bot avatars, Fritsch-Carlson monotone smooth Bezier spline charts,
// interactive hover tooltips, 53-week heatmap, and multi-machine CPU/Memory/Network/Disk telemetry.

(function () {
  'use strict';

  const USD_TO_CNY = 7.2;

  // ---------------------------------------------------------------------------
  // 1. Transport Bridge (Orca Frame API vs Wide Dashboard HTTP/SSE)
  // ---------------------------------------------------------------------------
  const urlParams = new URLSearchParams(window.location.search);
  const wideToken = urlParams.get('token') || '';
  const isWideMode = urlParams.get('mode') === 'wide';
  let isPage = false;
  let isSidebar = false;

  if (isWideMode) {
    document.body.classList.add('is-wide');
  }

  const bridge = {
    async request(name, input) {
      if (window.orca && window.orca.plugin) {
        const reply = await window.orca.plugin.request(name, JSON.parse(JSON.stringify(input || {})));
        if (!reply?.transfer || typeof reply.text !== 'string') return reply;
        const {transfer, total} = reply;
        let offset = 0;
        let part = reply;
        const chunks = [];
        do {
          if (part.transfer !== transfer || part.offset !== offset || part.total !== total ||
              !Number.isSafeInteger(total) || typeof part.text !== 'string' || !part.text.length ||
              offset + part.text.length > total) throw new Error(t('retryBtn'));
          chunks.push(part.text);
          offset += part.text.length;
          if (offset < total) part = await window.orca.plugin.request('monitor.readPart', {transfer,offset});
        } while (offset < total);
        return JSON.parse(chunks.join(''));
      }
      const res = await fetch('/api/request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Orca-Monitor-Token': wideToken
        },
        body: JSON.stringify({ name, input })
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'Request failed');
      return json.output;
    },
    onTick(handler) {
      if (window.orca && window.orca.plugin) {
        return window.orca.plugin.on('monitor.tick', handler);
      }
      if (urlParams.get('nosse') === '1') {
        return { dispose: () => {} };
      }
      const es = new EventSource(`/api/events?token=${encodeURIComponent(wideToken)}`);
      es.addEventListener('tick', (ev) => {
        try {
          handler(JSON.parse(ev.data));
        } catch {
          // ignore
        }
      });
      return { dispose: () => es.close() };
    },
    onSnapshot(handler) {
      if (window.orca && window.orca.plugin) {
        return window.orca.plugin.on('monitor.snapshot', handler);
      }
      return { dispose: () => {} };
    },
    async saveCsv(filename, csv) {
      if (window.orca && window.orca.files && window.orca.files.saveAs) {
        const result = await window.orca.files.saveAs({
          suggestedName: filename,
          mimeType: 'text/csv;charset=utf-8',
          data: '\uFEFF' + csv
        });
        return result?.status !== 'cancelled';
      }
      const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return true;
    }
  };

  function applyTheme(scheme) {
    if (scheme === 'dark') {
      document.documentElement.classList.add('dark');
      document.documentElement.classList.remove('light');
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.classList.add('light');
    }
  }

  if (window.orca && window.orca.on) {
    if (!document.documentElement.classList.contains('light') && !document.documentElement.classList.contains('dark')) {
      applyTheme(window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    }
    window.orca.on('theme', (t) => {
      if (t && t.colorScheme) applyTheme(t.colorScheme);
      // The host can announce the current theme synchronously on subscription.
      queueMicrotask(() => { if (state.snapshot) renderAll(); });
    });
  } else {
    const paramTheme = urlParams.get('theme');
    let storedTheme;
    try { storedTheme = localStorage.getItem('orca-monitor-theme'); } catch {}
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(paramTheme || storedTheme || (prefersDark ? 'dark' : 'light'));
  }

  // ---------------------------------------------------------------------------
  // 2. Localization (8 languages — automatically follows Orca's UI locale)
  // ---------------------------------------------------------------------------
  const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS_DE = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  const MONTHS_FR = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];
  const MONTHS_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  const I18N = {
    en: {
      wideBtn: 'Wide',
      navTokens: 'Tokens',
      navMachines: 'Machines',
      rangeToday: 'Today',
      range7d: '7d',
      range30d: '30d',
      rangeAll: 'All',
      allAgents: 'All Agents',
      probeNow: 'Probe Now',
      addMachine: 'Add Machine',
      metricTotalTokens: 'Total Tokens',
      metricLiveSpeed: 'Live Speed',
      metricEstCost: 'Est. Cost',
      metricCacheHit: 'Cache Hit Rate',
      subFreshInput: 'Fresh Input',
      subOutput: 'Output Tokens',
      subCacheWrite: 'Cache Write',
      subCacheRead: 'Cache Read',
      chartTrend: 'Trend',
      chartLive: 'Live Speed',
      chartHeatmap: 'Heatmap',
      tabBots: 'Bots',
      tabProjects: 'Projects',
      tabModels: 'Models',
      searchPlaceholder: 'Search name / model...',
      sortTokens: 'By Tokens',
      sortSpeed: 'By Live Speed',
      sortCost: 'By Cost',
      sortRecent: 'By Recent',
      fleetMachines: 'Machines Online',
      fleetCpu: 'Fleet CPU',
      fleetMem: 'Fleet Memory',
      fleetNet: 'Fleet Net I/O',
      formAddTitle: 'Add Remote Machine',
      formBindTitle: 'Bind Remote Probe',
      fieldName: 'Machine Name',
      fieldMode: 'Probe Mode',
      modeSsh: 'SSH (Linux / macOS)',
      modeHttp: 'LAN Telemetry HTTP (Cross-platform / Windows)',
      fieldTargetSsh: 'SSH Target (alias or user@host)',
      fieldTargetHttp: 'LAN Telemetry URL (http://ip:port/telemetry)',
      fieldToken: 'Bearer Token (Peer LAN Token)',
      placeholderName: 'e.g. prod-gpu-01 / studio-mac',
      placeholderToken: "Paste the peer's LAN Telemetry Token",
      cancel: 'Cancel',
      saveProbe: 'Save & Probe',
      openInOrca: 'Open in Orca',
      bindProbe: 'Bind Probe',
      editProbe: 'Edit',
      remove: 'Remove',
      noData: 'No records in this range',
      justNow: 'Just now',
      minsAgo: (m) => `${m}m ago`,
      hoursAgo: (h) => `${h}h ago`,
      daysAgo: (d) => `${d}d ago`,
      statusOnline: 'Online',
      statusDegraded: 'Orca Only',
      statusPaired: 'Paired',
      statusOffline: 'Offline',
      syncing: 'Syncing...',
      syncedAt: (t) => `Synced · ${t}`,
      retrying: (m) => `Retrying… (${m})`,
      loadFailed: (m) => `Load failed: ${m}`,
      peak: 'Peak',
      avg: 'Avg',
      sessions: 'sessions',
      requests: 'reqs',
      requestsLabel: 'Requests',
      estNote: 'incl. est. output',
      less: 'Less',
      more: 'More',
      orcaMem: 'Orca App RAM',
      pairedHint: 'Paired Orca peer — bind an SSH target or LAN Telemetry endpoint to stream live CPU, Memory, Network & Disk.',
      pairedStep1: '• Linux / macOS: pick SSH mode and enter an SSH alias or user@host',
      pairedStep2: "• LAN: enable LAN telemetry on the other device, select “Allow pairing”, then “Connect via LAN” here.",
      liveNow: 'Live',
      colBot: 'Bot / Model',
      colProject: 'Project / Agent',
      colModel: 'Model / Provider',
      colTokens: 'Tokens',
      colSpeed: 'Speed',
      colCache: 'Cache / Reqs',
      colCost: 'Cost / Active',
      otherGroup: 'Other',
      showMore: (n, total) => `Show ${n} more (${total} total)`,
      showLess: 'Collapse to Top 8',
      cacheReadShort: 'read',
      ttTokens: 'Tokens',
      ttInOut: 'In / Out',
      ttCacheHit: 'Cache Hit',
      ttAvgSpeed: 'Avg Speed',
      ttCost: 'Cost',
      liveTotalLabel: 'Total',
      liveOutLabel: 'Out',
      nowLabel: 'NOW',
      monthLabel: (idx) => MONTHS_EN[idx] || String(idx + 1),
      weekdays: ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'],
      fleetCoresSub: (c, p) => `${c} cores · ${p} paired`,
      fleetOnlineSub: (n) => `${n} online`,
      weightedAvg: 'weighted avg',
      peerBannerPrefix: 'LAN Telemetry enabled:',
      kindLocal: 'Local',
      kindOrcaEnv: 'Orca Env',
      kindPaired: 'Paired',
      kindLanPeer: 'LAN Peer',
      resCpu: 'CPU',
      resMemory: 'MEMORY',
      resNetwork: 'NETWORK',
      resDisk: 'DISK',
      resLoad: 'Load',
      resFree: 'free',
      resSwap: 'swap',
      footerStats: (b, p, m) => `${b} bots · ${p} projects · ${m} machines`,
      toastExported: (f) => `Exported ${f}`,
      toastMachinesRefreshed: 'All machine telemetry refreshed',
      toastMachineSaved: 'Saved remote machine & triggered probe',
      toastWideOpened: 'Opened Wide Dashboard',
      toastOpenWorkspaceFailed: 'Unable to open workspace',
      titleToggleTheme: 'Toggle light / dark theme',
      titleExportCsv: 'Export CSV',
      titleRefresh: 'Refresh data',
      titleOpenWide: 'Open full-width dashboard in an Orca tab',
      titleHeroExpand: 'Expand / collapse token breakdown',
      titleCurveStyle: 'Smooth curve',
      titleBarStyle: 'Bar chart',
      titleLayoutTable: 'Table view',
      titleLayoutGrid: 'Avatar card grid',
      localMachine: 'This Machine',
      addRemoteLanOption: '+ Add Remote LAN Machine…',
      titleSelectMachine: 'Switch token dashboard machine source',
      viewingRemote: (name) => `Viewing Remote · ${name}`,
      backToLocal: 'This Machine',
      retryBtn: 'Retry',
      viewTokensBtn: 'View Tokens',
      copyUrlBtn: 'Copy URL',
      copyTokenBtn: 'Copy Token',
      toastCopiedUrl: 'Copied LAN endpoint URL',
      toastCopiedToken: 'Copied Bearer Token',
      toastCopyFailed: 'Unable to copy to clipboard',
      remoteErrUnauthorized: 'Bearer Token rejected (401) — verify the token in Edit Probe.',
      remoteErrUpgrade: 'Remote machine is running an older Pulse Monitor without /tokens support — update it to v1.4.0+.',
      remoteErrUnreachable: 'Cannot reach remote LAN peer — check that Pulse Monitor is running and LAN Endpoint is enabled.',
      peerBannerHint: "Share metrics and the Token dashboard via pairing or a token.",
      compTitle: 'Token Share',
      compModeContent: 'By Source',
      compModeBilling: 'Billing',
      compModeTools: 'Top Tools',
      compToolCalls: 'Tool Calls',
      compReasoning: 'Reasoning',
      compLlmOutput: 'LLM Output',
      compUserPrompt: 'User Prompt',
      compSystemContext: 'System & Skills',
      compToolCallCount: (n) => `${n} tool calls`,
      compEstHint: 'Est. from session payloads',
      compBillingHint: 'Token usage by billing category',
      compToolsShare: (calls, pct) => `${calls} calls · ${pct}% of total`,
      compNoTools: 'No tool calls recorded in this range',
      compCalls: (n) => `${n} calls`,
      detailCompLabel: 'Consumption Share'
    },
    'zh-CN': {
      wideBtn: '大屏',
      navTokens: 'Token 看板',
      navMachines: '机器监控',
      rangeToday: '今日',
      range7d: '7天',
      range30d: '30天',
      rangeAll: '全部',
      allAgents: '全部引擎',
      probeNow: '立即探测',
      addMachine: '添加机器',
      metricTotalTokens: '总 Token 消耗',
      metricLiveSpeed: '实时速度',
      metricEstCost: '预估费用',
      metricCacheHit: '缓存命中率',
      subFreshInput: '新增输入',
      subOutput: '输出 Token',
      subCacheWrite: '缓存写入',
      subCacheRead: '缓存读取',
      chartTrend: '消耗趋势',
      chartLive: '实时速率',
      chartHeatmap: '活跃热力图',
      tabBots: '按 Bot',
      tabProjects: '按项目',
      tabModels: '按模型',
      searchPlaceholder: '搜索名称 / 模型...',
      sortTokens: '按 Token 消耗',
      sortSpeed: '按实时速度',
      sortCost: '按预估费用',
      sortRecent: '按最近活跃',
      fleetMachines: '在线机器',
      fleetCpu: '集群 CPU',
      fleetMem: '集群内存',
      fleetNet: '实时网络吞吐',
      formAddTitle: '添加远程机器监控',
      formBindTitle: '绑定远程采集探针',
      fieldName: '机器名称',
      fieldMode: '采集方式',
      modeSsh: 'SSH (Linux / macOS)',
      modeHttp: 'LAN Telemetry HTTP (跨平台 / Windows)',
      fieldTargetSsh: 'SSH 目标 (alias 或 user@host)',
      fieldTargetHttp: 'LAN Telemetry 地址 (http://ip:port/telemetry)',
      fieldToken: 'Bearer Token (对端设置中的 LAN Token)',
      placeholderName: '例如: prod-gpu-01 / studio-mac',
      placeholderToken: '粘贴对端 Pulse Monitor 提供的 Token',
      cancel: '取消',
      saveProbe: '保存并立即采集',
      openInOrca: '在 Orca 中打开',
      bindProbe: '绑定探针',
      editProbe: '编辑',
      remove: '移除',
      noData: '当前筛选条件下暂无记录',
      justNow: '刚刚',
      minsAgo: (m) => `${m} 分钟前`,
      hoursAgo: (h) => `${h} 小时前`,
      daysAgo: (d) => `${d} 天前`,
      statusOnline: '在线',
      statusDegraded: '仅 Orca',
      statusPaired: '已配对',
      statusOffline: '离线',
      syncing: '同步中...',
      syncedAt: (t) => `已同步 · ${t}`,
      retrying: (m) => `重试中… (${m})`,
      loadFailed: (m) => `加载失败: ${m}`,
      peak: '峰值',
      avg: '均速',
      sessions: '会话',
      requests: '次请求',
      requestsLabel: '请求数',
      estNote: '含估算输出',
      less: '少',
      more: '多',
      orcaMem: 'Orca 进程占用',
      pairedHint: '已配对的 Orca 设备 — 绑定 SSH 或局域网探针即可实时采集该机器的 CPU、内存、网络和磁盘监控。',
      pairedStep1: '• Linux / macOS 机器：选择 SSH 模式，填写 SSH 别名或 user@ip',
      pairedStep2: "• 在对端开启 LAN 探针并点击「允许配对」，再在这里点击「连接 LAN」。",
      liveNow: '实时',
      colBot: 'Bot / 模型',
      colProject: '项目 / 引擎',
      colModel: '模型 / 引擎',
      colTokens: 'Token 消耗',
      colSpeed: '速率',
      colCache: '缓存 / 请求',
      colCost: '费用 / 活跃',
      otherGroup: '其他',
      showMore: (n, total) => `展开其余 ${n} 项（共 ${total} 项）`,
      showLess: '收起至 Top 8',
      cacheReadShort: '缓存读取',
      ttTokens: 'Token 总量',
      ttInOut: '输入 / 输出',
      ttCacheHit: '缓存命中',
      ttAvgSpeed: '平均速率',
      ttCost: '预估费用',
      liveTotalLabel: '总速率',
      liveOutLabel: '输出',
      nowLabel: '当前',
      monthLabel: (idx) => `${idx + 1}月`,
      weekdays: ['一', '', '三', '', '五', '', '日'],
      fleetCoresSub: (c, p) => `${c} 核 · ${p} 已配对`,
      fleetOnlineSub: (n) => `${n} 台在线`,
      weightedAvg: '加权均值',
      peerBannerPrefix: 'LAN 探针已开启:',
      kindLocal: '本机',
      kindOrcaEnv: 'Orca 环境',
      kindPaired: '已配对',
      kindLanPeer: 'LAN 节点',
      resCpu: 'CPU',
      resMemory: '内存',
      resNetwork: '网络',
      resDisk: '磁盘',
      resLoad: '负载',
      resFree: '可用',
      resSwap: '交换',
      footerStats: (b, p, m) => `${b} 个 Bot · ${p} 个项目 · ${m} 台机器`,
      toastExported: (f) => `已导出 ${f}`,
      toastMachinesRefreshed: '全部机器状态已刷新',
      toastMachineSaved: '已保存远程机器并触发探测',
      toastWideOpened: '已打开全宽大屏',
      toastOpenWorkspaceFailed: '无法打开工作区',
      titleToggleTheme: '切换深浅主题',
      titleExportCsv: '导出 CSV',
      titleRefresh: '刷新数据',
      titleOpenWide: '在 Orca 标签页打开全宽大屏',
      titleHeroExpand: '展开 / 收起 Token 明细',
      titleCurveStyle: '平滑曲线',
      titleBarStyle: '柱状图',
      titleLayoutTable: '清爽表格视图',
      titleLayoutGrid: '头像卡片网格',
      localMachine: '本机',
      addRemoteLanOption: '+ 添加局域网机器…',
      titleSelectMachine: '切换 Token 看板数据源机器',
      viewingRemote: (name) => `正在查看远程 · ${name}`,
      backToLocal: '切回本机',
      retryBtn: '重试',
      viewTokensBtn: '查看 Token',
      copyUrlBtn: '复制地址',
      copyTokenBtn: '复制 Token',
      toastCopiedUrl: '已复制局域网探针地址',
      toastCopiedToken: '已复制 Bearer Token',
      toastCopyFailed: '复制到剪贴板失败',
      remoteErrUnauthorized: 'Bearer Token 校验失败（401）— 请点击「编辑」核对对端 Token。',
      remoteErrUpgrade: '对端机器的 Pulse Monitor 版本较旧，暂不支持远程 Token 接口 — 请先更新至 v1.4.0+。',
      remoteErrUnreachable: '无法连接远程局域网节点 — 请确认对端 Orca 正在运行且已开启 LAN 探针服务。',
      peerBannerHint: "通过配对或 Token 共享本机指标与 Token 看板。",
      compTitle: 'Token 消耗占比',
      compModeContent: '按来源构成',
      compModeBilling: '按计费项',
      compModeTools: 'Top 工具',
      compToolCalls: '工具调用',
      compReasoning: '思考推理',
      compLlmOutput: 'LLM 回复',
      compUserPrompt: '用户输入',
      compSystemContext: '系统与指令',
      compToolCallCount: (n) => `${n} 次工具调用`,
      compEstHint: '按会话载荷估算',
      compBillingHint: '按计费项统计 Token 用量',
      compToolsShare: (calls, pct) => `${calls} 次调用 · 占总消耗 ${pct}%`,
      compNoTools: '当前时间范围内暂无工具调用记录',
      compCalls: (n) => `${n} 次`,
      detailCompLabel: '消耗构成'
    },
    'zh-TW': {
      wideBtn: '大螢幕',
      navTokens: 'Token 看板',
      navMachines: '機器監控',
      rangeToday: '今日',
      range7d: '7天',
      range30d: '30天',
      rangeAll: '全部',
      allAgents: '全部引擎',
      probeNow: '立即探測',
      addMachine: '新增機器',
      metricTotalTokens: '總 Token 消耗',
      metricLiveSpeed: '即時速度',
      metricEstCost: '預估費用',
      metricCacheHit: '快取命中率',
      subFreshInput: '新增輸入',
      subOutput: '輸出 Token',
      subCacheWrite: '快取寫入',
      subCacheRead: '快取讀取',
      chartTrend: '消耗趨勢',
      chartLive: '即時速率',
      chartHeatmap: '活躍熱力圖',
      tabBots: '按 Bot',
      tabProjects: '按專案',
      tabModels: '按模型',
      searchPlaceholder: '搜尋名稱 / 模型...',
      sortTokens: '依 Token 消耗',
      sortSpeed: '依即時速度',
      sortCost: '依預估費用',
      sortRecent: '依最近活躍',
      fleetMachines: '在線機器',
      fleetCpu: '叢集 CPU',
      fleetMem: '叢集記憶體',
      fleetNet: '即時網路吞吐',
      formAddTitle: '新增遠端機器監控',
      formBindTitle: '綁定遠端採集探針',
      fieldName: '機器名稱',
      fieldMode: '採集方式',
      modeSsh: 'SSH (Linux / macOS)',
      modeHttp: 'LAN Telemetry HTTP (跨平台 / Windows)',
      fieldTargetSsh: 'SSH 目標 (alias 或 user@host)',
      fieldTargetHttp: 'LAN Telemetry 位址 (http://ip:port/telemetry)',
      fieldToken: 'Bearer Token (對端設定中的 LAN Token)',
      placeholderName: '例如: prod-gpu-01 / studio-mac',
      placeholderToken: '貼上對端 Pulse Monitor 提供的 Token',
      cancel: '取消',
      saveProbe: '儲存並立即採集',
      openInOrca: '在 Orca 中開啟',
      bindProbe: '綁定探針',
      editProbe: '編輯',
      remove: '移除',
      noData: '目前篩選條件下無紀錄',
      justNow: '剛剛',
      minsAgo: (m) => `${m} 分鐘前`,
      hoursAgo: (h) => `${h} 小時前`,
      daysAgo: (d) => `${d} 天前`,
      statusOnline: '在線',
      statusDegraded: '僅 Orca',
      statusPaired: '已配對',
      statusOffline: '離線',
      syncing: '同步中...',
      syncedAt: (t) => `已同步 · ${t}`,
      retrying: (m) => `重試中… (${m})`,
      loadFailed: (m) => `載入失敗: ${m}`,
      peak: '峰值',
      avg: '均速',
      sessions: '工作階段',
      requests: '次請求',
      requestsLabel: '請求數',
      estNote: '含估算輸出',
      less: '少',
      more: '多',
      orcaMem: 'Orca 行程佔用',
      pairedHint: '已配對的 Orca 裝置 — 綁定 SSH 或區域網路探針即可即時採集 CPU、記憶體、網路與磁碟監控。',
      pairedStep1: '• Linux / macOS 機器：選擇 SSH 模式，填寫 SSH 別名或 user@ip',
      pairedStep2: "• 在對端啟用 LAN 探針並點選「允許配對」，再於此點選「連線至 LAN」。",
      liveNow: '即時',
      colBot: 'Bot / 模型',
      colProject: '專案 / 引擎',
      colModel: '模型 / 引擎',
      colTokens: 'Token 消耗',
      colSpeed: '速率',
      colCache: '快取 / 請求',
      colCost: '費用 / 活躍',
      otherGroup: '其他',
      showMore: (n, total) => `展開其餘 ${n} 項（共 ${total} 項）`,
      showLess: '收起至 Top 8',
      cacheReadShort: '快取讀取',
      ttTokens: 'Token 總量',
      ttInOut: '輸入 / 輸出',
      ttCacheHit: '快取命中',
      ttAvgSpeed: '平均速率',
      ttCost: '預估費用',
      liveTotalLabel: '總速率',
      liveOutLabel: '輸出',
      nowLabel: '現在',
      monthLabel: (idx) => `${idx + 1}月`,
      weekdays: ['一', '', '三', '', '五', '', '日'],
      fleetCoresSub: (c, p) => `${c} 核 · ${p} 已配對`,
      fleetOnlineSub: (n) => `${n} 台在線`,
      weightedAvg: '加權均值',
      peerBannerPrefix: 'LAN 探針已開啟:',
      kindLocal: '本機',
      kindOrcaEnv: 'Orca 環境',
      kindPaired: '已配對',
      kindLanPeer: 'LAN 節點',
      resCpu: 'CPU',
      resMemory: '記憶體',
      resNetwork: '網路',
      resDisk: '磁碟',
      resLoad: '負載',
      resFree: '可用',
      resSwap: '交換',
      footerStats: (b, p, m) => `${b} 個 Bot · ${p} 個專案 · ${m} 台機器`,
      toastExported: (f) => `已匯出 ${f}`,
      toastMachinesRefreshed: '全部機器狀態已重新整理',
      toastMachineSaved: '已儲存遠端機器並觸發探測',
      toastWideOpened: '已開啟全寬大螢幕',
      toastOpenWorkspaceFailed: '無法開啟工作區',
      titleToggleTheme: '切換深淺主題',
      titleExportCsv: '匯出 CSV',
      titleRefresh: '重新整理資料',
      titleOpenWide: '在 Orca 分頁開啟全寬大螢幕',
      titleHeroExpand: '展開 / 收起 Token 明細',
      titleCurveStyle: '平滑曲線',
      titleBarStyle: '長條圖',
      titleLayoutTable: '清爽表格檢視',
      titleLayoutGrid: '頭像卡片網格',
      localMachine: '本機',
      addRemoteLanOption: '+ 新增區域網路機器…',
      titleSelectMachine: '切換 Token 看板資料來源機器',
      viewingRemote: (name) => `正在檢視遠端 · ${name}`,
      backToLocal: '切回本機',
      retryBtn: '重試',
      viewTokensBtn: '檢視 Token',
      copyUrlBtn: '複製位址',
      copyTokenBtn: '複製 Token',
      toastCopiedUrl: '已複製區域網路探針位址',
      toastCopiedToken: '已複製 Bearer Token',
      toastCopyFailed: '無法複製到剪貼簿',
      remoteErrUnauthorized: 'Bearer Token 驗證失敗（401）— 請點擊「編輯」確認對端 Token。',
      remoteErrUpgrade: '對端機器的 Pulse Monitor 版本較舊，尚未支援遠端 Token 接口 — 請先更新至 v1.4.0+。',
      remoteErrUnreachable: '無法連線遠端區域網路節點 — 請確認對端 Orca 正在執行且已開啟 LAN 探針服務。',
      peerBannerHint: "透過配對或 Token 分享本機指標與 Token 看板。",
      compTitle: 'Token 消耗佔比',
      compModeContent: '依來源構成',
      compModeBilling: '依計費項',
      compModeTools: 'Top 工具',
      compToolCalls: '工具呼叫',
      compReasoning: '思考推理',
      compLlmOutput: 'LLM 回覆',
      compUserPrompt: '使用者輸入',
      compSystemContext: '系統與指令',
      compToolCallCount: (n) => `${n} 次工具呼叫`,
      compEstHint: '依工作階段載荷估算',
      compBillingHint: '依計費項統計 Token 用量',
      compToolsShare: (calls, pct) => `${calls} 次呼叫 · 佔總消耗 ${pct}%`,
      compNoTools: '目前時間範圍內尚無工具呼叫紀錄',
      compCalls: (n) => `${n} 次`,
      detailCompLabel: '消耗構成'
    },
    ja: {
      wideBtn: 'ワイド',
      navTokens: 'トークン',
      navMachines: 'マシン監視',
      rangeToday: '今日',
      range7d: '7日',
      range30d: '30日',
      rangeAll: '全期間',
      allAgents: 'すべてのエンジン',
      probeNow: '今すぐ計測',
      addMachine: 'マシン追加',
      metricTotalTokens: '総トークン数',
      metricLiveSpeed: 'リアルタイム速度',
      metricEstCost: '推定コスト',
      metricCacheHit: 'キャッシュヒット率',
      subFreshInput: '新規入力',
      subOutput: '出力トークン',
      subCacheWrite: 'キャッシュ書込',
      subCacheRead: 'キャッシュ読込',
      chartTrend: '推移',
      chartLive: 'リアルタイム',
      chartHeatmap: 'ヒートマップ',
      tabBots: 'Bot別',
      tabProjects: 'プロジェクト別',
      tabModels: 'モデル別',
      searchPlaceholder: '名前 / モデルで検索...',
      sortTokens: 'トークン順',
      sortSpeed: 'リアルタイム速度順',
      sortCost: 'コスト順',
      sortRecent: '最近のアクティブ順',
      fleetMachines: 'オンラインマシン',
      fleetCpu: 'フリート CPU',
      fleetMem: 'フリートメモリ',
      fleetNet: 'ネットワーク I/O',
      formAddTitle: 'リモートマシンを追加',
      formBindTitle: 'リモートプローブを紐付け',
      fieldName: 'マシン名',
      fieldMode: '収集方式',
      modeSsh: 'SSH (Linux / macOS)',
      modeHttp: 'LAN Telemetry HTTP (クロスプラットフォーム / Windows)',
      fieldTargetSsh: 'SSH 接続先 (alias または user@host)',
      fieldTargetHttp: 'LAN Telemetry URL (http://ip:port/telemetry)',
      fieldToken: 'Bearer Token (相手側 LAN Token)',
      placeholderName: '例: prod-gpu-01 / studio-mac',
      placeholderToken: '相手側 Pulse Monitor の Token を貼り付け',
      cancel: 'キャンセル',
      saveProbe: '保存して計測',
      openInOrca: 'Orca で開く',
      bindProbe: 'プローブ設定',
      editProbe: '編集',
      remove: '削除',
      noData: '該当するデータがありません',
      justNow: 'たった今',
      minsAgo: (m) => `${m}分前`,
      hoursAgo: (h) => `${h}時間前`,
      daysAgo: (d) => `${d}日前`,
      statusOnline: 'オンライン',
      statusDegraded: 'Orca のみ',
      statusPaired: 'ペア済',
      statusOffline: 'オフライン',
      syncing: '同期中...',
      syncedAt: (t) => `同期済 · ${t}`,
      retrying: (m) => `再試行中… (${m})`,
      loadFailed: (m) => `読み込み失敗: ${m}`,
      peak: 'ピーク',
      avg: '平均',
      sessions: 'セッション',
      requests: '件',
      requestsLabel: 'リクエスト',
      estNote: '推定出力を含む',
      less: '少',
      more: '多',
      orcaMem: 'Orca アプリメモリ',
      pairedHint: 'ペア済みの Orca デバイス — SSH または LAN Telemetry を設定すると CPU・メモリ・ネットワーク・ディスクをリアルタイム監視できます。',
      pairedStep1: '• Linux / macOS: SSH モードを選び、SSH エイリアスまたは user@host を入力',
      pairedStep2: "• 共有側で LAN 計測を有効にし「ペアリングを許可」、こちらで「LAN 接続」を選択してください。",
      liveNow: 'ライブ',
      colBot: 'Bot / モデル',
      colProject: 'プロジェクト / エンジン',
      colModel: 'モデル / プロバイダ',
      colTokens: 'トークン',
      colSpeed: '速度',
      colCache: 'キャッシュ / 件数',
      colCost: 'コスト / 更新',
      otherGroup: 'その他',
      showMore: (n, total) => `残り ${n} 件を表示（全 ${total} 件）`,
      showLess: 'Top 8 に折りたたむ',
      cacheReadShort: '読込',
      ttTokens: 'トークン',
      ttInOut: '入力 / 出力',
      ttCacheHit: 'キャッシュ率',
      ttAvgSpeed: '平均速度',
      ttCost: 'コスト',
      liveTotalLabel: '合計',
      liveOutLabel: '出力',
      nowLabel: '現在',
      monthLabel: (idx) => `${idx + 1}月`,
      weekdays: ['月', '', '水', '', '金', '', '日'],
      fleetCoresSub: (c, p) => `${c} コア · ${p} ペア済`,
      fleetOnlineSub: (n) => `${n} 台オンライン`,
      weightedAvg: '加重平均',
      peerBannerPrefix: 'LAN Telemetry 有効:',
      kindLocal: 'ローカル',
      kindOrcaEnv: 'Orca 環境',
      kindPaired: 'ペア済',
      kindLanPeer: 'LAN ピア',
      resCpu: 'CPU',
      resMemory: 'メモリ',
      resNetwork: 'ネットワーク',
      resDisk: 'ディスク',
      resLoad: 'Load',
      resFree: '空き',
      resSwap: 'Swap',
      footerStats: (b, p, m) => `${b} Bot · ${p} プロジェクト · ${m} マシン`,
      toastExported: (f) => `${f} をエクスポートしました`,
      toastMachinesRefreshed: 'すべてのマシン情報を更新しました',
      toastMachineSaved: 'リモートマシンを保存し計測を開始しました',
      toastWideOpened: 'ワイドダッシュボードを開きました',
      toastOpenWorkspaceFailed: 'ワークスペースを開けませんでした',
      titleToggleTheme: 'ライト / ダーク切替',
      titleExportCsv: 'CSV エクスポート',
      titleRefresh: '更新',
      titleOpenWide: 'Orca タブでワイド画面を開く',
      titleHeroExpand: 'トークン内訳を開閉',
      titleCurveStyle: 'スムーズ曲線',
      titleBarStyle: '棒グラフ',
      titleLayoutTable: 'テーブル表示',
      titleLayoutGrid: 'アバターグリッド',
      localMachine: 'このマシン',
      addRemoteLanOption: '+ LAN マシンを追加…',
      titleSelectMachine: 'トークン看板の接続先マシンを切替',
      viewingRemote: (name) => `リモート表示中 · ${name}`,
      backToLocal: 'ローカルへ戻る',
      retryBtn: '再試行',
      viewTokensBtn: 'トークン表示',
      copyUrlBtn: 'URL をコピー',
      copyTokenBtn: 'Token をコピー',
      toastCopiedUrl: 'LAN エンドポイント URL をコピーしました',
      toastCopiedToken: 'Bearer Token をコピーしました',
      toastCopyFailed: 'クリップボードへのコピーに失敗しました',
      remoteErrUnauthorized: 'Bearer Token が拒否されました (401) — 編集画面で Token を確認してください。',
      remoteErrUpgrade: 'リモート側の Pulse Monitor が旧バージョンのため /tokens に対応していません — v1.4.0+ へ更新してください。',
      remoteErrUnreachable: 'LAN ピアに接続できません — リモート側で Pulse Monitor が起動し LAN エンドポイントが有効か確認してください。',
      peerBannerHint: "ペアリングまたはトークンで指標とトークンダッシュボードを共有します。",
      compTitle: 'トークン内訳',
      compModeContent: 'ソース別',
      compModeBilling: '課金別',
      compModeTools: 'Top ツール',
      compToolCalls: 'ツール呼び出し',
      compReasoning: '推論・思考',
      compLlmOutput: 'LLM 応答',
      compUserPrompt: 'ユーザー入力',
      compSystemContext: 'システム・指示',
      compToolCallCount: (n) => `${n} 回ツール呼び出し`,
      compEstHint: 'セッション負荷から推定',
      compBillingHint: '課金区分ごとのトークン数',
      compToolsShare: (calls, pct) => `${calls} 回 · 全体の ${pct}%`,
      compNoTools: 'この期間にツール呼び出し記録はありません',
      compCalls: (n) => `${n} 回`,
      detailCompLabel: '消費内訳'
    },
    ko: {
      wideBtn: '와이드',
      navTokens: '토큰',
      navMachines: '머신 모니터',
      rangeToday: '오늘',
      range7d: '7일',
      range30d: '30일',
      rangeAll: '전체',
      allAgents: '전체 엔진',
      probeNow: '지금 측정',
      addMachine: '머신 추가',
      metricTotalTokens: '총 토큰 사용량',
      metricLiveSpeed: '실시간 속도',
      metricEstCost: '예상 비용',
      metricCacheHit: '캐시 적중률',
      subFreshInput: '신규 입력',
      subOutput: '출력 토큰',
      subCacheWrite: '캐시 쓰기',
      subCacheRead: '캐시 읽기',
      chartTrend: '추세',
      chartLive: '실시간 속도',
      chartHeatmap: '히트맵',
      tabBots: 'Bot별',
      tabProjects: '프로젝트별',
      tabModels: '모델별',
      searchPlaceholder: '이름 / 모델 검색...',
      sortTokens: '토큰 순',
      sortSpeed: '실시간 속도 순',
      sortCost: '비용 순',
      sortRecent: '최근 활동 순',
      fleetMachines: '온라인 머신',
      fleetCpu: '클러스터 CPU',
      fleetMem: '클러스터 메모리',
      fleetNet: '네트워크 I/O',
      formAddTitle: '원격 머신 추가',
      formBindTitle: '원격 프로브 연결',
      fieldName: '머신 이름',
      fieldMode: '수집 방식',
      modeSsh: 'SSH (Linux / macOS)',
      modeHttp: 'LAN Telemetry HTTP (크로스 플랫폼 / Windows)',
      fieldTargetSsh: 'SSH 대상 (alias 또는 user@host)',
      fieldTargetHttp: 'LAN Telemetry URL (http://ip:port/telemetry)',
      fieldToken: 'Bearer Token (상대 LAN Token)',
      placeholderName: '예: prod-gpu-01 / studio-mac',
      placeholderToken: '상대 Pulse Monitor의 LAN Token 붙여넣기',
      cancel: '취소',
      saveProbe: '저장 및 측정',
      openInOrca: 'Orca에서 열기',
      bindProbe: '프로브 연결',
      editProbe: '편집',
      remove: '삭제',
      noData: '해당 기간에 기록이 없습니다',
      justNow: '방금',
      minsAgo: (m) => `${m}분 전`,
      hoursAgo: (h) => `${h}시간 전`,
      daysAgo: (d) => `${d}일 전`,
      statusOnline: '온라인',
      statusDegraded: 'Orca 전용',
      statusPaired: '페어링됨',
      statusOffline: '오프라인',
      syncing: '동기화 중...',
      syncedAt: (t) => `동기화 · ${t}`,
      retrying: (m) => `재시도 중… (${m})`,
      loadFailed: (m) => `불러오기 실패: ${m}`,
      peak: '최고',
      avg: '평균',
      sessions: '세션',
      requests: '회 요청',
      requestsLabel: '요청 수',
      estNote: '추정 출력 포함',
      less: '적음',
      more: '많음',
      orcaMem: 'Orca 앱 메모리',
      pairedHint: '페어링된 Orca 기기 — SSH 또는 LAN Telemetry를 연결하면 CPU, 메모리, 네트워크, 디스크를 실시간 모니터링할 수 있습니다.',
      pairedStep1: '• Linux / macOS: SSH 모드를 선택하고 SSH 별칭 또는 user@host 입력',
      pairedStep2: "• 상대 기기에서 LAN 수집을 켜고 ‘페어링 허용’을 누른 뒤 여기에서 ‘LAN 연결’을 누르세요.",
      liveNow: '실시간',
      colBot: 'Bot / 모델',
      colProject: '프로젝트 / 엔진',
      colModel: '모델 / 제공자',
      colTokens: '토큰',
      colSpeed: '속도',
      colCache: '캐시 / 요청',
      colCost: '비용 / 활동',
      otherGroup: '기타',
      showMore: (n, total) => `나머지 ${n}개 더 보기 (총 ${total}개)`,
      showLess: 'Top 8로 접기',
      cacheReadShort: '읽기',
      ttTokens: '토큰',
      ttInOut: '입력 / 출력',
      ttCacheHit: '캐시 적중',
      ttAvgSpeed: '평균 속도',
      ttCost: '비용',
      liveTotalLabel: '합계',
      liveOutLabel: '출력',
      nowLabel: '현재',
      monthLabel: (idx) => `${idx + 1}월`,
      weekdays: ['월', '', '수', '', '금', '', '일'],
      fleetCoresSub: (c, p) => `${c} 코어 · ${p} 페어링`,
      fleetOnlineSub: (n) => `${n}대 온라인`,
      weightedAvg: '가중 평균',
      peerBannerPrefix: 'LAN Telemetry 활성화:',
      kindLocal: '로컬',
      kindOrcaEnv: 'Orca 환경',
      kindPaired: '페어링됨',
      kindLanPeer: 'LAN 피어',
      resCpu: 'CPU',
      resMemory: '메모리',
      resNetwork: '네트워크',
      resDisk: '디스크',
      resLoad: 'Load',
      resFree: '여유',
      resSwap: '스왑',
      footerStats: (b, p, m) => `${b} 봇 · ${p} 프로젝트 · ${m} 머신`,
      toastExported: (f) => `${f} 내보내기 완료`,
      toastMachinesRefreshed: '모든 머신 상태를 새로고침했습니다',
      toastMachineSaved: '원격 머신을 저장하고 측정을 시작했습니다',
      toastWideOpened: '와이드 대시보드를 열었습니다',
      toastOpenWorkspaceFailed: '워크스페이스를 열 수 없습니다',
      titleToggleTheme: '라이트 / 다크 테마 전환',
      titleExportCsv: 'CSV 내보내기',
      titleRefresh: '새로고침',
      titleOpenWide: 'Orca 탭에서 와이드 대시보드 열기',
      titleHeroExpand: '토큰 세부 내역 펼치기 / 접기',
      titleCurveStyle: '부드러운 곡선',
      titleBarStyle: '막대 차트',
      titleLayoutTable: '테이블 보기',
      titleLayoutGrid: '아바타 카드 그리드',
      localMachine: '이 머신',
      addRemoteLanOption: '+ 원격 LAN 머신 추가…',
      titleSelectMachine: '토큰 대시보드 대상 머신 전환',
      viewingRemote: (name) => `원격 보기 · ${name}`,
      backToLocal: '로컬로 돌아가기',
      retryBtn: '재시도',
      viewTokensBtn: '토큰 보기',
      copyUrlBtn: 'URL 복사',
      copyTokenBtn: 'Token 복사',
      toastCopiedUrl: 'LAN 엔드포인트 URL을 복사했습니다',
      toastCopiedToken: 'Bearer Token을 복사했습니다',
      toastCopyFailed: '클립보드 복사에 실패했습니다',
      remoteErrUnauthorized: 'Bearer Token 인증 실패 (401) — 편집에서 토큰을 확인하세요.',
      remoteErrUpgrade: '원격 머신의 Pulse Monitor 버전이 낮아 /tokens를 지원하지 않습니다 — v1.4.0+로 업데이트하세요.',
      remoteErrUnreachable: '원격 LAN 피어에 연결할 수 없습니다 — 원격 Orca 실행 여부 및 LAN 엔드포인트 설정을 확인하세요.',
      peerBannerHint: "페어링 또는 토큰으로 지표와 토큰 대시보드를 공유합니다.",
      compTitle: '토큰 소비 비중',
      compModeContent: '출처별',
      compModeBilling: '과금별',
      compModeTools: 'Top 도구',
      compToolCalls: '도구 호출',
      compReasoning: '추론/사고',
      compLlmOutput: 'LLM 응답',
      compUserPrompt: '사용자 입력',
      compSystemContext: '시스템/지침',
      compToolCallCount: (n) => `도구 호출 ${n}회`,
      compEstHint: '세션 페이로드 기반 추정',
      compBillingHint: '과금 항목별 토큰 사용량',
      compToolsShare: (calls, pct) => `${calls}회 호출 · 전체의 ${pct}%`,
      compNoTools: '이 기간에 기록된 도구 호출이 없습니다',
      compCalls: (n) => `${n}회`,
      detailCompLabel: '소비 구성'
    },
    de: {
      wideBtn: 'Vollbild',
      navTokens: 'Tokens',
      navMachines: 'Maschinen',
      rangeToday: 'Heute',
      range7d: '7T',
      range30d: '30T',
      rangeAll: 'Alle',
      allAgents: 'Alle Engines',
      probeNow: 'Jetzt prüfen',
      addMachine: 'Maschine +',
      metricTotalTokens: 'Gesamt-Tokens',
      metricLiveSpeed: 'Live-Tempo',
      metricEstCost: 'Gesch. Kosten',
      metricCacheHit: 'Cache-Treffer',
      subFreshInput: 'Neuer Input',
      subOutput: 'Output-Tokens',
      subCacheWrite: 'Cache-Write',
      subCacheRead: 'Cache-Read',
      chartTrend: 'Trend',
      chartLive: 'Live-Tempo',
      chartHeatmap: 'Heatmap',
      tabBots: 'Bots',
      tabProjects: 'Projekte',
      tabModels: 'Modelle',
      searchPlaceholder: 'Name / Modell suchen...',
      sortTokens: 'Nach Tokens',
      sortSpeed: 'Nach Live-Tempo',
      sortCost: 'Nach Kosten',
      sortRecent: 'Nach Aktivität',
      fleetMachines: 'Maschinen Online',
      fleetCpu: 'Flotten-CPU',
      fleetMem: 'Flotten-RAM',
      fleetNet: 'Netzwerk I/O',
      formAddTitle: 'Remote-Maschine hinzufügen',
      formBindTitle: 'Remote-Probe verbinden',
      fieldName: 'Maschinenname',
      fieldMode: 'Abfragemodus',
      modeSsh: 'SSH (Linux / macOS)',
      modeHttp: 'LAN Telemetry HTTP (Plattformübergreifend / Windows)',
      fieldTargetSsh: 'SSH-Ziel (Alias oder user@host)',
      fieldTargetHttp: 'LAN Telemetry URL (http://ip:port/telemetry)',
      fieldToken: 'Bearer Token (Peer LAN Token)',
      placeholderName: 'z.B. prod-gpu-01 / studio-mac',
      placeholderToken: 'LAN Telemetry Token des Peers einfügen',
      cancel: 'Abbrechen',
      saveProbe: 'Speichern & prüfen',
      openInOrca: 'In Orca öffnen',
      bindProbe: 'Probe verbinden',
      editProbe: 'Bearbeiten',
      remove: 'Entfernen',
      noData: 'Keine Einträge in diesem Zeitraum',
      justNow: 'Gerade eben',
      minsAgo: (m) => `vor ${m} Min.`,
      hoursAgo: (h) => `vor ${h} Std.`,
      daysAgo: (d) => `vor ${d} T.`,
      statusOnline: 'Online',
      statusDegraded: 'Nur Orca',
      statusPaired: 'Gekoppelt',
      statusOffline: 'Offline',
      syncing: 'Synchronisiere...',
      syncedAt: (t) => `Sync · ${t}`,
      retrying: (m) => `Erneut versuchen… (${m})`,
      loadFailed: (m) => `Ladefehler: ${m}`,
      peak: 'Spitze',
      avg: 'Ø',
      sessions: 'Sitzungen',
      requests: 'Anfr.',
      requestsLabel: 'Anfragen',
      estNote: 'inkl. gesch. Output',
      less: 'Weniger',
      more: 'Mehr',
      orcaMem: 'Orca-App-RAM',
      pairedHint: 'Gekoppeltes Orca-Gerät — SSH oder LAN Telemetry verbinden, um CPU, RAM, Netzwerk & Festplatte live anzuzeigen.',
      pairedStep1: '• Linux / macOS: SSH-Modus wählen und Alias oder user@host eingeben',
      pairedStep2: "• Am Ziel LAN-Telemetrie aktivieren und „Kopplung erlauben“ wählen, dann hier „Per LAN verbinden“.",
      liveNow: 'Live',
      colBot: 'Bot / Modell',
      colProject: 'Projekt / Engine',
      colModel: 'Modell / Anbieter',
      colTokens: 'Tokens',
      colSpeed: 'Tempo',
      colCache: 'Cache / Anfr.',
      colCost: 'Kosten / Aktiv',
      otherGroup: 'Andere',
      showMore: (n, total) => `${n} weitere anzeigen (${total} gesamt)`,
      showLess: 'Auf Top 8 reduzieren',
      cacheReadShort: 'gelesen',
      ttTokens: 'Tokens',
      ttInOut: 'Ein / Aus',
      ttCacheHit: 'Cache-Treffer',
      ttAvgSpeed: 'Ø Tempo',
      ttCost: 'Kosten',
      liveTotalLabel: 'Gesamt',
      liveOutLabel: 'Output',
      nowLabel: 'JETZT',
      monthLabel: (idx) => MONTHS_DE[idx] || String(idx + 1),
      weekdays: ['Mo', '', 'Mi', '', 'Fr', '', 'So'],
      fleetCoresSub: (c, p) => `${c} Kerne · ${p} gekoppelt`,
      fleetOnlineSub: (n) => `${n} online`,
      weightedAvg: 'gew. Mittel',
      peerBannerPrefix: 'LAN Telemetry aktiv:',
      kindLocal: 'Lokal',
      kindOrcaEnv: 'Orca Env',
      kindPaired: 'Gekoppelt',
      kindLanPeer: 'LAN Peer',
      resCpu: 'CPU',
      resMemory: 'SPEICHER',
      resNetwork: 'NETZWERK',
      resDisk: 'FESTPLATTE',
      resLoad: 'Last',
      resFree: 'frei',
      resSwap: 'Swap',
      footerStats: (b, p, m) => `${b} Bots · ${p} Projekte · ${m} Maschinen`,
      toastExported: (f) => `${f} exportiert`,
      toastMachinesRefreshed: 'Alle Maschinendaten aktualisiert',
      toastMachineSaved: 'Remote-Maschine gespeichert & geprüft',
      toastWideOpened: 'Vollbild-Dashboard geöffnet',
      toastOpenWorkspaceFailed: 'Workspace konnte nicht geöffnet werden',
      titleToggleTheme: 'Hell / Dunkel wechseln',
      titleExportCsv: 'CSV exportieren',
      titleRefresh: 'Aktualisieren',
      titleOpenWide: 'Vollbild-Dashboard im Orca-Tab öffnen',
      titleHeroExpand: 'Token-Details ein-/ausklappen',
      titleCurveStyle: 'Glatte Kurve',
      titleBarStyle: 'Balkendiagramm',
      titleLayoutTable: 'Tabellenansicht',
      titleLayoutGrid: 'Avatar-Kartenraster',
      localMachine: 'Dieses Gerät',
      addRemoteLanOption: '+ LAN-Maschine hinzufügen…',
      titleSelectMachine: 'Maschine für Token-Dashboard wählen',
      viewingRemote: (name) => `Remote-Ansicht · ${name}`,
      backToLocal: 'Lokal anzeigen',
      retryBtn: 'Erneut versuchen',
      viewTokensBtn: 'Tokens ansehen',
      copyUrlBtn: 'URL kopieren',
      copyTokenBtn: 'Token kopieren',
      toastCopiedUrl: 'LAN-Endpunkt-URL kopiert',
      toastCopiedToken: 'Bearer Token kopiert',
      toastCopyFailed: 'Kopieren in Zwischenablage fehlgeschlagen',
      remoteErrUnauthorized: 'Bearer Token abgelehnt (401) — Token in den Probe-Einstellungen prüfen.',
      remoteErrUpgrade: 'Remote-Maschine nutzt eine ältere Orca-Monitor-Version ohne /tokens — bitte auf v1.4.0+ aktualisieren.',
      remoteErrUnreachable: 'Remote-LAN-Peer nicht erreichbar — prüfen, ob Pulse Monitor läuft und der LAN-Endpunkt aktiv ist.',
      peerBannerHint: "Systemdaten und Token-Dashboard per Kopplung oder Token teilen.",
      compTitle: 'Token-Anteile',
      compModeContent: 'Nach Quelle',
      compModeBilling: 'Abrechnung',
      compModeTools: 'Top-Tools',
      compToolCalls: 'Tool-Aufrufe',
      compReasoning: 'Reasoning',
      compLlmOutput: 'LLM-Antwort',
      compUserPrompt: 'Nutzer-Prompt',
      compSystemContext: 'System & Regeln',
      compToolCallCount: (n) => `${n} Tool-Aufrufe`,
      compEstHint: 'Aus Sitzungsdaten geschätzt',
      compBillingHint: 'Token nach Abrechnungskategorie',
      compToolsShare: (calls, pct) => `${calls} Aufrufe · ${pct}% gesamt`,
      compNoTools: 'Keine Tool-Aufrufe in diesem Zeitraum',
      compCalls: (n) => `${n}×`,
      detailCompLabel: 'Verbrauchsanteil'
    },
    fr: {
      wideBtn: 'Plein écran',
      navTokens: 'Tokens',
      navMachines: 'Machines',
      rangeToday: "Aujourd'hui",
      range7d: '7j',
      range30d: '30j',
      rangeAll: 'Tout',
      allAgents: 'Tous moteurs',
      probeNow: 'Sonder',
      addMachine: 'Ajouter',
      metricTotalTokens: 'Total Tokens',
      metricLiveSpeed: 'Vitesse live',
      metricEstCost: 'Coût estimé',
      metricCacheHit: 'Taux de cache',
      subFreshInput: 'Entrée fraîche',
      subOutput: 'Tokens sortie',
      subCacheWrite: 'Écriture cache',
      subCacheRead: 'Lecture cache',
      chartTrend: 'Tendance',
      chartLive: 'Temps réel',
      chartHeatmap: 'Heatmap',
      tabBots: 'Bots',
      tabProjects: 'Projets',
      tabModels: 'Modèles',
      searchPlaceholder: 'Rechercher nom / modèle...',
      sortTokens: 'Par tokens',
      sortSpeed: 'Par vitesse live',
      sortCost: 'Par coût',
      sortRecent: 'Par activité',
      fleetMachines: 'Machines en ligne',
      fleetCpu: 'CPU Flotte',
      fleetMem: 'RAM Flotte',
      fleetNet: 'Réseau I/O',
      formAddTitle: 'Ajouter une machine distante',
      formBindTitle: 'Lier une sonde distante',
      fieldName: 'Nom de la machine',
      fieldMode: 'Mode de collecte',
      modeSsh: 'SSH (Linux / macOS)',
      modeHttp: 'LAN Telemetry HTTP (Multiplateforme / Windows)',
      fieldTargetSsh: 'Cible SSH (alias ou user@host)',
      fieldTargetHttp: 'URL LAN Telemetry (http://ip:port/telemetry)',
      fieldToken: 'Bearer Token (Token LAN du pair)',
      placeholderName: 'ex. prod-gpu-01 / studio-mac',
      placeholderToken: 'Collez le Token LAN Telemetry du pair',
      cancel: 'Annuler',
      saveProbe: 'Enregistrer & sonder',
      openInOrca: 'Ouvrir dans Orca',
      bindProbe: 'Lier la sonde',
      editProbe: 'Modifier',
      remove: 'Supprimer',
      noData: 'Aucune donnée sur cette période',
      justNow: "À l'instant",
      minsAgo: (m) => `il y a ${m} min`,
      hoursAgo: (h) => `il y a ${h} h`,
      daysAgo: (d) => `il y a ${d} j`,
      statusOnline: 'En ligne',
      statusDegraded: 'Orca seul',
      statusPaired: 'Appairé',
      statusOffline: 'Hors ligne',
      syncing: 'Synchronisation...',
      syncedAt: (t) => `Sync · ${t}`,
      retrying: (m) => `Nouvelle tentative… (${m})`,
      loadFailed: (m) => `Échec du chargement : ${m}`,
      peak: 'Pic',
      avg: 'Moy.',
      sessions: 'sessions',
      requests: 'req.',
      requestsLabel: 'Requêtes',
      estNote: 'sortie est. incl.',
      less: 'Moins',
      more: 'Plus',
      orcaMem: 'RAM App Orca',
      pairedHint: 'Pair Orca appairé — liez une cible SSH ou LAN Telemetry pour suivre CPU, RAM, réseau et disque en direct.',
      pairedStep1: '• Linux / macOS : choisissez SSH et saisissez un alias ou user@host',
      pairedStep2: "• Sur l’autre appareil, activez la télémétrie LAN et autorisez le jumelage. Cliquez ici sur « Connexion LAN ».",
      liveNow: 'Live',
      colBot: 'Bot / Modèle',
      colProject: 'Projet / Moteur',
      colModel: 'Modèle / Fourn.',
      colTokens: 'Tokens',
      colSpeed: 'Vitesse',
      colCache: 'Cache / Req.',
      colCost: 'Coût / Actif',
      otherGroup: 'Autres',
      showMore: (n, total) => `Afficher ${n} de plus (${total} au total)`,
      showLess: 'Réduire au Top 8',
      cacheReadShort: 'lu',
      ttTokens: 'Tokens',
      ttInOut: 'Entrée / Sortie',
      ttCacheHit: 'Cache',
      ttAvgSpeed: 'Vitesse moy.',
      ttCost: 'Coût',
      liveTotalLabel: 'Total',
      liveOutLabel: 'Sortie',
      nowLabel: 'DIRECT',
      monthLabel: (idx) => MONTHS_FR[idx] || String(idx + 1),
      weekdays: ['Lun', '', 'Mer', '', 'Ven', '', 'Dim'],
      fleetCoresSub: (c, p) => `${c} cœurs · ${p} appairés`,
      fleetOnlineSub: (n) => `${n} en ligne`,
      weightedAvg: 'moy. pondérée',
      peerBannerPrefix: 'LAN Telemetry activé :',
      kindLocal: 'Local',
      kindOrcaEnv: 'Env Orca',
      kindPaired: 'Appairé',
      kindLanPeer: 'Pair LAN',
      resCpu: 'CPU',
      resMemory: 'MÉMOIRE',
      resNetwork: 'RÉSEAU',
      resDisk: 'DISQUE',
      resLoad: 'Charge',
      resFree: 'libre',
      resSwap: 'swap',
      footerStats: (b, p, m) => `${b} bots · ${p} projets · ${m} machines`,
      toastExported: (f) => `${f} exporté`,
      toastMachinesRefreshed: 'Toutes les machines ont été actualisées',
      toastMachineSaved: 'Machine distante enregistrée et sondée',
      toastWideOpened: 'Tableau de bord plein écran ouvert',
      toastOpenWorkspaceFailed: "Impossible d'ouvrir l'espace de travail",
      titleToggleTheme: 'Changer de thème',
      titleExportCsv: 'Exporter en CSV',
      titleRefresh: 'Actualiser',
      titleOpenWide: 'Ouvrir le tableau plein écran dans un onglet Orca',
      titleHeroExpand: 'Afficher / masquer le détail des tokens',
      titleCurveStyle: 'Courbe lissée',
      titleBarStyle: 'Histogramme',
      titleLayoutTable: 'Vue tableau',
      titleLayoutGrid: 'Grille avatars',
      localMachine: 'Cet appareil',
      addRemoteLanOption: '+ Ajouter une machine LAN…',
      titleSelectMachine: 'Choisir la machine pour le tableau de bord Tokens',
      viewingRemote: (name) => `Vue distante · ${name}`,
      backToLocal: 'Revenir en local',
      retryBtn: 'Réessayer',
      viewTokensBtn: 'Voir les tokens',
      copyUrlBtn: "Copier l'URL",
      copyTokenBtn: 'Copier le Token',
      toastCopiedUrl: 'URL LAN copiée',
      toastCopiedToken: 'Bearer Token copié',
      toastCopyFailed: 'Impossible de copier dans le presse-papiers',
      remoteErrUnauthorized: 'Bearer Token refusé (401) — vérifiez le jeton dans Modifier.',
      remoteErrUpgrade: 'La machine distante exécute une version plus ancienne sans /tokens — mettez à jour vers v1.4.0+.',
      remoteErrUnreachable: 'Pair LAN inaccessible — vérifiez que Pulse Monitor tourne et que le point LAN est activé.',
      peerBannerHint: "Partage des mesures et du tableau de bord par jumelage ou jeton.",
      compTitle: 'Répartition Tokens',
      compModeContent: 'Par source',
      compModeBilling: 'Facturation',
      compModeTools: 'Top outils',
      compToolCalls: 'Appels outils',
      compReasoning: 'Raisonnement',
      compLlmOutput: 'Réponse LLM',
      compUserPrompt: 'Prompt utilisateur',
      compSystemContext: 'Système & règles',
      compToolCallCount: (n) => `${n} appels outils`,
      compEstHint: 'Estimé depuis les sessions',
      compBillingHint: 'Tokens par catégorie tarifaire',
      compToolsShare: (calls, pct) => `${calls} appels · ${pct}% du total`,
      compNoTools: 'Aucun appel outil sur cette période',
      compCalls: (n) => `${n}×`,
      detailCompLabel: 'Répartition'
    },
    es: {
      wideBtn: 'Amplia',
      navTokens: 'Tokens',
      navMachines: 'Máquinas',
      rangeToday: 'Hoy',
      range7d: '7d',
      range30d: '30d',
      rangeAll: 'Todo',
      allAgents: 'Todos los motores',
      probeNow: 'Sondear',
      addMachine: 'Añadir',
      metricTotalTokens: 'Tokens totales',
      metricLiveSpeed: 'Velocidad real',
      metricEstCost: 'Coste est.',
      metricCacheHit: 'Aciertos caché',
      subFreshInput: 'Entrada nueva',
      subOutput: 'Tokens salida',
      subCacheWrite: 'Escritura caché',
      subCacheRead: 'Lectura caché',
      chartTrend: 'Tendencia',
      chartLive: 'Tiempo real',
      chartHeatmap: 'Mapa de calor',
      tabBots: 'Bots',
      tabProjects: 'Proyectos',
      tabModels: 'Modelos',
      searchPlaceholder: 'Buscar nombre / modelo...',
      sortTokens: 'Por tokens',
      sortSpeed: 'Por velocidad real',
      sortCost: 'Por coste',
      sortRecent: 'Por actividad',
      fleetMachines: 'Máquinas en línea',
      fleetCpu: 'CPU Flota',
      fleetMem: 'RAM Flota',
      fleetNet: 'Red I/O',
      formAddTitle: 'Añadir máquina remota',
      formBindTitle: 'Vincular sonda remota',
      fieldName: 'Nombre de máquina',
      fieldMode: 'Modo de sonda',
      modeSsh: 'SSH (Linux / macOS)',
      modeHttp: 'LAN Telemetry HTTP (Multiplataforma / Windows)',
      fieldTargetSsh: 'Destino SSH (alias o user@host)',
      fieldTargetHttp: 'URL LAN Telemetry (http://ip:port/telemetry)',
      fieldToken: 'Bearer Token (Token LAN del par)',
      placeholderName: 'ej. prod-gpu-01 / studio-mac',
      placeholderToken: 'Pega el Token LAN Telemetry del par',
      cancel: 'Cancelar',
      saveProbe: 'Guardar y sondear',
      openInOrca: 'Abrir en Orca',
      bindProbe: 'Vincular sonda',
      editProbe: 'Editar',
      remove: 'Eliminar',
      noData: 'Sin registros en este periodo',
      justNow: 'Ahora mismo',
      minsAgo: (m) => `hace ${m} min`,
      hoursAgo: (h) => `hace ${h} h`,
      daysAgo: (d) => `hace ${d} d`,
      statusOnline: 'En línea',
      statusDegraded: 'Solo Orca',
      statusPaired: 'Emparejado',
      statusOffline: 'Sin conexión',
      syncing: 'Sincronizando...',
      syncedAt: (t) => `Sincr. · ${t}`,
      retrying: (m) => `Reintentando… (${m})`,
      loadFailed: (m) => `Error al cargar: ${m}`,
      peak: 'Pico',
      avg: 'Prom.',
      sessions: 'sesiones',
      requests: 'pet.',
      requestsLabel: 'Peticiones',
      estNote: 'incl. salida est.',
      less: 'Menos',
      more: 'Más',
      orcaMem: 'RAM de Orca',
      pairedHint: 'Dispositivo Orca emparejado — vincula SSH o LAN Telemetry para monitorizar CPU, memoria, red y disco en tiempo real.',
      pairedStep1: '• Linux / macOS: elige SSH e introduce un alias o user@host',
      pairedStep2: "• Activa la telemetría LAN y permite la vinculación en el otro equipo. Pulsa «Conectar por LAN» aquí.",
      liveNow: 'Live',
      colBot: 'Bot / Modelo',
      colProject: 'Proyecto / Motor',
      colModel: 'Modelo / Prov.',
      colTokens: 'Tokens',
      colSpeed: 'Velocidad',
      colCache: 'Caché / Pet.',
      colCost: 'Coste / Activo',
      otherGroup: 'Otros',
      showMore: (n, total) => `Mostrar ${n} más (${total} en total)`,
      showLess: 'Contraer a Top 8',
      cacheReadShort: 'leído',
      ttTokens: 'Tokens',
      ttInOut: 'Entrada / Salida',
      ttCacheHit: 'Caché',
      ttAvgSpeed: 'Vel. prom.',
      ttCost: 'Coste',
      liveTotalLabel: 'Total',
      liveOutLabel: 'Salida',
      nowLabel: 'AHORA',
      monthLabel: (idx) => MONTHS_ES[idx] || String(idx + 1),
      weekdays: ['Lun', '', 'Mié', '', 'Vie', '', 'Dom'],
      fleetCoresSub: (c, p) => `${c} núcleos · ${p} emparej.`,
      fleetOnlineSub: (n) => `${n} en línea`,
      weightedAvg: 'media pond.',
      peerBannerPrefix: 'LAN Telemetry activo:',
      kindLocal: 'Local',
      kindOrcaEnv: 'Entorno Orca',
      kindPaired: 'Emparejado',
      kindLanPeer: 'Par LAN',
      resCpu: 'CPU',
      resMemory: 'MEMORIA',
      resNetwork: 'RED',
      resDisk: 'DISCO',
      resLoad: 'Carga',
      resFree: 'libre',
      resSwap: 'swap',
      footerStats: (b, p, m) => `${b} bots · ${p} proyectos · ${m} máquinas`,
      toastExported: (f) => `${f} exportado`,
      toastMachinesRefreshed: 'Estado de todas las máquinas actualizado',
      toastMachineSaved: 'Máquina remota guardada y sondeada',
      toastWideOpened: 'Panel amplio abierto',
      toastOpenWorkspaceFailed: 'No se pudo abrir el espacio de trabajo',
      titleToggleTheme: 'Cambiar tema claro / oscuro',
      titleExportCsv: 'Exportar CSV',
      titleRefresh: 'Actualizar',
      titleOpenWide: 'Abrir panel amplio en pestaña de Orca',
      titleHeroExpand: 'Expandir / contraer desglose de tokens',
      titleCurveStyle: 'Curva suave',
      titleBarStyle: 'Gráfico de barras',
      titleLayoutTable: 'Vista de tabla',
      titleLayoutGrid: 'Cuadrícula de avatares',
      localMachine: 'Este equipo',
      addRemoteLanOption: '+ Añadir máquina LAN…',
      titleSelectMachine: 'Cambiar máquina del panel de tokens',
      viewingRemote: (name) => `Viendo remoto · ${name}`,
      backToLocal: 'Volver a local',
      retryBtn: 'Reintentar',
      viewTokensBtn: 'Ver tokens',
      copyUrlBtn: 'Copiar URL',
      copyTokenBtn: 'Copiar Token',
      toastCopiedUrl: 'URL LAN copiada',
      toastCopiedToken: 'Bearer Token copiado',
      toastCopyFailed: 'No se pudo copiar al portapapeles',
      remoteErrUnauthorized: 'Bearer Token rechazado (401) — revisa el token en Editar.',
      remoteErrUpgrade: 'La máquina remota usa una versión anterior sin /tokens — actualízala a v1.4.0+.',
      remoteErrUnreachable: 'No se puede conectar al par LAN — comprueba que Pulse Monitor esté activo y con LAN habilitado.',
      peerBannerHint: "Comparte las métricas y el panel de tokens mediante vinculación o token.",
      compTitle: 'Desglose de Tokens',
      compModeContent: 'Por origen',
      compModeBilling: 'Facturación',
      compModeTools: 'Top herramientas',
      compToolCalls: 'Llamadas de herramientas',
      compReasoning: 'Razonamiento',
      compLlmOutput: 'Respuesta LLM',
      compUserPrompt: 'Prompt usuario',
      compSystemContext: 'Sistema y reglas',
      compToolCallCount: (n) => `${n} llamadas`,
      compEstHint: 'Est. por carga de sesión',
      compBillingHint: 'Tokens por concepto de facturación',
      compToolsShare: (calls, pct) => `${calls} llamadas · ${pct}% del total`,
      compNoTools: 'Sin llamadas de herramientas en este periodo',
      compCalls: (n) => `${n}×`,
      detailCompLabel: 'Composición'
    }
  };

  // Compact UI vocabulary, in the same explicit order as I18N.
  const translations = {
    pm_loading: ['Indexing local usage history…','正在汇总本机历史用量…','正在彙整本機歷史用量…','ローカル使用量を集計中…','로컬 사용량 집계 중…','Lokalen Verbrauch erfassen…','Collecte de l’historique local…','Calculando el consumo local…'],
    pm_dayTokens: ['Share of day’s tokens','占当天 Token','占當日 Token','当日のトークン比率','일일 토큰 비중','Token-Anteil am Tag','Part des tokens du jour','Parte de tokens del día'],
    pm_date: ['Select date','选择日期','選擇日期','日付を選択','날짜 선택','Datum wählen','Choisir une date','Elegir fecha'],
    pm_samples: ['Sample history','采样历史','取樣歷史','サンプル履歴','샘플 기록','Messverlauf','Historique des relevés','Historial de muestras'],
    pm_waitTime: ['Time waiting','已等待','已等待','待機時間','대기 시간','Wartezeit','En attente depuis','Tiempo de espera'],
    pm_window: [
      n => `Last ${n} samples`, n => `最近 ${n} 次采样`, n => `最近 ${n} 次取樣`, n => `直近 ${n} 件のサンプル`,
      n => `최근 ${n}개 샘플`, n => `Letzte ${n} Messwerte`, n => `${n} derniers relevés`, n => `Últimas ${n} muestras`
    ],
    pm_failureCount: [
      n => `${n} failed`, n => `失败 ${n} 次`, n => `失敗 ${n} 次`, n => `${n} 回失敗`, n => `실패 ${n}회`,
      n => `${n} Fehler`, n => `${n} échec${n === '1' ? '' : 's'}`, n => `${n} fallo${n === '1' ? '' : 's'}`
    ],
    pm_taskFailureCount: [
      n => `${n} failed task${n === '1' ? '' : 's'}`, n => `${n} 个任务失败`, n => `${n} 個任務失敗`, n => `失敗したタスク ${n} 件`,
      n => `실패한 작업 ${n}개`, n => `${n} mit Fehler`, n => `${n} en échec`, n => `${n} con error`
    ],
    pm_newest: ['Latest','最新','最新','最新','최신','Aktuell','Dernier','Última'],
    pm_within: ['Within session','占本会话','占此工作階段','セッション内','세션 내 비중','In der Sitzung','Dans la session','En la sesión'],
    navUsage: ["Usage", "用量分析", "用量分析", "使用量", "사용량", "Nutzung", "Consommation", "Consumo"],
    navBotHealth: ["Bot monitor", "Bot 监控", "Bot 監控", "Bot 監視", "Bot 모니터", "Bot-Monitor", "Suivi des bots", "Monitor de bots"],
    navTasks: ["Automations", "自动化", "自動化", "自動化", "자동화", "Automationen", "Automatisations", "Automatización"],
    splitView: ["Split", "分栏", "分欄", "分割", "분할", "Geteilt", "Partagé", "Dividir"],
    overview: ["Overview", "概览", "概覽", "概要", "개요", "Übersicht", "Aperçu", "Resumen"],
    openPage: ["Full page", "全页", "全頁", "全画面", "전체 페이지", "Vollseite", "Pleine page", "Página completa"],
    openCenter: ["Open monitor", "打开监控中心", "打開監控中心", "モニターを開く", "모니터 열기", "Monitor öffnen", "Ouvrir le moniteur", "Abrir monitor"],
    pageHelp: ["Open Monitor from Orca’s navigation and check the CLI path in settings.", "请从 Orca 左侧打开 Monitor，并检查设置里的 CLI 路径。", "請從 Orca 左側打開 Monitor，並檢查設定中的 CLI 路徑。", "Orca のナビから Monitor を開き、設定の CLI パスを確認してください。", "Orca 메뉴에서 Monitor를 열고 설정에서 CLI 경로를 확인하세요.", "Monitor in Orca öffnen und den CLI-Pfad prüfen.", "Ouvrez Monitor dans Orca et vérifiez le chemin de la CLI.", "Abre Monitor en Orca y comprueba la ruta de CLI."],
    allBots: ["All bots", "全部 Bot", "全部 Bot", "すべての Bot", "모든 Bot", "Alle Bots", "Tous les bots", "Todos los bots"],
    allTasks: ["All tasks", "全部任务", "全部任務", "全タスク", "모든 작업", "Alle Aufgaben", "Toutes les tâches", "Todas las tareas"],
    needsAttention: ["Needs attention", "需关注", "需關注", "要確認", "확인 필요", "Prüfen", "À vérifier", "Revisar"],
    pm_running: ["Running", "运行中", "執行中", "実行中", "실행 중", "Läuft", "En cours", "En curso"],
    pm_waiting: ["Waiting for input", "等待处理", "等待處理", "入力待ち", "입력 대기", "Wartet auf Eingabe", "En attente", "Espera respuesta"],
    pm_paused: ["Paused", "已暂停", "已暫停", "一時停止", "일시 정지", "Pausiert", "En pause", "En pausa"],
    pm_idle: ["Idle", "空闲", "閒置", "待機", "유휴", "Inaktiv", "Au repos", "Inactivo"],
    pm_failed: ["Failed", "失败", "失敗", "失敗", "실패", "Fehlgeschlagen", "Échec", "Falló"],
    pm_lastFailure: ["Recent failure", "近期失败", "最近失敗", "最近の失敗", "최근 실패", "Letzter Fehler", "Échec récent", "Fallo reciente"],
    pm_unknown: ["Unknown", "状态未知", "狀態未知", "不明", "알 수 없음", "Unbekannt", "Inconnu", "Desconocido"],
    pm_completed: ["Completed", "已完成", "已完成", "完了", "완료", "Abgeschlossen", "Terminé", "Finalizado"],
    pm_skipped: ["Skipped", "已跳过", "已跳過", "スキップ", "건너뜀", "Übersprungen", "Ignoré", "Omitido"],
    pm_cancelled: ["Cancelled", "已取消", "已取消", "キャンセル", "취소됨", "Abgebrochen", "Annulé", "Cancelado"],
    pm_pending: ["Queued", "排队中", "排隊中", "待機中", "대기 중", "In Warteschlange", "En file", "En cola"],
    pm_disabled: ["Disabled", "已停用", "已停用", "無効", "비활성", "Deaktiviert", "Désactivé", "Desactivado"],
    pm_enabled: ["Enabled", "已启用", "已啟用", "有効", "활성", "Aktiviert", "Activé", "Activado"],
    pm_unavailable: ["No run history", "无执行记录", "無執行記錄", "実行履歴なし", "기록 없음", "Kein Verlauf", "Aucun historique", "Sin historial"],
    noMatch: ["No matches", "没有匹配项", "沒有符合項目", "該当なし", "일치 항목 없음", "Keine Treffer", "Aucun résultat", "Sin coincidencias"],
    resetFilters: ["Clear filters", "清除筛选", "清除篩選", "絞り込み解除", "필터 지우기", "Filter löschen", "Effacer les filtres", "Quitar filtros"],
    taskSearch: ["Task / bot", "任务 / Bot", "任務 / Bot", "タスク / Bot", "작업 / Bot", "Aufgabe / Bot", "Tâche / bot", "Tarea / bot"],
    sortIssues: ["Issues first", "异常优先", "異常優先", "問題を優先", "문제 우선", "Probleme zuerst", "Incidents d’abord", "Incidencias primero"],
    sortRuns: ["Runs", "执行次数", "執行次數", "実行回数", "실행 횟수", "Ausführungen", "Exécutions", "Ejecuciones"],
    sortBy: ["Sort by", "排序方式", "排序方式", "並べ替え", "정렬", "Sortieren", "Trier par", "Ordenar por"],
    pm_activity: ["Last activity", "最近活动", "最近活動", "最終アクティビティ", "최근 활동", "Letzte Aktivität", "Dernière activité", "Última actividad"],
    pm_live: ["Live throughput", "实时吞吐", "即時吞吐", "現在の処理速度", "실시간 처리량", "Live-Durchsatz", "Débit en direct", "Rendimiento actual"],
    pm_open: ["Open turns", "进行中的对话", "進行中的對話", "進行中の会話", "진행 중인 대화", "Offene Dialoge", "Échanges en cours", "Turnos abiertos"],
    pm_since: ["Since", "开始于", "開始於", "開始", "시작", "Seit", "Depuis", "Desde"],
    pm_output: ["Output", "输出", "輸出", "出力", "출력", "Ausgabe", "Sortie", "Salida"],
    pm_next: ["Next run", "下次执行", "下次執行", "次回実行", "다음 실행", "Nächster Lauf", "Prochaine exécution", "Siguiente ejecución"],
    pm_recent: ["Recent runs", "最近执行", "最近執行", "最近の実行", "최근 실행", "Letzte Läufe", "Dernières exécutions", "Últimas ejecuciones"],
    pm_latest: ["Latest run", "最近一次", "最近一次", "直近", "최근 실행", "Letzter Lauf", "Dernière exécution", "Última ejecución"],
    pm_noRuns: ["No runs in this period", "所选时段内没有执行记录", "所選時段內沒有執行記錄", "この期間に実行なし", "이 기간의 실행 없음", "Keine Läufe im Zeitraum", "Aucune exécution sur cette période", "Sin ejecuciones en el período"],
    pm_failedTasks: ["Failed in period", "时段内有失败", "時段內有失敗", "期間内に失敗あり", "기간 내 실패", "Fehler im Zeitraum", "Échec sur la période", "Fallos en el período"],
    pm_failures: ["Failed runs", "失败次数", "失敗次數", "失敗回数", "실패 횟수", "Fehler", "Échecs", "Fallos"],
    pm_attributed: ["Runs with usage", "有用量的执行", "有用量的執行", "使用量ありの実行", "사용량이 있는 실행", "Läufe mit Verbrauch", "Exécutions facturées", "Ejecuciones con uso"],
    pm_rate: ["Completion rate", "完成率", "完成率", "完了率", "완료율", "Erfolgsquote", "Taux de réussite", "Tasa de éxito"],
    pm_rateHint: ["Completed ÷ (completed + failed)", "完成 ÷（完成 + 失败）", "完成 ÷（完成 + 失敗）", "完了 ÷（完了＋失敗）", "완료 ÷ (완료 + 실패)", "Abgeschlossen ÷ (abgeschlossen + fehlgeschlagen)", "Terminées ÷ (terminées + échecs)", "Completadas ÷ (completadas + fallidas)"],
    pm_coverage: ["Local status and run history require This Machine and All Agents. Showing usage only.", "本机选择「全部引擎」可查看状态与执行记录。当前仅展示用量数据。", "本機選擇「全部引擎」可查看狀態與執行記錄。目前僅顯示用量資料。", "ローカルの全エージェントで状態と実行履歴を表示。現在は使用量のみです。", "로컬에서 모든 에이전트를 선택하면 상태와 실행 기록이 표시됩니다. 현재는 사용량만 표시됩니다.", "Nur Nutzung. Für Status und Verlauf diesen Rechner und alle Agenten wählen.", "Consommation seule. Pour les états et l’historique, sélectionnez cette machine et tous les agents.", "Solo consumo. Para ver estados e historial, elige este equipo y todos los agentes."],
    pm_historyMissing: ["Orca run history is unavailable. Usage may still be available.", "暂时无法读取 Orca 执行记录，仍可查看已归属的用量。", "暫時無法讀取 Orca 執行記錄，仍可查看歸屬用量。", "Orca の実行履歴は取得できません。使用量のみ表示します。", "Orca 실행 기록을 읽을 수 없습니다. 사용량만 표시합니다.", "Orca-Verlauf nicht verfügbar. Nur zugeordnete Nutzung.", "Historique Orca indisponible. Consommation attribuée uniquement.", "Historial de Orca no disponible. Solo se muestra el consumo atribuido."],
    pm_sessionJump: ["Latest usage sessions", "查看最近用量会话", "查看最近用量工作階段", "直近のセッション", "최근 사용 세션", "Letzte Sitzungen", "Sessions récentes", "Últimas sesiones"],
    pm_dayShare: ["Share of day’s cost", "占当天费用", "占當日費用", "当日の費用比率", "일일 비용 비중", "Tageskostenanteil", "Part du coût du jour", "Parte del coste diario"],
    pm_delta: ["Cost changes", "费用变化", "費用變化", "費用の変化", "비용 변동", "Kostenänderung", "Variation de coût", "Cambio de coste"],
    pm_new: ["New", "新增", "新增", "新規", "신규", "Neu", "Nouveau", "Nuevo"],
    pm_dayBefore: ["vs previous day", "较前一天", "較前一天", "前日比", "전일 대비", "zum Vortag", "vs veille", "vs día anterior"],
    pm_favorites: ["Pinned", "已置顶", "已置頂", "固定", "고정됨", "Angeheftet", "Épinglés", "Fijados"],
    pm_pin: ["Pin bot", "置顶 Bot", "置頂 Bot", "Bot を固定", "Bot 고정", "Bot anheften", "Épingler le bot", "Fijar bot"],
    pm_unpin: ["Unpin bot", "取消置顶", "取消置頂", "固定解除", "고정 해제", "Lösen", "Détacher", "Desfijar"],
    pm_failRecent: ["Latest turn failed in the last 24h", "最近一轮对话在 24 小时内失败", "最近一輪對話在 24 小時內失敗", "過去24時間の直近の応答に失敗", "최근 24시간 내 마지막 대화 실패", "Letzter Dialog in 24 Std. fehlgeschlagen", "Dernier échange en échec depuis 24 h", "Último turno fallido en las últimas 24 h"],
    pm_botLink: ["View bot", "查看 Bot", "查看 Bot", "Bot を表示", "Bot 보기", "Bot ansehen", "Voir le bot", "Ver bot"],
    pm_critical: ["High load", "高负载", "高負載", "高負荷", "고부하", "Hohe Last", "Charge élevée", "Carga alta"],
    pm_all: ["View all", "查看全部", "檢視全部", "すべて見る", "모두 보기", "Alle anzeigen", "Tout voir", "Ver todo"],
    pm_period: ["Selected period", "所选时段", "所選時段", "対象期間", "선택 기간", "Zeitraum", "Période choisie", "Período elegido"],
    pm_latestFailed: ["Last run failed", "上次执行失败", "上次執行失敗", "前回失敗", "최근 실행 실패", "Letzter Lauf fehlgeschlagen", "Dernier essai en échec", "Última ejecución fallida"],
    pm_noIssues: ["No failures in the latest runs", "各任务最近一次执行均未失败", "各任務最近一次執行均未失敗", "直近の実行に失敗はありません", "최근 실행에 실패 없음", "Keine Fehler in den letzten Läufen", "Aucun échec lors des dernières exécutions", "Sin fallos en las últimas ejecuciones"],
    pm_costShare: ["Share of bot cost", "占该 Bot 费用", "占該 Bot 費用", "Bot の費用比率", "Bot 비용 비중", "Bot-Kostenanteil", "Part du coût du bot", "Parte del coste del bot"],
    pm_noTasks: ["No tasks for this bot", "这个 Bot 暂无任务", "此 Bot 暫無任務", "タスクなし", "작업 없음", "Keine Aufgaben", "Aucune tâche", "Sin tareas"],
    detailsLabel: ['Details', '明细', '明細', '詳細', '상세', 'Details', 'Détails', 'Detalles'],
    previous: ['vs previous period', '较上一周期', '較上一週期', '前期間比', '이전 기간 대비', 'ggü. Vorperiode', 'vs période préc.', 'vs período anterior'],
    saved: ['Est. cache savings', '缓存预计节省', '快取預估節省', 'キャッシュ節約額', '캐시 절약 추정', 'Cache-Ersparnis', 'Économie du cache', 'Ahorro de caché'],
    pricing: ['Estimated at catalog rates. Savings compare cache reads with fresh input, excluding writes.', '按内置单价估算。节省额为缓存读取与等量新增输入的价差，不含写入。', '依內建單價估算，節省額為快取讀取與等量新增輸入的價差，不含寫入。', '内蔵単価による概算。節約額は通常入力とキャッシュ読取の差額で、書込は除外。', '내장 단가 추정치. 캐시 읽기와 일반 입력 차액이며 쓰기 제외.', 'Katalogschätzung. Ersparnis bei Cache-Lesezugriffen gegenüber neuer Eingabe, ohne Schreiben.', 'Estimation au tarif intégré. Écart entre lecture du cache et nouvelle entrée, écritures exclues.', 'Estimación de catálogo. Diferencia entre lectura de caché y entrada nueva, sin escrituras.'],
    clearDay: ['Clear date', '清除日期', '清除日期', '日付を解除', '날짜 해제', 'Datum löschen', 'Effacer la date', 'Quitar fecha'],
    dayHint: ['Select a date to see its rankings and sessions', '点选日期查看当天排行和会话', '點選日期查看當天排行與工作階段', '日付を選んで順位とセッションを表示', '날짜별 순위 및 세션 보기', 'Tag für Rangliste und Sitzungen wählen', 'Choisissez un jour pour voir le classement et les sessions', 'Elige un día para ver el ranking y las sesiones'],
    sessionTab: ['Sessions', '会话', '工作階段', 'セッション', '세션', 'Sitzungen', 'Sessions', 'Sesiones'],
    automationSearch: ['Name / task / model', '名称 / 任务 / 模型', '名稱 / 任務 / 模型', '名前 / タスク / モデル', '이름 / 작업 / 모델', 'Name / Aufgabe / Modell', 'Nom / tâche / modèle', 'Nombre / tarea / modelo'],
    automations: ['Automations', '自动化任务', '自動化任務', '自動化タスク', '자동화 작업', 'Automatisierungen', 'Automatisations', 'Automatizaciones'],
    scheduledRun: ['Scheduled', '定时', '排程', '定期実行', '예약 실행', 'Geplant', 'Planifiée', 'Programada'],
    manualRun: ['Manual run', '手动运行', '手動執行', '手動実行', '수동 실행', 'Manuell', 'Manuelle', 'Manual'],
    otherRun: ['Other trigger', '其他触发', '其他觸發方式', 'その他の実行', '기타 트리거', 'Anderer Auslöser', 'Autre déclencheur', 'Otro activador'],
    automationRuns: [
      n => `${n} run${n === '1' ? '' : 's'}`, n => `${n} 次`, n => `${n} 次`, n => `${n} 回`, n => `${n}회`,
      n => `${n} ${n === '1' ? 'Lauf' : 'Läufe'}`, n => `${n} exécution${n === '1' ? '' : 's'}`, n => `${n} ${n === '1' ? 'ejecución' : 'ejecuciones'}`
    ],
    otherUsage: ['Other usage', '其他用量', '其他用量', 'その他の使用量', '기타 사용량', 'Übrige Nutzung', 'Autre utilisation', 'Otro consumo'],
    copyId: ['Copy session ID', '复制会话 ID', '複製工作階段 ID', 'ID をコピー', '세션 ID 복사', 'Sitzungs-ID kopieren', 'Copier l’identifiant', 'Copiar ID de sesión'],
    copied: ['Copied', '已复制', '已複製', 'コピー済み', '복사됨', 'Kopiert', 'Copié', 'Copiado'],
    noCoverage: ['No coverage', '未覆盖', '未涵蓋', '未収集', '수집 안 됨', 'Nicht erfasst', 'Non couvert', 'Sin cobertura'],
    matched: ['Matches', '匹配结果', '符合結果', '一致', '검색 결과', 'Treffer', 'Résultats', 'Resultados'],
    shareBase: ['Share of full list', '占全部条目', '佔全部項目', '全体に対する割合', '전체 비중', 'Anteil an allen', 'Part du total', 'Parte del total'],
    searchLayout: ['Search & layout', '搜索和布局', '搜尋和版面', '検索と表示', '검색 및 레이아웃', 'Suche & Layout', 'Recherche et vue', 'Búsqueda y vista'],
    active: ['active', '活跃', '活躍', '稼働中', '활성', 'aktiv', 'actifs', 'activos'],
    idle: ['Idle', '空闲', '閒置', '待機', '대기', 'Inaktiv', 'Inactif', 'Inactivo'],
    stale: ['Last update', '最后更新', '上次更新', '最終更新', '최근 업데이트', 'Letzter Stand', 'Dernière mise à jour', 'Última actualización'],
    noFocus: ['Date details unavailable on this peer', '此远端版本不支持日期明细', '遠端不支援日期明細', 'リモートの日別詳細は利用できません', '원격 날짜별 상세 정보 없음', 'Keine Tagesdetails am Ziel', 'Détails par jour indisponibles', 'Sin detalles por día en el equipo remoto'],
    heatWeeks: ['weeks', '周', '週', '週間', '주', 'Wochen', 'semaines', 'semanas'],
    pp: ['pp', '个百分点', '個百分點', 'pt', '%p', 'Pkt.', 'pts', 'pp'],
    shortMachines: ['Hosts', '机器', '機器', 'マシン', '기기', 'Hosts', 'Hôtes', 'Equipos'],
    modeTunnel: ['SSH tunnel (Pulse)', 'SSH 隧道（Pulse）', 'SSH 通道（Pulse）', 'SSH トンネル（Pulse）', 'SSH 터널 (Pulse)', 'SSH-Tunnel (Pulse)', 'Tunnel SSH (Pulse)', 'Túnel SSH (Pulse)'],
    connectTunnel: ['SSH tunnel', '连接隧道', '連線通道', 'SSH トンネル', 'SSH 터널', 'SSH-Tunnel', 'Tunnel SSH', 'Túnel SSH'],
    tunnelPort: ['Local forwarded port (1024–65535)', '本地转发端口（1024–65535）', '本機轉送連接埠（1024–65535）', '転送先のローカルポート（1024–65535）', '로컬 전달 포트 (1024–65535)', 'Lokaler Port (1024–65535)', 'Port local redirigé (1024–65535)', 'Puerto local reenviado (1024–65535)'],
    tunnelHint: [
      'Enable telemetry and allow pairing on the remote machine. Forward the Pulse port separately from Orca. Replace user@host below and keep SSH running.',
      '在远端开启 LAN 探针并点击「允许配对」。Pulse 端口需单独转发，与 Orca 配对端口分开。把示例中的 user@host 换成你的 SSH 目标，并保持隧道运行。',
      '在遠端啟用 LAN 探針並點選「允許配對」。請分別轉送 Pulse 和 Orca 配對連接埠。將 user@host 換成 SSH 目標，並保持連線。',
      'リモートで計測を有効にしてペアリングを許可します。Orca とは別に Pulse のポートを転送します。user@host を SSH 接続先に置き換え、接続を維持してください。',
      '원격에서 수집과 페어링을 허용하세요. Orca와 별도로 Pulse 포트를 전달하세요. user@host를 SSH 대상으로 바꾸고 연결을 유지하세요.',
      'Am Ziel Telemetrie aktivieren und Kopplung erlauben. Den Pulse-Port separat von Orca weiterleiten. user@host durch das SSH-Ziel ersetzen und verbunden bleiben.',
      'Activez la télémétrie et autorisez le jumelage à distance. Redirigez le port Pulse séparément de celui d’Orca. Remplacez user@host par la cible SSH et maintenez la connexion.',
      'Activa la telemetría y permite la vinculación en el equipo remoto. Reenvía el puerto de Pulse por separado del de Orca. Sustituye user@host por el destino SSH y mantén la conexión.'
    ],
    localForward: ['Local forwarding', '本机转发', '本機轉送', 'ローカル転送', '로컬 전달', 'Lokale Weiterleitung', 'Redirection locale', 'Reenvío local'],
    tunnelHostHint: ['Pair through your forwarded Pulse port within two minutes.', '请在两分钟内通过已转发的 Pulse 端口发起配对。', '請在兩分鐘內透過已轉送的 Pulse 連接埠配對。', '2 分以内に転送した Pulse ポートからペアリングしてください。', '2분 안에 전달된 Pulse 포트로 페어링하세요.', 'Innerhalb von zwei Minuten über den weitergeleiteten Pulse-Port koppeln.', 'Jumelez via le port Pulse redirigé dans les deux minutes.', 'Vincula mediante el puerto reenviado de Pulse en dos minutos.'],
    tunnelHelp: ['Forward the Pulse port separately to see system metrics and tokens.', '要查看整机指标和 Token，请单独转发 Pulse 端口，再点击「连接隧道」。', '請另外轉送 Pulse 連接埠並點選「連線通道」，以查看整機指標與 Token。', 'システム指標とトークンを表示するには Pulse ポートも転送してください。', '시스템 지표와 토큰을 보려면 Pulse 포트를 별도로 전달하세요.', 'Für Systemdaten und Tokens den Pulse-Port separat weiterleiten.', 'Redirigez le port Pulse séparément pour afficher les mesures système et les jetons.', 'Reenvía el puerto de Pulse por separado para ver las métricas del sistema y los tokens.'],
    savedPairing: ['Saved pairing only. Check the Orca CLI path or bind a probe.', '仅读到配对记录。可检查 Orca CLI 路径，或直接绑定探针。', '僅讀到配對紀錄。請檢查 Orca CLI 路徑或綁定探針。', 'ペアリング情報のみ。Orca CLI のパスを確認するかプローブを設定してください。', '페어링 정보만 있습니다. Orca CLI 경로를 확인하거나 수집기를 연결하세요.', 'Nur Kopplungsdaten. Orca CLI-Pfad prüfen oder Messung einrichten.', 'Jumelage enregistré. Vérifiez le chemin de la CLI Orca ou associez une sonde.', 'Solo hay datos de vinculación. Comprueba la ruta de la CLI de Orca o vincula una sonda.'],
    hideMachine: ['Hide', '隐藏', '隱藏', '非表示', '숨기기', 'Ausblenden', 'Masquer', 'Ocultar'],
    hideMachineHint: ['Hide and stop probing on this viewer. Orca connections are kept.', '在本机隐藏并停止探测，保留 Orca 配对和主机配置。', '在本機隱藏並停止探測，保留 Orca 配對和主機設定。', 'この端末で非表示にし、監視を停止します。Orca の接続設定は保持されます。', '이 기기에서 숨기고 모니터링을 중지합니다. Orca 연결은 유지됩니다.', 'Auf diesem Gerät ausblenden und Überwachung stoppen. Orca-Verbindungen bleiben erhalten.', 'Masquer et arrêter la surveillance sur cet appareil. Les connexions Orca sont conservées.', 'Ocultar y dejar de supervisar en este equipo. Se mantienen las conexiones de Orca.'],
    hiddenMachines: ['Hidden machines', '已隐藏的机器', '已隱藏的機器', '非表示のマシン', '숨긴 기기', 'Ausgeblendete Geräte', 'Machines masquées', 'Equipos ocultos'],
    restoreMachine: ['Restore', '恢复', '還原', '再表示', '다시 표시', 'Einblenden', 'Rétablir', 'Restaurar'],
    lanFind: ['Find on LAN', '发现局域网', '搜尋區域網路', 'LAN を検索', 'LAN 검색', 'Im LAN suchen', 'Chercher sur le réseau', 'Buscar en la red'],
    lanFinding: ['Searching…', '正在搜索…', '正在搜尋…', '検索中…', '검색 중…', 'Suche läuft…', 'Recherche…', 'Buscando…'],
    lanOpen: ['Allow pairing', '允许配对', '允許配對', 'ペアリングを許可', '페어링 허용', 'Kopplung erlauben', 'Autoriser le jumelage', 'Permitir vinculación'],
    lanClose: ['Stop pairing', '停止配对', '停止配對', 'ペアリングを停止', '페어링 중지', 'Kopplung beenden', 'Arrêter le jumelage', 'Detener vinculación'],
    lanPair: ['Pair', '配对连接', '配對連線', 'ペアリング', '페어링', 'Koppeln', 'Jumeler', 'Vincular'],
    lanConnect: ['Connect via LAN', '连接 LAN', '連線至 LAN', 'LAN 接続', 'LAN 연결', 'Per LAN verbinden', 'Connexion LAN', 'Conectar por LAN'],
    lanAllow: ['Allow', '允许', '允許', '許可', '허용', 'Erlauben', 'Autoriser', 'Permitir'],
    lanDeny: ['Deny', '拒绝', '拒絕', '拒否', '거부', 'Ablehnen', 'Refuser', 'Rechazar'],
    lanViewers: ['Authorized viewers', '已授权设备', '已授權裝置', '許可済みの端末', '허용한 기기', 'Autorisierte Geräte', 'Appareils autorisés', 'Equipos autorizados'],
    lanRevoke: ['Revoke', '撤销授权', '撤銷授權', '許可を取り消す', '권한 취소', 'Zugriff entziehen', 'Révoquer', 'Revocar'],
    lanHostHint: ['On the viewing computer, select “Find on LAN” within two minutes.', '请在两分钟内到查看端点击「发现局域网」。', '請在兩分鐘內至檢視端點選「搜尋區域網路」。', '2 分以内に閲覧側の端末で「LAN を検索」を選択してください。', '2분 안에 확인할 기기에서 ‘LAN 검색’을 누르세요.', 'Am anderen Gerät innerhalb von zwei Minuten „Im LAN suchen“ wählen.', 'Sur l’autre ordinateur, cliquez sur « Chercher sur le réseau » dans les deux minutes.', 'En el otro equipo, pulsa «Buscar en la red» antes de dos minutos.'],
    lanNoPeers: ['No devices found. Enable LAN telemetry and select “Allow pairing” on the other computer, then try again.', '未发现设备。请在对端开启 LAN 探针并点击「允许配对」，再试一次。', '找不到裝置。請在對端啟用 LAN 探針並點選「允許配對」後再試。', '端末が見つかりません。相手側で LAN 計測を有効にし、「ペアリングを許可」を選んでから再検索してください。', '기기를 찾지 못했습니다. 상대 기기에서 LAN 수집을 켜고 ‘페어링 허용’을 누른 뒤 다시 검색하세요.', 'Keine Geräte gefunden. Am Ziel LAN-Telemetrie aktivieren und „Kopplung erlauben“ wählen. Dann erneut suchen.', 'Aucun appareil trouvé. Activez la télémétrie LAN sur l’autre ordinateur, cliquez sur « Autoriser le jumelage » et réessayez.', 'No se encontraron equipos. Activa la telemetría LAN en el otro equipo, pulsa «Permitir vinculación» y vuelve a buscar.'],
    lanCompare: ['Compare this code on both screens. If it matches, select “Allow” on the sharing computer.', '请核对两端的验证码。确认一致后，在共享端点击「允许」。', '請核對兩端的驗證碼。確認一致後，在分享端點選「允許」。', '双方のコードが一致したら、共有側で「許可」を選択してください。', '두 화면의 코드가 같으면 공유 기기에서 ‘허용’을 누르세요.', 'Codes auf beiden Geräten vergleichen. Bei Übereinstimmung auf dem freigebenden Gerät „Erlauben“ wählen.', 'Comparez les codes. S’ils correspondent, cliquez sur « Autoriser » sur l’ordinateur qui partage ses données.', 'Compara ambos códigos. Si coinciden, pulsa «Permitir» en el equipo que comparte los datos.'],
    lanConsent: ['Allow access to machine metrics and the Token dashboard only if both codes match.', '仅在两端验证码一致时，允许该设备查看本机指标和 Token 看板。', '僅在兩端驗證碼一致時，允許該裝置檢視本機指標與 Token 看板。', '両端のコードが一致した場合のみ、この端末の指標とトークンダッシュボードへのアクセスを許可してください。', '두 코드가 일치할 때만 이 기기의 지표와 토큰 대시보드 조회를 허용하세요.', 'Zugriff auf Systemdaten und Token-Dashboard nur bei übereinstimmenden Codes erlauben.', 'Autorisez l’accès aux mesures et au tableau de bord des jetons uniquement si les codes correspondent.', 'Permite el acceso a las métricas y al panel de tokens solo si ambos códigos coinciden.'],
    lanExpired: ['Pairing timed out. Start again.', '配对已超时，请重新发起。', '配對逾時，請重試。', '時間切れです。もう一度ペアリングしてください。', '페어링 시간이 만료되었습니다. 다시 시도하세요.', 'Kopplung abgelaufen. Erneut versuchen.', 'Délai de jumelage dépassé. Réessayez.', 'La vinculación caducó. Inténtalo de nuevo.'],
    lanDenied: ['Pairing declined.', '对端拒绝了配对。', '對端已拒絕配對。', 'ペアリングが拒否されました。', '페어링이 거절되었습니다.', 'Kopplung abgelehnt.', 'Jumelage refusé.', 'Vinculación rechazada.'],
    lanUnauthorized: ['Access denied. Remove this connection and pair again.', '授权失效，请移除此连接后重新配对。', '授權失效，請移除此連線後重新配對。', 'アクセスが拒否されました。接続を削除し、再度ペアリングしてください。', '접근이 거부되었습니다. 연결을 삭제하고 다시 페어링하세요.', 'Zugriff verweigert. Verbindung entfernen und erneut koppeln.', 'Accès refusé. Supprimez la connexion et relancez le jumelage.', 'Acceso denegado. Elimina la conexión y vuelve a vincular.'],
    lanKeychain: ['Unlock the system keychain and try again.', '请解锁系统钥匙串后重试。', '請解鎖系統鑰匙圈後重試。', 'システムのキーチェーンのロックを解除して再試行してください。', '시스템 키 저장소를 잠금 해제하고 다시 시도하세요.', 'Systemschlüsselbund entsperren und erneut versuchen.', 'Déverrouillez le trousseau système et réessayez.', 'Desbloquea el llavero del sistema e inténtalo de nuevo.'],
    lanConflict: ['A connection already exists. Check the device list.', '已有连接，请检查机器列表。', '已有連線，請檢查機器清單。', '既存の接続があります。端末一覧を確認してください。', '기존 연결이 있습니다. 기기 목록을 확인하세요.', 'Verbindung vorhanden. Geräteliste prüfen.', 'Une connexion existe déjà. Vérifiez la liste des appareils.', 'Ya existe una conexión. Comprueba la lista de equipos.'],
    lanUnavailable: ['Update Pulse Monitor on both devices and enable pairing on the sharing computer.', '请更新两端的 Pulse Monitor，并在共享端点击「允许配对」。', '請更新兩端的 Pulse Monitor 並在分享端點選「允許配對」。', '両方の Pulse Monitor を更新し、共有側でペアリングを許可してください。', '두 기기에서 Pulse Monitor를 업데이트하고 공유 기기에서 페어링을 허용하세요.', 'Pulse Monitor auf beiden Geräten aktualisieren und die Kopplung am Ziel erlauben.', 'Mettez à jour Pulse Monitor sur les deux appareils et autorisez le jumelage côté partage.', 'Actualiza Pulse Monitor en ambos equipos y permite la vinculación en el que comparte los datos.'],
    lanDiscoveryError: ['Discovery unavailable. Try pairing by LAN address.', '暂时无法自动发现，可用局域网地址配对。', '無法自動搜尋，可用區域網路位址配對。', '自動検索を利用できません。LAN アドレスでペアリングしてください。', '자동 검색을 사용할 수 없습니다. LAN 주소로 페어링하세요.', 'Keine automatische Suche möglich. Per LAN-Adresse koppeln.', 'Recherche indisponible. Jumelez les appareils via l’adresse LAN.', 'Búsqueda no disponible. Usa la dirección LAN para vincular.'],
    shortTrend: ['Trend', '趋势', '趨勢', '傾向', '추세', 'Trend', 'Tendance', 'Tendencia'],
    shortHeat: ['Heatmap', '热力图', '熱圖', 'ヒート', '히트맵', 'Heatmap', 'Activité', 'Mapa'],
    budgets: ['Local budgets', '本机预算', '本機預算', 'ローカル予算', '로컬 예산', 'Lokale Budgets', 'Budgets locaux', 'Presupuestos locales'],
    month: ['This month', '本月', '本月', '今月', '이번 달', 'Dieser Monat', 'Ce mois-ci', 'Este mes']
  };
  ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'de', 'fr', 'es'].forEach((lang, i) => {
    for (const [key, values] of Object.entries(translations)) I18N[lang][key] = values[i];
  });


  let activeResolvedLang = '';

  function normalizeLocale(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    if (!s) return 'en';
    if (s === 'zh-tw' || s === 'zh-hk' || s === 'zh-mo' || s.includes('hant')) return 'zh-TW';
    if (s === 'zh' || s.startsWith('zh-')) return 'zh-CN';
    if (s.startsWith('ja')) return 'ja';
    if (s.startsWith('ko')) return 'ko';
    if (s.startsWith('de')) return 'de';
    if (s.startsWith('fr')) return 'fr';
    if (s.startsWith('es')) return 'es';
    return 'en';
  }

  function getLang() {
    const urlLang = urlParams.get('lang');
    if (urlLang && urlLang !== 'auto') return normalizeLocale(urlLang);
    const pref = state.snapshot?.settings?.language || 'auto';
    if (pref && pref !== 'auto') return normalizeLocale(pref);
    const orcaLoc = (window.orca && typeof window.orca.locale === 'string' && window.orca.locale) || '';
    if (orcaLoc) return normalizeLocale(orcaLoc);
    return normalizeLocale(navigator.language || 'en');
  }

  function t(key) {
    const lang = getLang();
    const dict = I18N[lang] || I18N.en;
    return dict[key] ?? I18N.en[key] ?? key;
  }

  function applyStaticI18n() {
    const lang = getLang();
    activeResolvedLang = lang;
    document.documentElement.lang = lang;

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.getAttribute('data-i18n');
      if (k && typeof t(k) === 'string') el.textContent = t(k);
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const k = el.getAttribute('data-i18n-title');
      if (k && typeof t(k) === 'string') {
        el.title = t(k);
        if (el.hasAttribute('aria-label')) el.setAttribute('aria-label', el.title);
      }
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const k = el.getAttribute('data-i18n-placeholder');
      if (k && typeof t(k) === 'string') el.placeholder = t(k);
    });

    const sortEl = $('sortSelect');
    if (sortEl && sortEl.options.length >= 4) {
      sortEl.options[0].textContent = t('sortTokens');
      sortEl.options[1].textContent = t('sortSpeed');
      sortEl.options[2].textContent = t('sortCost');
      sortEl.options[3].textContent = t('sortRecent');
    }
    const agentSel = $('agentSelect');
    if (agentSel && agentSel.options.length > 0 && agentSel.options[0].value === 'all') {
      agentSel.options[0].textContent = t('allAgents');
    }
    syncSelectPillLabel('sourceSelect', 'sourceSelectLabel');
    syncSelectPillLabel('agentSelect', 'agentSelectLabel');
    syncSelectPillLabel('sortSelect', 'sortSelectLabel');
    syncMachineFormMode();
  }

  function syncSelectPillLabel(selectId, labelId) {
    const sel = $(selectId);
    const lbl = $(labelId);
    if (!sel || !lbl) return;
    const opt = sel.options[sel.selectedIndex] || sel.options[0];
    if (opt) lbl.textContent = opt.textContent || '';
  }

  function syncLocaleIfChanged() {
    const next = getLang();
    if (next !== activeResolvedLang) {
      applyStaticI18n();
      if (state.snapshot) renderAll();
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Formatting & Monotone Cubic Bezier Math (Fritsch-Carlson / Recharts monotone)
  // ---------------------------------------------------------------------------
  const $ = (id) => document.getElementById(id);

  /**
   * Builds a silky-smooth C1 Fritsch-Carlson Monotone Cubic Hermite Spline SVG path (`M ... C ...`).
   * Zero overshoot below baseline, identical to Recharts `type="monotone"` & d3.curveMonotoneX.
   */
  function monotoneSplinePath(pts) {
    const n = pts.length;
    if (n === 0) return '';
    if (n === 1) return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
    if (n === 2) {
      return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} L ${pts[1].x.toFixed(2)} ${pts[1].y.toFixed(2)}`;
    }

    const dx = new Array(n - 1);
    const dy = new Array(n - 1);
    const s = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      dx[i] = pts[i + 1].x - pts[i].x;
      dy[i] = pts[i + 1].y - pts[i].y;
      s[i] = dx[i] !== 0 ? dy[i] / dx[i] : 0;
    }

    const m = new Array(n);
    m[0] = s[0];
    m[n - 1] = s[n - 2];
    for (let i = 1; i < n - 1; i++) {
      if (s[i - 1] * s[i] <= 0) {
        m[i] = 0;
      } else {
        const w1 = 2 * dx[i] + dx[i - 1];
        const w2 = dx[i] + 2 * dx[i - 1];
        m[i] = (w1 + w2) / (w1 / s[i - 1] + w2 / s[i]);
      }
    }

    // Clamp tangents to preserve strict monotonicity without overshoot
    for (let i = 0; i < n - 1; i++) {
      if (s[i] === 0) {
        m[i] = 0;
        m[i + 1] = 0;
      } else {
        const a = m[i] / s[i];
        const b = m[i + 1] / s[i];
        const h = Math.hypot(a, b);
        if (h > 3) {
          const scale = 3 / h;
          m[i] = scale * a * s[i];
          m[i + 1] = scale * b * s[i];
        }
      }
    }

    let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
    for (let i = 0; i < n - 1; i++) {
      const h = dx[i] / 3;
      const cp1x = pts[i].x + h;
      const cp1y = pts[i].y + m[i] * h;
      const cp2x = pts[i + 1].x - h;
      const cp2y = pts[i + 1].y - m[i + 1] * h;
      d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${pts[i + 1].x.toFixed(2)} ${pts[i + 1].y.toFixed(2)}`;
    }
    return d;
  }

  function monotoneAreaPath(pts, baselineY) {
    if (pts.length === 0) return '';
    const line = monotoneSplinePath(pts);
    const last = pts[pts.length - 1];
    const first = pts[0];
    return `${line} L ${last.x.toFixed(2)} ${baselineY.toFixed(2)} L ${first.x.toFixed(2)} ${baselineY.toFixed(2)} Z`;
  }

  function fmtTokens(n) {
    const v = Number(n) || 0;
    if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return (v / 1e6).toFixed(v >= 1e8 ? 1 : 2) + 'M';
    if (v >= 1e3) return (v / 1e3).toFixed(v >= 1e5 ? 0 : 1) + 'K';
    return String(Math.round(v));
  }

  function fmtInt(n) {
    return Math.round(Number(n) || 0).toLocaleString();
  }

  function fmtSpeed(tps) {
    const v = Number(tps) || 0;
    if (v >= 10000) return `${(v / 1000).toFixed(1)}k tok/s`;
    if (v >= 1000) return `${(v / 1000).toFixed(2)}k tok/s`;
    if (v >= 10) return `${Math.round(v)} tok/s`;
    if (v > 0) return `${v.toFixed(1)} tok/s`;
    return '0 tok/s';
  }

  function fmtMoney(usd, decimals = 2) {
    const cur = state.snapshot?.settings?.currency || 'USD';
    const val = cur === 'CNY' ? (Number(usd) || 0) * USD_TO_CNY : Number(usd) || 0;
    const sym = cur === 'CNY' ? '¥' : '$';
    if (val > 0 && val < 0.01 && decimals === 2) return `${sym}${val.toFixed(4)}`;
    return `${sym}${val.toFixed(decimals)}`;
  }

  function fmtPct(ratio) {
    const v = (Number(ratio) || 0) * 100;
    return `${v.toFixed(1)}%`;
  }

  function fmtBytes(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b >= 1024 ** 4) return (b / 1024 ** 4).toFixed(2) + ' TB';
    if (b >= 1024 ** 3) return (b / 1024 ** 3).toFixed(b >= 100 * 1024 ** 3 ? 0 : 1) + ' GB';
    if (b >= 1024 ** 2) return (b / 1024 ** 2).toFixed(b >= 100 * 1024 ** 2 ? 0 : 1) + ' MB';
    if (b >= 1024) return (b / 1024).toFixed(0) + ' KB';
    return Math.round(b) + ' B';
  }

  function fmtBytesRate(bps) {
    const b = Math.max(0, Number(bps) || 0);
    if (b >= 1024 ** 3) return (b / 1024 ** 3).toFixed(2) + ' GB/s';
    if (b >= 1024 ** 2) return (b / 1024 ** 2).toFixed(2) + ' MB/s';
    if (b >= 1024) return (b / 1024).toFixed(1) + ' KB/s';
    return Math.round(b) + ' B/s';
  }

  function fmtUptime(sec) {
    if (!sec || sec <= 0) return '—';
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  }

  function fmtRelative(ms) {
    if (!ms) return '—';
    const diff = Math.max(0, Date.now() - ms);
    if (diff < 60_000) return t('justNow');
    if (diff < 3600_000) return t('minsAgo')(Math.floor(diff / 60_000));
    if (diff < 86400_000) return t('hoursAgo')(Math.floor(diff / 3600_000));
    return t('daysAgo')(Math.floor(diff / 86400_000));
  }

  function agentColor(agent) {
    const a = String(agent || '').toLowerCase();
    if (a.includes('claude')) return 'var(--agent-claude)';
    if (a.includes('codex')) return 'var(--agent-codex)';
    if (a.includes('antigravity')) return 'var(--agent-antigravity)';
    if (a.includes('gemini')) return 'var(--agent-gemini)';
    if (a.includes('opencode')) return 'var(--agent-opencode)';
    if (a === 'pi') return 'var(--agent-pi)';
    return 'var(--chart-usage)';
  }

  // Official brand vector logos for AI coding agents (pure inline SVG referencing shared <defs>
  // gradients in panel.html so there is zero data-URI CSP risk and zero gradient ID collision).
  const ANTIGRAVITY_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z" fill="url(#brandGradAntigravity)"/></svg>';

  const GEMINI_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#brandGradGemini)"/></svg>';

  const OPENAI_SVG =
    '<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M21.55 10.004a5.416 5.416 0 00-.478-4.501c-1.217-2.09-3.662-3.166-6.05-2.66A5.59 5.59 0 0010.831 1C8.39.995 6.224 2.546 5.473 4.838A5.553 5.553 0 001.76 7.496a5.487 5.487 0 00.691 6.5 5.416 5.416 0 00.477 4.502c1.217 2.09 3.662 3.165 6.05 2.66A5.586 5.586 0 0013.168 23c2.443.006 4.61-1.546 5.361-3.84a5.553 5.553 0 003.715-2.66 5.488 5.488 0 00-.693-6.497v.001zm-8.381 11.558a4.199 4.199 0 01-2.675-.954c.034-.018.093-.05.132-.074l4.44-2.53a.71.71 0 00.364-.623v-6.176l1.877 1.069c.02.01.033.029.036.05v5.115c-.003 2.274-1.87 4.118-4.174 4.123zM4.192 17.78a4.059 4.059 0 01-.498-2.763c.032.02.09.055.131.078l4.44 2.53c.225.13.504.13.73 0l5.42-3.088v2.138a.068.068 0 01-.027.057L9.9 19.288c-1.999 1.136-4.552.46-5.707-1.51h-.001zM3.023 8.216A4.15 4.15 0 015.198 6.41l-.002.151v5.06a.711.711 0 00.364.624l5.42 3.087-1.876 1.07a.067.067 0 01-.063.005l-4.489-2.559c-1.995-1.14-2.679-3.658-1.53-5.63h.001zm15.417 3.54l-5.42-3.088L14.896 7.6a.067.067 0 01.063-.006l4.489 2.557c1.998 1.14 2.683 3.662 1.529 5.633a4.163 4.163 0 01-2.174 1.807V12.38a.71.71 0 00-.363-.623zm1.867-2.773a6.04 6.04 0 00-.132-.078l-4.44-2.53a.731.731 0 00-.729 0l-5.42 3.088V7.325a.068.068 0 01.027-.057L14.1 4.713c2-1.137 4.555-.46 5.707 1.513.487.833.664 1.809.499 2.757h.001zm-11.741 3.81l-1.877-1.068a.065.065 0 01-.036-.051V6.559c.001-2.277 1.873-4.122 4.181-4.12.976 0 1.92.338 2.671.954-.034.018-.092.05-.131.073l-4.44 2.53a.71.71 0 00-.365.623l-.003 6.173v.002zm1.02-2.168L12 9.25l2.414 1.375v2.75L12 14.75l-2.415-1.375v-2.75z"/></svg>';

  const CLAUDE_SVG =
    '<svg viewBox="0 0 24 24" fill="#D97757" aria-hidden="true"><path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"/></svg>';

  const OPENCODE_SVG =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 3h14v18H5V3zm3.5 3.5v11h7v-11h-7z"/><rect x="8.5" y="12" width="7" height="5.5" opacity="0.45"/></svg>';

  function renderProviderLogoHtml(provider, md = false) {
    const p = String(provider || '').toLowerCase();
    const cls = md ? 'provider-logo is-md' : 'provider-logo';
    if (p.includes('antigravity') || p === 'agy') {
      return `<span class="${cls}" title="Antigravity">${ANTIGRAVITY_SVG}</span>`;
    }
    if (p.includes('codex') || p.includes('openai')) {
      return `<span class="${cls}" style="color:var(--agent-codex)" title="Codex (OpenAI)">${OPENAI_SVG}</span>`;
    }
    if (p.includes('claude')) {
      return `<span class="${cls}" title="Claude">${CLAUDE_SVG}</span>`;
    }
    if (p.includes('gemini')) {
      return `<span class="${cls}" title="Gemini">${GEMINI_SVG}</span>`;
    }
    if (p.includes('opencode')) {
      return `<span class="${cls}" style="color:var(--agent-opencode)" title="OpenCode">${OPENCODE_SVG}</span>`;
    }
    return `<span class="agent-dot" style="background:${agentColor(provider)}" title="${escHtml(provider)}"></span>`;
  }

  function renderEntitySubtitleHtml(item, isBots, isModels) {
    if (isBots) {
      const logo = renderProviderLogoHtml(item.agent);
      const label = item.model || item.agent || '';
      return `${logo}<span class="rank-sub-text">${escHtml(label)}</span>`;
    }
    if (isModels) {
      return `<span class="rank-sub-text">${escHtml(item.provider)}</span>`;
    }
    const agents = Array.isArray(item.agents) && item.agents.length ? item.agents : [];
    const logos = agents.length
      ? `<span class="provider-logo-row">${agents.slice(0, 4).map((a) => renderProviderLogoHtml(a)).join('')}</span>`
      : '';
    const extra = item.hostId && item.hostId !== 'local' ? item.hostId : item.kind === 'git' ? 'git' : 'folder';
    return `${logos}<span class="rank-sub-text">${escHtml(extra)}</span>`;
  }

  function metricAccentColor(metric) {
    if (metric === 'cost') return 'var(--action-text)';
    if (metric === 'speed') return 'var(--success)';
    if (metric === 'hitRate') return 'var(--chart-3)';
    return 'var(--chart-usage)';
  }

  function thresholdColor(pct) {
    if (pct >= 90) return 'var(--danger)';
    if (pct >= 75) return 'var(--warning)';
    return 'var(--chart-usage)';
  }

  function fallbackGradient(name) {
    const palettes = [
      'linear-gradient(135deg, #6366f1, #8b5cf6)',
      'linear-gradient(135deg, #0ea5e9, #06b6d4)',
      'linear-gradient(135deg, #f97316, #ec4899)',
      'linear-gradient(135deg, #10b981, #14b8a6)',
      'linear-gradient(135deg, #8b5cf6, #ec4899)',
      'linear-gradient(135deg, #3b82f6, #6366f1)'
    ];
    let h = 0;
    const s = String(name || 'B');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return palettes[h % palettes.length];
  }

  function botInitials(name) {
    const s = String(name || 'B').trim();
    if (!s) return 'B';
    // CJK first character or 1-2 uppercase ASCII letters
    if (/[\u4e00-\u9fff]/.test(s[0])) return s[0];
    const parts = s.split(/[-_\s]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return s.slice(0, 2).toUpperCase();
  }

  function escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ---------------------------------------------------------------------------
  // 4. Application State
  // ---------------------------------------------------------------------------
  // Sidebar storage survives sandboxed frames. Wide windows use worker storage
  // because the loopback origin (including its port) changes across launches.
  let prefKey = isWideMode ? 'dashboardPrefs.wide' : 'dashboardPrefs.sidebar';
  let preferences = {};
  try { preferences = JSON.parse(localStorage.getItem(prefKey) || '{}') || {}; } catch {}
  function readPref(key, fallback) {
    return Object.hasOwn(preferences, key) ? preferences[key] : fallback;
  }
  let saveTimer;
  async function flushPrefs() {
    clearTimeout(saveTimer);
    try {
      const copy = { ...preferences };
      if (isWideMode) await bridge.request('monitor.setPreferences', copy);
      else await window.orca?.storage?.set(prefKey, copy);
    } catch { /* Storage may be unavailable in an ephemeral frame. */ }
  }
  function writePref(key, value) {
    if (readPref(key, undefined) === value) return;
    preferences[key] = value;
    try { localStorage.setItem(prefKey, JSON.stringify(preferences)); } catch {}
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushPrefs, 100);
  }
  function option(key, choices, fallback) {
    const value = urlParams.get(key) ?? readPref(key, fallback);
    return choices.includes(value) ? value : fallback;
  }
  function initialSelection() {
    const focus = urlParams.get('focusDate') ?? (isPage && readPref('focusDate', null));
    const focusDate = /^\d{4}-\d\d-\d\d$/.test(focus) ? focus : null;
    const chartMode = option('chart', ['trend','live','heatmap'], 'trend');
    let metric = option('metric', ['tokens','speed','cost','hitRate'], 'tokens');
    if (chartMode === 'live') metric = 'speed';
    if (chartMode === 'heatmap' && metric === 'speed') metric = 'tokens';
    return {
      view: option('view', isPage ? ['tokens','bots','automations','machines'] : ['tokens','machines'], 'tokens'),
      range: option('range', ['today','24h','7d','30d','all'], '7d'),
      agent: urlParams.get('agent') || readPref('agent', 'all'),
      source: urlParams.get('source') || readPref('source', 'local'),
      metric, chartMode, focusDate,
      trendStyle: option('style', ['curve','bar'], isPage ? 'bar' : 'curve'),
      compositionMode: option('comp', ['content','billing','tools'], 'content'),
      compositionOpen: readPref('compositionOpen', false),
      layout: option('layout', ['grid','table'], 'table'),
      tab: option('tab', focusDate ? ['bots','projects','models','sessions'] : ['bots','projects','models'], 'bots'),
      sort: option('sort', ['tokens','speed','cost','recent'], 'tokens'),
      heroExpanded: option('expand', ['1','0'], '0') === '1'
    };
  }
  const state = {
    ...initialSelection(),
    focusTimestamp: null,
    search: '',
    showAllRows: false,
    expandedEntityKey: null,
    avatarsBySource: {},
    avatarsLoadedBySource: {},
    snapshot: null,
    loading: false
  };

  function selection() {
    if (state.view === 'overview') return {source:'local',range:'today',agent:'all',focusDate:null};
    return { source: state.source, range: state.range, agent: state.agent,
      focusDate: isPage && state.view !== 'tokens' ? null : state.focusDate };
  }
  function matchesSelection(data) {
    const q = selection();
    return data && (data.sourceId || 'local') === q.source && data.range === q.range &&
      data.agentFilter === q.agent && (data.focusDate || null) === q.focusDate;
  }
  function viewOptions() {
    return {
      ...selection(), focusDate: state.focusDate, view: state.view, tab: state.tab, metric: state.metric, chart: state.chartMode,
      style: state.trendStyle, comp: state.compositionMode, layout: state.layout, sort: state.sort,
      expand: state.heroExpanded ? '1' : '0'
    };
  }


  function getAvatarSrc(id) {
    // Treat bridge data as untrusted even when the worker already filtered it.
    const value = state.avatarsBySource[state.source]?.[id];
    const maxBytes = 64 * 1024;
    if (typeof value !== 'string' || value.length > 24 + Math.ceil(maxBytes / 3) * 4) return null;
    const match = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if (!match || match[1].length % 4 !== 0) return null;
    const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
    return match[1].length / 4 * 3 - padding <= maxBytes ? value : null;
  }

  async function copyToClipboard(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below for sandboxed frames
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  let toastTimer = null;
  function showToast(msg, duration = 3500) {
    const el = $('toastBanner');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('is-hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('is-hidden'), duration);
  }

  // ---------------------------------------------------------------------------
  // 5. Data Loading & Live Tick Merging
  // ---------------------------------------------------------------------------
  let bootRetryCount = 0;
  let bootRetryTimer = null;
  const lastAvatarAttemptBySource = {};
  const avatarRequests = new Set();

  async function loadAvatarsOnce(force = false, sourceId = state.source) {
    const sid = sourceId || 'local';
    if (avatarRequests.has(sid) || (state.avatarsLoadedBySource[sid] && !force)) return;
    avatarRequests.add(sid);
    lastAvatarAttemptBySource[sid] = Date.now();
    try {
      let after = '';
      const avatars = Object.create(null);
      for (;;) {
        const res = await bridge.request('monitor.getBotAvatars', {
          source: sid, forceRefresh: force && !after, ...(after ? {after} : {})
        });
        if (res?.unavailable || !res?.avatars) {
          state.avatarsLoadedBySource[sid] = false;
          return;
        }
        Object.assign(avatars,res.avatars);
        if (!res.nextAfter || res.nextAfter <= after) break;
        after = res.nextAfter;
      }
      state.avatarsBySource[sid] = avatars;
      state.avatarsLoadedBySource[sid] = true;
      if (state.snapshot && state.source === sid && state.view === 'tokens') {
        renderActiveRibbon();
        renderBreakdown();
      } else if (state.snapshot && state.source === sid && matchesSelection(state.snapshot)) {
        monitor.render();
      }
    } catch {
      // Retain the last good images while the tick loop retries.
      state.avatarsLoadedBySource[sid] = false;
    } finally {
      avatarRequests.delete(sid);
    }
  }

  let requestId = 0;
  let lastFullAt = 0;
  let lastTickAt = 0;
  let tickRequest = false;

  function acceptSnapshot(snap) {
    if (snap.sourceError && matchesSelection(state.snapshot) && !state.noHistory) {
      // Preserve history during temporary outages, but never present old rates as live.
      Object.assign(state.snapshot, {
        machines: snap.machines, hiddenMachines: snap.hiddenMachines, fleet: snap.fleet, tokenSources: snap.tokenSources
      });
      markStale(snap.sourceError);
      return;
    }
    state.noHistory = Boolean(snap.sourceError);
    state.snapshot = snap;
    state.source = snap.sourceId || 'local';
    state.stale = Boolean(snap.sourceError);
    lastTickAt = lastFullAt = Date.now();
    $('syncError').classList.add('is-hidden');
    $('tokensView').classList.remove('is-pending');
    $('botView').classList.remove('is-pending');
    $('overviewView').classList.remove('is-pending');
    applyStaticI18n();
    syncAgentDropdown(snap.availableAgents || []);
    renderAll();
    if (state.stale) markStale(snap.sourceError);
  }

  async function loadSnapshot(forceRefresh = false, background = false) {
    if (background && state.loading) return;
    const id = ++requestId;
    const query = selection();
    if (background) lastFullAt = Date.now();
    state.loading = true;
    clearTimeout(bootRetryTimer);
    if (!background) $('refreshBtn').classList.add('is-spinning');
    if (!matchesSelection(state.snapshot)) {
      $('tokensView').classList.add('is-pending');
      $('botView').classList.add('is-pending');
      $('overviewView').classList.add('is-pending');
      $('footerSync').textContent = t('syncing');
      $('exportBtn').disabled = true;
    }
    if (query.source === 'local') void loadAvatarsOnce(forceRefresh, query.source);
    try {
      const snap = await bridge.request('monitor.getSnapshot', { ...query, forceRefresh, allowPending:isPage || isSidebar });
      if (id !== requestId) return;
      bootRetryCount = 0;
      if (snap.sourceId !== query.source) {
        state.source = snap.sourceId || 'local';
        state.agent = 'all';
        clearDaySelection();
        return loadSnapshot(false);
      }
      if (query.focusDate && snap.focusDate !== query.focusDate && !snap.sourceError) {
        clearDaySelection();
        showToast(t('noFocus'));
      }
      if (!snap.loadingHistory && !snap.sourceError && query.agent !== 'all' && !(snap.availableAgents || []).includes(query.agent)) {
        state.agent = 'all';
        return loadSnapshot(false);
      }
      if (snap.range !== query.range || snap.agentFilter !== query.agent) throw new Error(t('retryBtn'));
      if (snap.sourceError && !matchesSelection(state.snapshot)) snap.focusDate = query.focusDate;
      acceptSnapshot(snap);
      // Discovery runs with the first snapshot. A restored LAN source may not
      // be addressable until that request succeeds.
      if (!snap.sourceError && query.source !== 'local') void loadAvatarsOnce(forceRefresh, query.source);
    } catch (err) {
      if (id !== requestId) return;
      const msg = err?.message || String(err);
      if (!background) showToast(t('loadFailed')(msg), 5000);
      if (matchesSelection(state.snapshot)) markStale(msg);
      else {
        $('footerSync').textContent = t('retrying')(msg.slice(0, 48));
        $('syncError').textContent = t('loadFailed')(msg);
        $('syncError').classList.remove('is-hidden');
      }
      bootRetryTimer = setTimeout(() => void loadSnapshot(false, true), Math.min(30000, 1500 * ++bootRetryCount));
    } finally {
      if (id === requestId) {
        state.loading = false;
        $('exportBtn').disabled = !matchesSelection(state.snapshot) || (state.view !== 'machines' && (state.stale || state.snapshot?.loadingHistory));
        $('refreshBtn').classList.remove('is-spinning');
      }
    }
  }

  function markStale(reason) {
    const snap = state.snapshot;
    if (!snap) return;
    state.stale = true;
    if (state.source !== 'local') snap.sourceError = reason;
    const last = snap.generatedAt && !state.noHistory ? new Date(snap.generatedAt).toLocaleTimeString(getLang()) : '—';
    $('syncError').textContent = `${t('stale')} · ${last}`;
    $('syncError').classList.remove('is-hidden');
    renderAll();
    $('footerSync').textContent = $('syncError').textContent;
  }

  async function requestOwnTick() {
    if (tickRequest || state.loading || document.hidden) return;
    tickRequest = true;
    const id = requestId;
    try {
      const tick = await bridge.request('monitor.getTick', selection());
      if (id === requestId && matchesSelection(tick)) applyLiveTick(tick);
    } catch (err) {
      if (id === requestId) markStale(err?.message || String(err));
    } finally {
      tickRequest = false;
    }
  }

  function applyLiveTick(tick) {
    syncLocaleIfChanged();
    const snap = state.snapshot;
    if (!snap || state.loading || !matchesSelection(snap)) return;
    if (snap.loadingHistory) return void loadSnapshot(false,true);
    if (tick.fleet) snap.fleet = tick.fleet;
    if (tick.machines) snap.machines = tick.machines;
    if (tick.hiddenMachines) snap.hiddenMachines = tick.hiddenMachines;
    if (!matchesSelection(tick)) {
      if (state.view === 'machines') renderMachines();
      void requestOwnTick();
      return;
    }
    lastTickAt = Date.now();
    if (tick.sourceError) {
      markStale(tick.sourceError);
      return;
    }
    if (state.stale || (tick.taskRevision != null && tick.taskRevision !== snap.taskRevision)) {
      void loadSnapshot(false, true);
      return;
    }
    const lastAv = lastAvatarAttemptBySource[state.source] || 0;
    if (!state.avatarsLoadedBySource[state.source] && Date.now() - lastAv > 8000) {
      void loadAvatarsOnce(false, state.source);
    }
    // Keep totals, billing, trends and daily rankings on a single complete
    // snapshot. Refresh all of them together when accounting changes.
    const totalsChanged = ['totalTokens','costUsd','requests','cacheHitRate'].some(
      (key) => key in tick.summary && snap.summary[key] !== tick.summary[key]
    );
    if (totalsChanged && Date.now() - lastFullAt >= 8000) {
      void loadSnapshot(false, true);
      return;
    }
    snap.generatedAt = tick.generatedAt;
    for (const key of ['liveSpeedTps','liveOutputSpeedTps','activeStreams','peakSpeedTps']) {
      if (key in tick.summary) snap.summary[key] = tick.summary[key];
    }
    snap.activeStreams = tick.activeStreams || [];
    if (tick.speedPoint && tick.speedPoint.timestamp > (snap.speedSeries.at(-1)?.timestamp || 0)) {
      snap.speedSeries.push(tick.speedPoint);
      if (snap.speedSeries.length > 60) snap.speedSeries.shift();
    }
    if (!selection().focusDate) {
      for (const [rows, updates] of [[snap.bots,tick.botLive],[snap.projects,tick.projectLive]]) {
        const live = new Map((updates || []).map(row => [row.id, row]));
        for (const row of rows || []) {
          const item = live.get(row.id);
          row.active = Boolean(item?.active);
          row.liveSpeedTps = item?.liveSpeedTps || 0;
          row.liveOutputSpeedTps = item?.liveOutputSpeedTps || 0;
          if (item) row.sparkline = item.sparkline;
          if (item?.signal) row.signal = item.signal;
        }
      }
      if (tick.modelLive) {
        const speeds = new Map(tick.modelLive.map(row => [row.provider + '::' + row.model, row.liveSpeedTps]));
        for (const row of snap.models || []) {
          row.liveSpeedTps = speeds.get(row.provider + '::' + row.model) || 0;
        }
      }
    }
    renderHeaderLive();
    if (state.view === 'tokens') {
      renderHero();
      renderActiveRibbon();
      if (state.chartMode === 'live') renderChart();
      if (!state.focusDate) renderBreakdown();
    } else if (state.view === 'machines') renderMachines();
    else monitor.render();
    renderFooter();
  }

  function checkFreshness() {
    if (document.hidden || state.loading || !state.snapshot) return;
    if (state.snapshot.loadingHistory) return void loadSnapshot(false,true);
    const interval = (state.snapshot.settings?.refreshIntervalSec || 2) * 1000;
    if (Date.now() - lastFullAt >= 30000) void loadSnapshot(false, true);
    else if (Date.now() - lastTickAt > Math.max(5000, interval * 2.5)) void requestOwnTick();
  }


  function syncSourceDropdown(sources) {
    const sel = $('sourceSelect');
    const wrap = $('sourceSelectWrap');
    if (!sel) return;
    const list = Array.isArray(sources) && sources.length
      ? sources
      : [{ id: 'local', name: t('localMachine'), kind: 'local', status: 'online', endpoint: null, hostname: null }];

    sel.textContent = '';
    for (const s of list) {
      const o = document.createElement('option');
      o.value = s.id;
      if (s.kind === 'local') {
        o.textContent = list.length > 1 && s.name ? `${t('localMachine')} (${s.name})` : t('localMachine');
      } else {
        o.textContent = s.status === 'offline' ? `${s.name} (${t('statusOffline')})` : s.name;
      }
      sel.appendChild(o);
    }
    const addOpt = document.createElement('option');
    addOpt.value = '__add_remote__';
    addOpt.textContent = t('addRemoteLanOption');
    sel.appendChild(addOpt);

    const hasSelected = list.some((s) => s.id === state.source);
    sel.value = hasSelected ? state.source : 'local';
    if (wrap) wrap.classList.toggle('is-remote', sel.value !== 'local');
    syncSelectPillLabel('sourceSelect', 'sourceSelectLabel');
  }

  function renderRemoteSourceBanner() {
    const el = $('remoteSourceBanner');
    const snap = state.snapshot;
    if (!el || !snap || snap.sourceId === 'local' || state.view === 'machines') {
      if (el) el.classList.add('is-hidden');
      return;
    }

    const srcInfo = (snap.tokenSources || []).find((s) => s.id === snap.sourceId);
    const endpoint = srcInfo?.endpoint || '';
    const errRaw = snap.sourceError || '';
    const isErr = Boolean(errRaw);

    let errText = '';
    if (isErr) {
      if (errRaw.startsWith('peer_unauthorized:')) {
        const machine = snap.machines?.find((m) => m.id === snap.sourceId);
        errText = t(machine && machineConfig(machine).signed ? 'lanUnauthorized' : 'remoteErrUnauthorized');
      }
      else if (errRaw.startsWith('peer_upgrade_required:')) errText = t('remoteErrUpgrade');
      else errText = t('remoteErrUnreachable');
    }

    el.classList.remove('is-hidden');
    el.classList.toggle('is-error', isErr);
    el.innerHTML = `
      <div class="remote-source-left">
        <span class="remote-source-dot"></span>
        <div class="remote-source-text">
          <strong>${escHtml(t('viewingRemote')(snap.sourceName || snap.sourceId))}</strong>
          ${endpoint ? `<span class="remote-source-endpoint mono">${escHtml(endpoint)}</span>` : ''}
          ${isErr ? `<span>— ${escHtml(errText)}</span>` : ''}
        </div>
      </div>
      <div class="remote-source-actions">
        ${isErr ? `<button type="button" class="pill-btn is-compact" id="remoteRetryBtn">${escHtml(t('retryBtn'))}</button>` : ''}
        <button type="button" class="pill-btn is-compact" id="remoteBackLocalBtn">${escHtml(t('backToLocal'))}</button>
      </div>
    `;

    el.querySelector('#remoteRetryBtn')?.addEventListener('click', () => {
      void loadSnapshot(true);
    });
    el.querySelector('#remoteBackLocalBtn')?.addEventListener('click', () => {
      state.source = 'local';
      state.agent = 'all';
      filterChanged();
    });
  }

  function syncAgentDropdown(agents) {
    const sel = $('agentSelect');
    if (!sel) return;
    const prev = state.agent;
    const opts = ['all', ...agents];
    const currentVals = Array.from(sel.options).map((o) => o.value);
    if (currentVals.join(',') === opts.join(',')) {
      if (sel.options[0]) sel.options[0].textContent = t('allAgents');
      sel.value = opts.includes(prev) ? prev : 'all';
      syncSelectPillLabel('agentSelect', 'agentSelectLabel');
      return;
    }
    sel.textContent = '';
    for (const a of opts) {
      const o = document.createElement('option');
      o.value = a;
      o.textContent = a === 'all' ? t('allAgents') : a;
      sel.appendChild(o);
    }
    sel.value = opts.includes(prev) ? prev : 'all';
    syncSelectPillLabel('agentSelect', 'agentSelectLabel');
  }

  // ---------------------------------------------------------------------------
  // 6. Rendering — Header, Hero, Smooth Spline Charts, Heatmap, Avatars, Machines
  // ---------------------------------------------------------------------------
  function renderAll() {
    syncSourceDropdown(state.snapshot?.tokenSources || []);
    syncControls();
    renderHeaderLive();
    renderRemoteSourceBanner();
    const pending = state.snapshot?.loadingHistory === true;
    document.body.classList.toggle('is-loading-history',pending);
    $('loadingHistory').classList.toggle('is-hidden', !pending || state.view === 'machines');
    if (pending) monitor.loading();
    if (state.view === 'tokens') {
      const explorer = !pending && isPage && monitor.explorer();
      if (!explorer && !pending) {
        renderHero();
        renderBudgets();
        renderComposition();
        renderChart();
        renderActiveRibbon();
      }
      if (!pending) renderBreakdown();
      if (isPage && !pending) monitor.costDrivers();
    } else if (state.view === 'machines') renderMachines();
    else monitor.render();
    renderFooter();
    if (isPage && !(pending && state.view === 'tokens')) monitor.restorePosition();
  }

  function renderHeaderLive() {
    const snap = state.snapshot;
    if (!snap) return;
    const badge = $('liveBadge');
    const txt = $('liveBadgeText');
    const tps = snap.summary.liveSpeedTps || 0;
    const active = snap.summary.activeStreams || 0;

    if (state.stale) {
      badge.classList.remove('is-streaming');
      badge.classList.add('is-idle');
      txt.textContent = t('statusOffline');
    } else if (tps >= 0.5 || active > 0) {
      badge.classList.add('is-streaming');
      badge.classList.remove('is-idle');
      txt.textContent = narrow.matches || tps < 0.5 ? `${active} ${t('active')}` : fmtSpeed(tps);
    } else {
      badge.classList.remove('is-streaming');
      badge.classList.add('is-idle');
      txt.textContent = t('idle');
    }

    const mc = $('navMachineCount');
    if (isPage) monitor.counts();
    if (mc && snap.fleet) {
      mc.textContent = `${snap.fleet.onlineMachines}/${snap.fleet.totalMachines}`;
    }
  }

  function renderBudgets() {
    const strip = $('budgetStrip');
    const b = state.snapshot.budgets;
    strip.classList.toggle('is-hidden', !b || state.source !== 'local');
    if (!b || state.source !== 'local') return;
    const items = [];
    for (const [period, label] of [['daily',t('rangeToday')],['monthly',t('month')]]) {
      for (const cost of [false,true]) {
        const limit = b[period + (cost ? 'CostLimitUsd' : 'TokenLimit')];
        if (!(limit > 0)) continue;
        const value = b[period + (cost ? 'CostUsd' : 'Tokens')];
        const fmt = n => cost ? '$' + n.toFixed(2) : fmtTokens(n);
        const ratio = value * 100 / limit;
        const severity = ratio >= 100 ? 'high' : ratio >= 80 ? 'near' : '';
        const name = label + ' · ' + (cost ? 'USD' : 'Token');
        items.push(`<div class="budget ${severity}">
          <span>${name}</span><b class="mono">${fmt(value)} / ${fmt(limit)}</b>
          <meter aria-label="${name}" min="0" max="100" value="${Math.min(ratio,100)}"></meter>
          <strong class="mono">${Math.floor(ratio)}%</strong></div>`);
      }
    }
    strip.innerHTML = `<h3>${t('budgets')}</h3>${items.join('')}`;
  }


  function renderHero() {
    const snap = state.snapshot;
    if (!snap) return;
    const s = snap.summary;

    $('heroTokens').textContent = fmtTokens(s.totalTokens);
    $('heroTokens').title = fmtInt(s.totalTokens);
    $('heroTokensSub').textContent = `${fmtInt(s.sessions)} ${t('sessions')} · ${fmtInt(s.requests)} ${t('requests')}`;

    const liveTps = state.stale ? 0 : s.liveSpeedTps || 0;
    const speedEl = $('heroSpeed');
    speedEl.textContent = state.stale ? '—' : liveTps > 0 ? fmtSpeed(liveTps) : '0 tok/s';
    speedEl.style.color = liveTps > 0 ? 'var(--success-text)' : '';
    $('heroSpeedSub').textContent =
      liveTps > 0
        ? `${t('liveNow')} · ${t('avg')} ${fmtSpeed(s.avgSpeedTps)}`
        : `${t('avg')} ${fmtSpeed(s.avgSpeedTps)} · ${t('peak')} ${fmtSpeed(s.peakSpeedTps)}`;
    const dot = $('heroSpeedDot');
    if (dot) dot.classList.toggle('is-hidden', state.stale || !(liveTps > 0 || s.activeStreams > 0));

    $('heroCost').textContent = fmtMoney(s.costUsd, 2);
    $('heroCost').title = fmtMoney(s.costUsd, 6);
    $('heroCostSub').textContent = `${fmtInt(s.requests)} ${t('requests')}`;

    $('heroHitRate').textContent = s.inputTokens > 0 ? fmtPct(s.cacheHitRate) : '—';
    const read = document.createElement('span');
    read.className = 'cache-amount';
    read.textContent = `${t('cacheReadShort')} ${fmtTokens(s.cacheReadTokens)}`;
    $('heroHitSub').replaceChildren(read);

    const previous = snap.previousSummary;
    for (const [key, label, id] of [
      ['totalTokens','metricTotalTokens','heroTokensSub'], ['avgSpeedTps','ttAvgSpeed','heroSpeedSub'],
      ['costUsd','metricEstCost','heroCostSub'], ['cacheHitRate','metricCacheHit','heroHitSub']
    ]) {
      const old = previous?.[key];
      if (!(old > 0)) continue;
      const points = key === 'cacheHitRate';
      const change = 100 * (s[key] - old) / (points ? 1 : old);
      const delta = `${change > 0 ? '+' : ''}${change.toFixed(1)}${points ? ' ' + t('pp') : '%'}`;
      const tag = document.createElement('span');
      tag.className = 'delta';
      tag.textContent = delta;
      tag.title = `${t('previous')} · ${t(label)}`;
      if (key === 'costUsd' || key === 'totalTokens') $(id).textContent = t('previous');
      if (key === 'avgSpeedTps') $(id).textContent = `${t('avg')} ${fmtSpeed(s.avgSpeedTps)}`;
      $(id).append(tag);
    }
    const saved = Number.isFinite(s.cacheSavingsUsd) ? `${t('saved')} ${fmtMoney(s.cacheSavingsUsd)}` : '';
    const counts = `${fmtInt(s.sessions)} ${t('sessions')} · ${fmtInt(s.requests)} ${t('requests')}`;
    $('comparisonDetail').replaceChildren(...[counts, saved].filter(Boolean).map(text => {
      const stat = document.createElement('span');
      stat.textContent = text;
      return stat;
    }));
    $('priceNote').textContent = [t('pricing'), snap.settings?.currency === 'CNY' && `1 USD ≈ ${USD_TO_CNY} CNY`].filter(Boolean).join(' · ');
    $('heroCost').title = [$('heroCost').title, saved, $('priceNote').textContent].filter(Boolean).join(' · ');
    if (state.noHistory) {
      for (const key of ['heroTokens','heroCost','heroHitRate']) $(key).textContent = '—';
    }
    $('subFreshInput').textContent = fmtTokens(s.freshInputTokens);
    $('subFreshInput').title = fmtInt(s.freshInputTokens);
    $('subOutput').textContent = fmtTokens(s.outputTokens) + (s.outputHasEstimate ? ' *' : '');
    $('subOutput').title = fmtInt(s.outputTokens) + (s.outputHasEstimate ? ` (${t('estNote')})` : '');
    $('subCacheWrite').textContent = s.cacheWriteTokens > 0 ? fmtTokens(s.cacheWriteTokens) : '0';
    $('subCacheWrite').title = fmtInt(s.cacheWriteTokens);
    $('subCacheRead').textContent = fmtTokens(s.cacheReadTokens);
    $('subCacheRead').title = fmtInt(s.cacheReadTokens);
  }

  function renderChart() {
    const snap = state.snapshot;
    const wrap = $('chartContainer');
    const meta = $('chartMeta');
    const tt = $('chartTooltip');
    const styleSw = $('trendStyleSwitcher');
    if (tt) tt.classList.add('is-hidden');
    if (styleSw) styleSw.classList.toggle('is-hidden', state.chartMode !== 'trend');
    if (!snap || !wrap) return;

    $('chartNote').textContent = state.chartMode === 'live' ? '' : t('dayHint');
    if (state.chartMode === 'live' && state.stale) {
      meta.textContent = t('statusOffline');
      wrap.innerHTML = `<div class="empty-state">${escHtml(t('statusOffline'))}</div>`;
    } else if (state.chartMode === 'live') {
      renderLiveSpeedChart(wrap, meta, snap.speedSeries || []);
    } else if (state.chartMode === 'heatmap') {
      renderHeatmap(wrap, meta, snap.heatmap || []);
    } else {
      renderTrendChart(wrap, meta, snap.trends || []);
    }
  }

  /** CC Switch smart Y-axis floor for cache hit rate (0..100%) so high hit rates show clear contrast. */
  function hitRateFloorPercent(vals) {
    const positive = vals.filter((v) => v > 0);
    if (!positive.length) return 0;
    const min = Math.min(...positive);
    const padded = min - Math.max((100 - min) / 2, 2);
    const floor = Math.floor(padded / 5) * 5;
    return floor < 50 ? 0 : Math.min(95, floor);
  }

  function renderTrendChart(wrap, meta, buckets) {
    if (!buckets.length) {
      wrap.innerHTML = `<div class="empty-state">${escHtml(t('noData'))}</div>`;
      if (meta) meta.textContent = '';
      return;
    }

    const metric = state.metric;
    const getVal = (b) => {
      if (metric === 'cost') return b.costUsd || 0;
      if (metric === 'speed') return b.avgSpeedTps || 0;
      if (metric === 'hitRate') return (b.hitRate || 0) * 100;
      return b.tokens || 0;
    };
    const fmtVal = (v) => {
      if (metric === 'cost') return fmtMoney(v, 2);
      if (metric === 'speed') return fmtSpeed(v);
      if (metric === 'hitRate') return `${v.toFixed(v % 1 === 0 ? 0 : 1)}%`;
      return fmtTokens(v);
    };

    const vals = buckets.map(getVal);
    const minDomain = metric === 'hitRate' ? hitRateFloorPercent(vals) : 0;
    const rawMax = Math.max(metric === 'hitRate' ? 100 : 1, ...vals);
    const maxDomain = metric === 'hitRate' ? 100 : rawMax * 1.08;
    const span = Math.max(1e-6, maxDomain - minDomain);
    const peakVal = Math.max(0, ...vals);
    const peakIndex = vals.indexOf(peakVal);
    const peak = buckets[peakIndex];
    const peakLabel = `${metric === 'speed' ? t('avg') + ' · ' : ''}${t('peak')} ${fmtVal(peakVal)}`;
    meta.textContent = peakLabel;
    if (peakVal > 0 && peak?.date) {
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.id = 'peakJump';
      jump.textContent = narrow.matches ? peakLabel : `${peakLabel} · ${peak.label}`;
      jump.title = `${peakLabel} · ${peak.date} · ${t('sessionTab')}`;
      jump.setAttribute('aria-label', jump.title);
      jump.addEventListener('click', () => selectDay(peak.date, peak.timestamp, true));
      meta.replaceChildren(jump);
    }

    const width = Math.max(260, Math.floor(wrap.clientWidth || 340));
    const height = narrow.matches ? 116 : width >= 640 ? 204 : 168;
    const padL = Math.max(48,fmtVal(maxDomain).length*6.3+11);
    const padR = 14;
    const padT = 14;
    const padB = 26;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const baseY = padT + plotH;
    const n = buckets.length;
    const bar = state.trendStyle === 'bar';
    const stepX = n > 1 ? plotW / (bar ? n : n - 1) : plotW;

    const pts = buckets.map((b, i) => {
      const x = n > 1 ? padL + (i + (bar ? .5 : 0)) * stepX : padL + plotW / 2;
      const clamped = Math.max(minDomain, vals[i]);
      const y = baseY - ((clamped - minDomain) / span) * plotH;
      return { x, y, b, v: vals[i] };
    });

    const accent = metricAccentColor(metric);

    // Subtle horizontal dashed gridlines (4 levels)
    let gridSvg = '';
    for (let g = 0; g <= 3; g++) {
      const ratio = g / 3;
      const y = baseY - ratio * plotH;
      const tickVal = minDomain + span * ratio;
      gridSvg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1" stroke-dasharray="${g === 0 ? '' : '2 4'}" />`;
      gridSvg += `<text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="var(--text-3)" font-size="10" font-family="var(--font-mono)">${escHtml(fmtVal(tickVal))}</text>`;
    }

    // Collision-free X-axis labels (minimum 50px gap between tick centers)
    let xLabelsSvg = '';
    const maxLabels = Math.max(2, Math.floor(plotW / 54));
    const stride = n > maxLabels ? Math.ceil((n - 1) / (maxLabels - 1)) : 1;
    let lastLabelX = -999;
    for (let i = 0; i < n; i++) {
      const isLast = i === n - 1;
      if (i % stride !== 0 && !isLast) continue;
      const p = pts[i];
      if (isLast && p.x - lastLabelX < 40 && i > 0) continue;
      lastLabelX = p.x;
      const anchor = bar && stepX >= 42 ? 'middle' : i === 0 ? 'start' : isLast ? 'end' : 'middle';
      xLabelsSvg += `<text x="${p.x.toFixed(1)}" y="${height - 6}" text-anchor="${anchor}" fill="var(--text-3)" font-size="10" font-family="var(--font-mono)">${escHtml(p.b.label)}</text>`;
    }

    let seriesSvg = '';
    if (state.trendStyle === 'bar') {
      const barW = Math.max(4, Math.min(28, (plotW / Math.max(1, n)) * 0.54));
      seriesSvg = pts
        .map((p) => {
          const bh = Math.max(0, baseY - p.y);
          if (bh < 0.5) return '';
          return `<rect x="${(p.x - barW / 2).toFixed(1)}" y="${p.y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3.5" fill="url(#trendBarGrad)" />`;
        })
        .join('');
    } else {
      // Silky-smooth Fritsch-Carlson Monotone Cubic Bezier Curve + Soft Multi-Stop Area + Luminous Halo!
      const smoothLine = monotoneSplinePath(pts);
      const smoothArea = monotoneAreaPath(pts, baseY);
      const singleDot = n === 1 ? `<circle cx="${pts[0].x.toFixed(1)}" cy="${pts[0].y.toFixed(1)}" r="4" fill="${accent}" />` : '';
      seriesSvg = `
        <path d="${smoothArea}" fill="url(#trendAreaGrad)" />
        <path d="${smoothLine}" fill="none" stroke="${accent}" stroke-width="5.5" stroke-opacity="0.14" stroke-linecap="round" stroke-linejoin="round" />
        <path d="${smoothLine}" fill="none" stroke="${accent}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />
        ${singleDot}
      `;
    }

    wrap.innerHTML = `
      <svg class="chart-svg" viewBox="0 0 ${width} ${height}">
        <defs>
          <linearGradient id="trendAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${accent}" stop-opacity="0.28" />
            <stop offset="55%" stop-color="${accent}" stop-opacity="0.08" />
            <stop offset="100%" stop-color="${accent}" stop-opacity="0.00" />
          </linearGradient>
          <linearGradient id="trendBarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${accent}" stop-opacity="0.92" />
            <stop offset="100%" stop-color="${accent}" stop-opacity="0.38" />
          </linearGradient>
        </defs>
        ${gridSvg}
        ${seriesSvg}
        <line id="hoverGuide" x1="0" y1="${padT}" x2="0" y2="${baseY}" stroke="var(--border-strong)" stroke-width="1" stroke-dasharray="3 3" visibility="hidden" />
        <circle id="hoverHalo" cx="0" cy="0" r="8" fill="${accent}" fill-opacity="0.22" visibility="hidden" />
        <circle id="hoverDot" cx="0" cy="0" r="4" fill="${accent}" stroke="var(--bg-card)" stroke-width="2" visibility="hidden" />
        ${xLabelsSvg}
        <rect id="chartHit" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent" style="cursor:crosshair" />
      </svg>
    `;

    const svg = wrap.querySelector('svg');
    // Several hourly buckets can refer to the same calendar date.
    const pinned = pts.findIndex(p => p.b.date === state.focusDate && p.b.timestamp === state.focusTimestamp);
    const focusIndex = pinned >= 0 ? pinned : pts.findIndex(p => p.b.date === state.focusDate);
    let selected = focusIndex < 0 ? peakIndex : focusIndex;
    const hit = svg.querySelector('#chartHit');
    const guide = svg.querySelector('#hoverGuide');
    const halo = svg.querySelector('#hoverHalo');
    const dot = svg.querySelector('#hoverDot');
    const tt = $('chartTooltip');

    function showPoint(index) {
      const p = pts[index];
      for (const [node, keys] of [[guide, ['x1','x2']], [halo, ['cx']], [dot, ['cx']]]) {
        for (const key of keys) node.setAttribute(key, p.x);
        if (node !== guide) node.setAttribute('cy', p.y);
        node.setAttribute('visibility', 'visible');
      }
      hit.setAttribute('aria-label', `${t('dayHint')} · ${p.b.label} · ${fmtVal(p.v)}`);
    }
    function nearest(ev) {
      const rect = svg.getBoundingClientRect();
      const relX = ((ev.clientX - rect.left) / rect.width) * width;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const d = Math.abs(pts[i].x - relX);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return bestIdx;
    }
    hit.setAttribute('tabindex','0');
    hit.setAttribute('role','button');
    hit.setAttribute('aria-label', t('dayHint'));
    if (focusIndex >= 0) showPoint(focusIndex);
    hit.addEventListener('focus', () => showPoint(selected));
    hit.addEventListener('blur', () => { $('chartNote').textContent = t('dayHint'); });
    hit.addEventListener('click', ev => {
      const {date, timestamp} = pts[nearest(ev)].b;
      if (date) selectDay(date, timestamp);
      else showToast(t('noFocus'));
    });
    hit.addEventListener('keydown', ev => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        if (pts[selected].b.date) selectDay(pts[selected].b.date, pts[selected].b.timestamp);
        else showToast(t('noFocus'));
      } else if (['ArrowLeft','ArrowRight'].includes(ev.key)) {
        ev.preventDefault();
        selected = Math.min(pts.length - 1, Math.max(0, selected + (ev.key === 'ArrowLeft' ? -1 : 1)));
        showPoint(selected);
        $('chartNote').textContent = `${pts[selected].b.label} · ${fmtVal(pts[selected].v)}`;
      }
    });
    hit.addEventListener('mousemove', (ev) => {
      selected = nearest(ev);
      const p = pts[selected];
      showPoint(selected);

      tt.innerHTML = `
        <div class="tt-title mono"><span>${escHtml(p.b.label)}</span><span style="color:${accent}">${escHtml(fmtVal(p.v))}</span></div>
        <div class="tt-row"><span class="tt-key">${escHtml(t('ttTokens'))}</span><span class="tt-val mono">${escHtml(fmtTokens(p.b.tokens))}</span></div>
        <div class="tt-row"><span class="tt-key">${escHtml(t('ttInOut'))}</span><span class="tt-val mono">${escHtml(fmtTokens(p.b.inputTokens))} / ${escHtml(fmtTokens(p.b.outputTokens))}</span></div>
        <div class="tt-row"><span class="tt-key">${escHtml(t('ttCacheHit'))}</span><span class="tt-val mono">${escHtml(fmtPct(p.b.hitRate))}</span></div>
        <div class="tt-row"><span class="tt-key">${escHtml(t('ttAvgSpeed'))}</span><span class="tt-val mono">${escHtml(fmtSpeed(p.b.avgSpeedTps))}</span></div>
        <div class="tt-row"><span class="tt-key">${escHtml(t('ttCost'))}</span><span class="tt-val mono">${escHtml(fmtMoney(p.b.costUsd, 2))}</span></div>
      `;
      tt.classList.remove('is-hidden');
      const stageRect = $('chartStage').getBoundingClientRect();
      const leftPx = ev.clientX - stageRect.left;
      const ttW = tt.offsetWidth || 176;
      const finalLeft = leftPx + ttW + 16 > stageRect.width ? Math.max(4, leftPx - ttW - 12) : leftPx + 12;
      tt.style.left = `${finalLeft}px`;
      tt.style.top = '10px';
    });

    hit.addEventListener('mouseleave', () => {
      if (focusIndex >= 0) { showPoint(focusIndex); tt.classList.add('is-hidden'); return; }
      guide.setAttribute('visibility', 'hidden');
      halo.setAttribute('visibility', 'hidden');
      dot.setAttribute('visibility', 'hidden');
      tt.classList.add('is-hidden');
    });
  }

  function renderLiveSpeedChart(wrap, meta, series) {
    const padded = series.length >= 2 ? series : [
      { timestamp: Date.now() - 2000, totalTps: 0, outputTps: 0, activeStreams: 0 },
      ...(series.length ? series : [{ timestamp: Date.now(), totalTps: 0, outputTps: 0, activeStreams: 0 }])
    ];
    const maxTps = Math.max(10, ...padded.map((p) => p.totalTps || 0)) * 1.1;
    const latest = padded[padded.length - 1];
    if (meta) {
      meta.textContent = `${t('liveNow')} ${fmtSpeed(latest.totalTps)} · ${t('avg')} ${fmtSpeed(latest.outputTps)}`;
    }

    const width = Math.max(260, Math.floor(wrap.clientWidth || 340));
    const height = narrow.matches ? 116 : width >= 640 ? 204 : 168;
    const padL = 48;
    const padR = 14;
    const padT = 14;
    const padB = 24;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const baseY = padT + plotH;
    const n = padded.length;

    const toPts = (getter) =>
      padded.map((s, i) => ({
        x: padL + (n > 1 ? (i / (n - 1)) * plotW : plotW),
        y: baseY - ((getter(s) || 0) / maxTps) * plotH
      }));

    const totPts = toPts((s) => s.totalTps);
    const outPts = toPts((s) => s.outputTps);

    let gridSvg = '';
    for (let g = 0; g <= 3; g++) {
      const r = g / 3;
      const y = baseY - r * plotH;
      gridSvg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1" stroke-dasharray="${g === 0 ? '' : '2 4'}" />`;
      gridSvg += `<text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="var(--text-3)" font-size="10" font-family="var(--font-mono)">${escHtml(fmtTokens(maxTps * r))}/s</text>`;
    }

    const spanSec = Math.max(2, Math.round((padded[n - 1].timestamp - padded[0].timestamp) / 1000));
    const totLine = monotoneSplinePath(totPts);
    const totArea = monotoneAreaPath(totPts, baseY);
    const outLine = monotoneSplinePath(outPts);

    wrap.innerHTML = `
      <svg class="chart-svg" viewBox="0 0 ${width} ${height}">
        <defs>
          <linearGradient id="liveTotGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--success)" stop-opacity="0.28" />
            <stop offset="100%" stop-color="var(--success)" stop-opacity="0.00" />
          </linearGradient>
        </defs>
        ${gridSvg}
        <path d="${totArea}" fill="url(#liveTotGrad)" />
        <path d="${totLine}" fill="none" stroke="var(--success)" stroke-width="5" stroke-opacity="0.14" stroke-linecap="round" />
        <path d="${totLine}" fill="none" stroke="var(--success)" stroke-width="2.1" stroke-linecap="round" />
        <path d="${outLine}" fill="none" stroke="var(--chart-2)" stroke-width="1.6" stroke-dasharray="4 3" stroke-linecap="round" />
        <text x="${padL}" y="${height - 6}" fill="var(--text-3)" font-size="10" font-family="var(--font-mono)">-${spanSec}s</text>
        <text x="${width - padR}" y="${height - 6}" text-anchor="end" fill="var(--text-3)" font-size="10" font-family="var(--font-mono)">${escHtml(t('nowLabel'))}</text>
      </svg>
    `;
  }

  function renderHeatmap(wrap, meta, days) {
    const byDate = new Map(days.map((d) => [d.date, d]));
    const metric = state.metric;
    const valOf = (d) => {
      if (!d) return 0;
      if (metric === 'cost') return d.costUsd || 0;
      if (metric === 'hitRate') return d.hitRate || 0;
      return d.tokens || 0;
    };

    const nonZero = days.map(valOf).filter((v) => v > 0).sort((a, b) => a - b);
    const q = (p) => (nonZero.length ? nonZero[Math.min(nonZero.length - 1, Math.floor(nonZero.length * p))] : 0);
    const t1 = q(0.25), t2 = q(0.5), t3 = q(0.75);
    const levelOf = (v) => {
      if (v <= 0) return 0;
      if (v <= t1) return 1;
      if (v <= t2) return 2;
      if (v <= t3) return 3;
      return 4;
    };

    const containerW = Math.max(260, Math.floor(wrap.clientWidth || 360));
    const weeksCount = 53;
    const firstDay = state.snapshot.heatmapStart ?? days[0]?.date;
    // Use the source's calendar. Construct dates with local components to
    // avoid shifting YYYY-MM-DD back one day west of UTC.
    const sourceDate = state.snapshot.sourceToday;
    const today = /^\d{4}-\d\d-\d\d$/.test(sourceDate) ? new Date(sourceDate + 'T12:00:00') : new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const weekday = (todayStart.getDay() + 6) % 7;
    const dateAt = offset => new Date(today.getFullYear(), today.getMonth(), today.getDate() - weekday - (weeksCount - 1) * 7 + offset);

    const gap = 3;
    const padL = 22;
    const padT = 18;
    const cell = Math.max(10, Math.min(17, Math.floor((containerW - padL - 6) / weeksCount) - gap));
    const svgW = padL + weeksCount * (cell + gap) + 4;
    const svgH = padT + 7 * (cell + gap) + 4;

    const heatColors = ['var(--heat-0)', 'var(--heat-1)', 'var(--heat-2)', 'var(--heat-3)', 'var(--heat-4)'];
    let cellsSvg = '';
    let monthLabels = '';
    let prevMonth = -1;
    let totalRangeTokens = 0;
    let totalCost = 0;

    for (let w = 0; w < weeksCount; w++) {
      const weekDate = dateAt(w * 7);
      if (weekDate.getMonth() !== prevMonth) {
        prevMonth = weekDate.getMonth();
        const mLabel = t('monthLabel')(prevMonth);
        monthLabels += `<text x="${padL + w * (cell + gap)}" y="11" fill="var(--text-3)" font-size="9.5" font-family="var(--font-mono)">${escHtml(mLabel)}</text>`;
      }
      for (let d = 0; d < 7; d++) {
        const dt = dateAt(w * 7 + d);
        if (dt > todayStart) continue;
        const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        const rec = byDate.get(key);
        const val = valOf(rec);
        const lvl = levelOf(val);
        if (rec) totalRangeTokens += rec.tokens || 0;
        const x = padL + w * (cell + gap);
        const y = padT + d * (cell + gap);
        totalCost += rec?.costUsd || 0;
        const covered = firstDay && key >= firstDay;
        const stroke = key === state.focusDate ? 'var(--text-1)' : 'none';
        cellsSvg += `<rect class="heat-cell" data-date="${key}" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.5"
          ${covered ? 'role="button" tabindex="-1"' : 'aria-disabled="true"'} aria-label="${key} · ${covered ? fmtTokens(rec?.tokens) : t('noCoverage')}"
          fill="${covered ? heatColors[lvl] : 'url(#missingDay)'}" stroke="${stroke}" stroke-width="2" />`;
      }
    }

    const dayLabels = t('weekdays');
    let yLabels = '';
    for (let d = 0; d < 7; d++) {
      if (!dayLabels[d]) continue;
      yLabels += `<text x="19" y="${padT + d * (cell + gap) + cell - 2}" text-anchor="end" fill="var(--text-3)" font-size="9">${escHtml(dayLabels[d])}</text>`;
    }

    if (meta) {
      const heatLabel = metric === 'cost' ? fmtMoney(totalCost) : metric === 'hitRate' ? t('metricCacheHit') : fmtTokens(totalRangeTokens);
      meta.textContent = `${weeksCount} ${t('heatWeeks')} · ${heatLabel}`;
    }

    wrap.innerHTML = `
      <div class="heatmap-wrap">
        <div class="heatmap-grid-scroll">
          <svg width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}" style="display:block;">
            <defs><pattern id="missingDay" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M0 5L5 0" stroke="var(--border-strong)" /></pattern></defs>
            ${monthLabels}
            ${yLabels}
            ${cellsSvg}
          </svg>
        </div>
        <div class="heatmap-legend">
          <span>${firstDay ? `${escHtml(firstDay)} → ${escHtml(sourceDate || t('rangeToday'))}` : t('noCoverage')}</span>
          <span class="heatmap-swatches">
            <span>${escHtml(t('less'))}</span>
            ${heatColors.map((c) => `<span class="heat-swatch" style="background:${c}"></span>`).join('')}
            <span>${escHtml(t('more'))}</span>
          </span>
        </div>
      </div>
    `;

    const tt = $('chartTooltip');
    const scroll = wrap.querySelector('.heatmap-grid-scroll');
    const cells = Array.from(wrap.querySelectorAll('.heat-cell[role=button]'));
    const start = cells.find(c => c.dataset.date === state.focusDate) || cells.at(-1);
    if (start) {
      start.tabIndex = 0;
      scroll.scrollLeft = Number(start.getAttribute('x')) - scroll.clientWidth / 2;
    }
    cells.forEach((cellEl, index) => {
      cellEl.addEventListener('click', () => selectDay(cellEl.dataset.date));
      cellEl.addEventListener('keydown', (ev) => {
        const step = {ArrowLeft:-7, ArrowRight:7, ArrowUp:-1, ArrowDown:1}[ev.key];
        if (step && cells[index + step]) {
          ev.preventDefault();
          cellEl.tabIndex = -1;
          cells[index + step].tabIndex = 0;
          cells[index + step].focus();
        } else if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          selectDay(cellEl.dataset.date);
        }
      });
      cellEl.addEventListener('mouseenter', (ev) => {
        const key = cellEl.getAttribute('data-date');
        const rec = byDate.get(key);
        tt.innerHTML = `
          <div class="tt-title mono"><span>${escHtml(key)}</span></div>
          <div class="tt-row"><span class="tt-key">${escHtml(t('ttTokens'))}</span><span class="tt-val mono">${escHtml(fmtTokens(rec?.tokens || 0))}</span></div>
          <div class="tt-row"><span class="tt-key">${escHtml(t('requestsLabel'))}</span><span class="tt-val mono">${escHtml(fmtInt(rec?.requests || 0))}</span></div>
          <div class="tt-row"><span class="tt-key">${escHtml(t('ttCacheHit'))}</span><span class="tt-val mono">${escHtml(rec ? fmtPct(rec.hitRate) : '—')}</span></div>
          <div class="tt-row"><span class="tt-key">${escHtml(t('ttCost'))}</span><span class="tt-val mono">${escHtml(fmtMoney(rec?.costUsd || 0, 2))}</span></div>
        `;
        tt.classList.remove('is-hidden');
        const stageRect = $('chartStage').getBoundingClientRect();
        const leftPx = ev.clientX - stageRect.left;
        const ttW = tt.offsetWidth || 160;
        tt.style.left = `${leftPx + ttW + 14 > stageRect.width ? Math.max(4, leftPx - ttW - 10) : leftPx + 10}px`;
        tt.style.top = '8px';
      });
      cellEl.addEventListener('mouseleave', () => tt.classList.add('is-hidden'));
    });
  }

  function renderActiveRibbon() {
    const el = $('activeStreamsRibbon');
    const snap = state.snapshot;
    if (!el || !snap) return;
    // Show only genuinely active streams; always display live speed (tok/s) consistently
    const streams = (snap.activeStreams || []).filter((s) => s.state === 'running' || (s.liveSpeedTps || 0) >= 0.5);
    if (state.stale || !streams.length) {
      el.classList.add('is-hidden');
      return;
    }
    el.classList.remove('is-hidden');
    el.innerHTML = streams
      .slice(0, 8)
      .map((s) => {
        const speed = Number(s.liveSpeedTps) || 0;
        const streaming = speed >= 0.5;
        const avSrc = s.entityKind === 'bot' ? getAvatarSrc(s.entityId) : null;
        const iconHtml = avSrc
          ? `<img class="stream-avatar" src="${escHtml(avSrc)}" alt="" />`
          : `<span style="margin-left:3px;display:inline-flex;">${renderProviderLogoHtml(s.agent)}</span>`;
        const speedLabel = fmtSpeed(streaming ? speed : 0);
        const titleParts = [s.entityName, speedLabel];
        if (s.turnTokens > 0) titleParts.push(`${fmtTokens(s.turnTokens)} tok`);
        return `
          <span class="stream-chip ${streaming ? 'is-running' : ''}" title="${escHtml(titleParts.join(' · '))}">
            ${iconHtml}
            <span>${escHtml(s.entityName)}</span>
            <span class="stream-speed mono">${escHtml(speedLabel)}</span>
          </span>
        `;
      })
      .join('');
  }

  function buildMiniSparkSvg(values, color) {
    const arr = values && values.length >= 2 ? values : [0, 0];
    const maxV = Math.max(1, ...arr);
    const w = 52;
    const h = 16;
    const pts = arr.map((v, i) => ({
      x: (i / (arr.length - 1)) * w,
      y: h - 2 - (v / maxV) * (h - 4)
    }));
    const d = monotoneSplinePath(pts);
    const area = monotoneAreaPath(pts, h);
    return `
      <svg class="mini-spark" viewBox="0 0 ${w} ${h}">
        <path d="${area}" fill="${color}" fill-opacity="0.16" />
        <path d="${d}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    `;
  }

  function renderBotAvatarHtml(bot, isLive) {
    const src = getAvatarSrc(bot.id);
    const inner = src
      ? `<img class="avatar-img" src="${escHtml(src)}" alt="${escHtml(bot.name)}" loading="lazy" />`
      : `<div class="avatar-fallback" style="background:${fallbackGradient(bot.name)}">${escHtml(botInitials(bot.name))}</div>`;
    return `
      <div class="avatar-wrap">
        ${inner}
        ${isLive ? `<span class="avatar-status-dot is-live" title="${escHtml(t('liveNow'))}"></span>` : ''}
      </div>
    `;
  }

  function renderProjectGlyphHtml(proj, primaryAgent, isLive) {
    const svg =
      proj.kind === 'git'
        ? `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="3" x2="6" y2="15"></line><circle cx="18" cy="6" r="3"></circle><circle cx="6" cy="18" r="3"></circle><path d="M18 9a9 9 0 0 1-9 9"></path></svg>`
        : `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>`;
    return `
      <div class="avatar-wrap" style="width:30px;height:30px;">
        <div class="avatar-glyph" style="color:${agentColor(primaryAgent)}">${svg}</div>
        ${isLive ? `<span class="avatar-status-dot is-live"></span>` : ''}
      </div>
    `;
  }

  const DIST_COLORS = ['#38bdf8', '#a78bfa', '#fb923c', '#34d399', '#f472b6', '#64748b'];

  function fmtSharePct(pct) {
    if (!pct || pct <= 0) return '0%';
    if (pct < 0.1) return '<0.1%';
    return `${pct.toFixed(1)}%`;
  }

  function buildContentSegments(comp) {
    const total = Math.max(1, comp.totalAttributed || 0);
    return [
      { key: 'toolCalls', label: t('compToolCalls'), value: comp.toolCalls || 0, color: '#fb923c' },
      { key: 'reasoning', label: t('compReasoning'), value: comp.reasoning || 0, color: '#a78bfa' },
      { key: 'llmOutput', label: t('compLlmOutput'), value: comp.llmOutput || 0, color: '#38bdf8' },
      { key: 'userPrompt', label: t('compUserPrompt'), value: comp.userPrompt || 0, color: '#34d399' },
      { key: 'systemContext', label: t('compSystemContext'), value: comp.systemContext || 0, color: '#94a3b8' }
    ].map((s) => ({ ...s, pct: (s.value / total) * 100 }));
  }

  function renderComposition() {
    const section = $('compositionSection');
    const body = $('compositionBody');
    const meta = $('compositionMeta');
    const snap = state.snapshot;
    if (!section || !body || !snap) return;

    const totalTokens = (snap.focusSummary || snap.summary)?.totalTokens || 0;
    section.querySelector('.comp-title').textContent = state.focusDate ? `${t('compTitle')} · ${state.focusDate.slice(5)}` : t('compTitle');
    const bd = snap.breakdown;
    const billing = bd?.billing || {
      cacheRead: snap.summary?.cacheReadTokens || 0,
      freshInput: snap.summary?.freshInputTokens || 0,
      output: snap.summary?.outputTokens || 0,
      cacheWrite: snap.summary?.cacheWriteTokens || 0
    };
    const billingTotal = billing.cacheRead + billing.freshInput + billing.output + billing.cacheWrite;
    const comp = bd?.composition || null;
    const hasContent = Boolean(comp && comp.totalAttributed > 0);

    if (totalTokens <= 0 && billingTotal <= 0 && !hasContent) {
      section.classList.add('is-hidden');
      return;
    }

    section.classList.remove('is-hidden');
    const preview = hasContent ? buildContentSegments(comp) : [
      {label:t('subCacheRead'),value:billing.cacheRead,color:'#a78bfa'},
      {label:t('subFreshInput'),value:billing.freshInput,color:'#38bdf8'},
      {label:t('subOutput'),value:billing.output,color:'#34d399'},
      {label:t('subCacheWrite'),value:billing.cacheWrite,color:'#fb923c'}
    ].map(s => ({...s,pct:s.value * 100 / Math.max(1,billingTotal)}));
    const largest = preview.reduce((a,b) => a.value >= b.value ? a : b);
    $('compositionToggle').innerHTML = `<span class="composition-caption"><strong>${t('compTitle')}</strong>
      <span>${hasContent ? '≈ ' : ''}${largest.label} <b class="mono">${fmtSharePct(largest.pct)}</b></span>
      <svg width="13" height="13" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none"><path d="m6 9 6 6 6-6"/></svg></span>
      <span class="comp-bar">${preview.filter(x=>x.value).map(x => `<span class="comp-seg" style="width:${x.pct}%;background:${x.color}"></span>`).join('')}</span>`;
    let mode = state.compositionMode;
    if (mode === 'content' && !hasContent && billingTotal > 0 && !bd) {
      // Graceful fallback when viewing an older v1.4.x LAN peer without breakdown telemetry
      mode = 'billing';
    }
    syncCompModeButtons(mode);

    if (mode === 'content') {
      if (!hasContent) {
        if (meta) meta.textContent = t('compEstHint');
        body.innerHTML = `<div class="comp-empty">${escHtml(t('noData'))}</div>`;
        return;
      }
      const segs = buildContentSegments(comp);
      const barSegs = segs.filter((s) => s.value > 0);
      if (meta) {
        const callsPart = comp.toolCallCount > 0 ? `${t('compToolCallCount')(fmtInt(comp.toolCallCount))} · ` : '';
        meta.textContent = `${callsPart}${t('compEstHint')}`;
      }
      body.innerHTML = `
        <div class="comp-bar">
          ${barSegs
            .map(
              (s) =>
                `<div class="comp-seg" style="width:${s.pct.toFixed(2)}%;background:${s.color}" title="${escHtml(s.label)} · ${escHtml(fmtSharePct(s.pct))} (${escHtml(fmtInt(s.value))})"></div>`
            )
            .join('')}
        </div>
        <div class="comp-legend-grid">
          ${segs
            .map(
              (s) => `
            <div class="comp-item" title="${escHtml(s.label)}: ${escHtml(fmtInt(s.value))} tokens">
              <div class="comp-item-top">
                <span class="comp-dot" style="background:${s.color}"></span>
                <span class="comp-label">${escHtml(s.label)}</span>
              </div>
              <div class="comp-item-vals mono">
                <span class="comp-pct">${escHtml(fmtSharePct(s.pct))}</span>
                <span class="comp-tok">${escHtml(fmtTokens(s.value))}</span>
              </div>
            </div>`
            )
            .join('')}
        </div>
      `;
      return;
    }

    if (mode === 'billing') {
      const denom = Math.max(1, billingTotal);
      const segs = [
        { label: t('subCacheRead'), value: billing.cacheRead, color: '#a78bfa' },
        { label: t('subFreshInput'), value: billing.freshInput, color: '#38bdf8' },
        { label: t('subOutput'), value: billing.output, color: '#34d399' },
        { label: t('subCacheWrite'), value: billing.cacheWrite, color: '#fb923c' }
      ].map((s) => ({ ...s, pct: (s.value / denom) * 100 }));
      const barSegs = segs.filter((s) => s.value > 0);
      if (meta) meta.textContent = t('compBillingHint');
      body.innerHTML = `
        <div class="comp-bar">
          ${barSegs
            .map(
              (s) =>
                `<div class="comp-seg" style="width:${s.pct.toFixed(2)}%;background:${s.color}" title="${escHtml(s.label)} · ${escHtml(fmtSharePct(s.pct))} (${escHtml(fmtInt(s.value))})"></div>`
            )
            .join('')}
        </div>
        <div class="comp-legend-grid is-four">
          ${segs
            .map(
              (s) => `
            <div class="comp-item" title="${escHtml(s.label)}: ${escHtml(fmtInt(s.value))} tokens">
              <div class="comp-item-top">
                <span class="comp-dot" style="background:${s.color}"></span>
                <span class="comp-label">${escHtml(s.label)}</span>
              </div>
              <div class="comp-item-vals mono">
                <span class="comp-pct">${escHtml(fmtSharePct(s.pct))}</span>
                <span class="comp-tok">${escHtml(fmtTokens(s.value))}</span>
              </div>
            </div>`
            )
            .join('')}
        </div>
      `;
      return;
    }

    // Top Tools mode
    const tools = (bd?.topTools || []).filter((x) => x.tokens > 0 || x.calls > 0);
    if (!tools.length) {
      if (meta) meta.textContent = t('compEstHint');
      body.innerHTML = `<div class="comp-empty">${escHtml(t('compNoTools'))}</div>`;
      return;
    }

    const totalToolShare = comp && comp.totalAttributed > 0 ? ((comp.toolCalls / comp.totalAttributed) * 100).toFixed(1) : '0.0';
    if (meta) {
      meta.textContent = t('compToolsShare')(fmtInt(comp?.toolCallCount || 0), totalToolShare);
    }

    const maxToolTok = Math.max(1, ...tools.map((x) => x.tokens || 0));
    body.innerHTML = `
      <div class="comp-tools-grid">
        ${tools
          .slice(0, 8)
          .map((item) => {
            const barW = Math.max(4, Math.round(((item.tokens || 0) / maxToolTok) * 100));
            return `
              <div class="comp-tool-row" title="${escHtml(item.name)} · ${escHtml(fmtInt(item.calls))} · ${escHtml(fmtInt(item.tokens))} tokens">
                <div class="comp-tool-top">
                  <div class="comp-tool-ident">
                    <span class="comp-tool-name mono">${escHtml(item.name)}</span>
                    <span class="comp-tool-calls mono">${escHtml(t('compCalls')(fmtInt(item.calls)))}</span>
                  </div>
                  <div class="comp-tool-vals mono">
                    <span class="comp-tool-tok">${escHtml(fmtTokens(item.tokens))}</span>
                    <span class="comp-tool-pct">${escHtml(fmtSharePct(item.sharePercent))}</span>
                  </div>
                </div>
                <div class="comp-tool-track">
                  <div class="comp-tool-fill" style="width:${barW}%"></div>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderEntityCompositionHtml(comp) {
    if (!comp || !comp.totalAttributed || comp.totalAttributed <= 0) return '';
    const segs = buildContentSegments(comp).filter((s) => s.value > 0);
    if (!segs.length) return '';
    const callsLabel = comp.toolCallCount > 0 ? t('compToolCallCount')(fmtInt(comp.toolCallCount)) : t('compEstHint');
    return `
      <div class="detail-comp-strip">
        <div class="detail-comp-head">
          <span>${escHtml(t('detailCompLabel'))}</span>
          <span class="mono">${escHtml(callsLabel)}</span>
        </div>
        <div class="detail-comp-bar">
          ${segs
            .map(
              (s) =>
                `<div class="comp-seg" style="width:${s.pct.toFixed(2)}%;background:${s.color}" title="${escHtml(s.label)} · ${escHtml(fmtSharePct(s.pct))}"></div>`
            )
            .join('')}
        </div>
        <div class="detail-comp-legend">
          ${segs
            .map(
              (s) => `
            <span class="detail-comp-chip">
              <span class="comp-dot" style="background:${s.color}"></span>
              <span>${escHtml(s.label)}</span>
              <span class="mono" style="color:var(--text-1);font-weight:600;">${escHtml(fmtSharePct(s.pct))}</span>
            </span>`
            )
            .join('')}
        </div>
      </div>
    `;
  }

  function renderDistributionStrip(items) {
    const total = items.reduce((sum, x) => sum + (x.totalTokens || 0), 0);
    if (total <= 0 || items.length < 2) return '';
    const byTok = items.slice().sort((a, b) => (b.totalTokens || 0) - (a.totalTokens || 0));
    const top = byTok.slice(0, 5).filter((x) => (x.totalTokens || 0) > 0);
    const topSum = top.reduce((s, x) => s + (x.totalTokens || 0), 0);
    const rest = Math.max(0, total - topSum);

    const segs = top.map((x, idx) => ({
      name: x.name || x.model,
      pct: (x.totalTokens / total) * 100,
      color: DIST_COLORS[idx % (DIST_COLORS.length - 1)]
    }));
    if (rest > 0 && (rest / total) * 100 >= 0.5) {
      segs.push({ name: t('otherGroup'), pct: (rest / total) * 100, color: DIST_COLORS[5] });
    }

    return `
      <div class="dist-strip">
        <div class="dist-bar">
          ${segs.map((s) => `<div class="dist-seg" style="width:${s.pct.toFixed(2)}%;background:${s.color}" title="${escHtml(s.name)} · ${s.pct.toFixed(1)}%"></div>`).join('')}
        </div>
        <div class="dist-legend">
          ${segs
            .map(
              (s) => `
              <span class="dist-legend-item">
                <span class="dist-legend-dot" style="background:${s.color}"></span>
                <span class="dist-legend-name">${escHtml(s.name)}</span>
                <span class="dist-legend-pct mono">${s.pct >= 10 ? s.pct.toFixed(0) : s.pct.toFixed(1)}%</span>
              </span>`
            )
            .join('')}
        </div>
      </div>
    `;
  }

  function fmtCompactSpeed(tps) {
    const v = Number(tps) || 0;
    if (v >= 10000) return `${(v / 1000).toFixed(1)}k/s`;
    if (v >= 1000) return `${(v / 1000).toFixed(2)}k/s`;
    if (v >= 10) return `${Math.round(v)}/s`;
    if (v > 0) return `${v.toFixed(1)}/s`;
    return '—';
  }

  function liveRateLabel(item) {
    if (state.stale) return '—';
    if (item.liveSpeedTps > 0 || item.active) return fmtSpeed(item.liveSpeedTps || 0);
    return t('idle');
  }

  function rankingSpeed(item, live, sort, sparkline = false) {
    if (live && item.liveSpeedTps > 0) {
      const spark = sparkline && item.sparkline?.some(v => v > 0) ? buildMiniSparkSvg(item.sparkline, 'var(--success)') : '';
      return `<span class="speed-pill is-live mono">⚡ ${escHtml(fmtCompactSpeed(item.liveSpeedTps))}</span>${spark}`;
    }
    if (sort === 'speed') return `<span class="rank-speed-val mono">${escHtml(liveRateLabel(item))}</span>`;
    if (live) return `<span class="speed-pill is-live mono">LIVE</span>`;
    return `<span class="rank-speed-val mono" title="${escHtml(t('ttAvgSpeed'))}">${escHtml(fmtCompactSpeed(item.avgSpeedTps))}</span>`;
  }

  function compactValue(item, sort) {
    const tokens = fmtTokens(item.totalTokens);
    if (sort === 'tokens') return '';
    const val = sort === 'cost' ? fmtMoney(item.costUsd) :
      sort === 'recent' ? fmtRelative(item.lastActiveAt) : liveRateLabel(item);
    return `<div class="compact-value mono" data-sort="${sort}"><strong>${escHtml(val)}</strong><span>${tokens} Token</span></div>`;
  }

  // Pre-automation peers omit this field. Count only attributed runs and keep
  // the rest of a Bot's usage separate from manually launched automations.
  function automationRows(item) {
    return Array.isArray(item.automations) ? item.automations.filter(task =>
      task && typeof task.name === 'string' && Number.isFinite(task.totalTokens) && task.totalTokens >= 0
    ) : [];
  }

  function triggerLabel(trigger) {
    return t(trigger === 'scheduled' ? 'scheduledRun' : trigger === 'manual' ? 'manualRun' : 'otherRun');
  }

  function renderAutomationSummary(item) {
    const tasks = automationRows(item);
    if (!tasks.length) return '';
    const q = state.search.trim().toLowerCase();
    const matches = q ? tasks.filter(task => task.name.toLowerCase().includes(q)) : [];
    const scheduled = tasks.filter(task => task.trigger === 'scheduled');
    const shown = matches.length ? matches : scheduled.length ? scheduled : tasks;
    const label = shown.every(task => task.trigger === shown[0].trigger) ? triggerLabel(shown[0].trigger) : t('automations');
    const tokens = shown.reduce((sum, task) => sum + task.totalTokens, 0);
    const tooltip = tasks.map(task => `${task.name} · ${triggerLabel(task.trigger)} · ${fmtInt(task.totalTokens)} Token`).join('\n');
    return `<span class="automation-summary" title="${escHtml(tooltip)}">
      <span>${escHtml(label)}</span><strong class="mono">${escHtml(fmtTokens(tokens))} Token</strong>
      <bdi>· ${escHtml([...new Set(shown.map(task => task.name))].join(' · '))}</bdi>
    </span>`;
  }

  function renderAutomationBreakdown(item) {
    const tasks = automationRows(item);
    if (!tasks.length) return '';
    const idsByName = new Map();
    for (const task of tasks) {
      if (!idsByName.has(task.name)) idsByName.set(task.name, new Set());
      idsByName.get(task.name).add(task.id);
    }
    const taskLabel = task => idsByName.get(task.name).size > 1
      ? task.name + ' · ' + String(task.id).slice(-8) : task.name;
    const tokens = tasks.reduce((sum, task) => sum + task.totalTokens, 0);
    const other = item.totalTokens - tokens;
    const otherCost = Math.max(0, item.costUsd - tasks.reduce((sum, task) => sum + task.costUsd, 0));
    const metrics = (count, cost) => `<span class="automation-metrics mono">
      <strong class="automation-tokens">${escHtml(fmtInt(count))} Token</strong>
      <span>${escHtml(fmtMoney(cost))}</span>
    </span>`;
    return `<div class="automation-breakdown">
      <div class="automation-heading"><strong>${escHtml(t('automations'))}</strong>
        <span class="mono">${escHtml(fmtTokens(tokens))} Token · ${escHtml(fmtSharePct(tokens * 100 / Math.max(1, item.totalTokens)))}</span>
      </div>
      ${tasks.map(task => `<div class="automation-row" data-trigger="${escHtml(task.trigger)}">
        <span class="automation-task">
          <bdi class="automation-name" title="${escHtml(task.id || '')}">${escHtml(taskLabel(task))}</bdi>
          <span>${escHtml(triggerLabel(task.trigger))} · ${escHtml(t('automationRuns')(fmtInt(task.runs)))}</span>
        </span>
        ${metrics(task.totalTokens, task.costUsd)}
      </div>`).join('')}
      ${other > 0 ? `<div class="automation-remainder"><span>${escHtml(t('otherUsage'))}</span>${metrics(other, otherCost)}</div>` : ''}
    </div>`;
  }

  function renderSessions(list, body, total) {
    const rows = state.showAllRows || state.search ? list : list.slice(0, 8);
    const options = { hour:'2-digit', minute:'2-digit', hourCycle:'h23' };
    let times;
    try {
      times = new Intl.DateTimeFormat(getLang(), { ...options, timeZone:state.snapshot.sourceTimeZone || undefined });
    } catch {
      times = new Intl.DateTimeFormat(getLang(), options);
    }
    const formatTime = value => times.format(value);
    body.innerHTML = `<div class="rank-surface sessions">${rows.map(item => {
      const key = 'session:' + item.id;
      const expanded = state.expandedEntityKey === key;
      const id = item.sessionId;
      const local = state.source === 'local' && item.workspaceId;
      const tools = (item.tools || []).map(name => `<span class="wt-pill mono">${escHtml(name)}</span>`).join('');
      return `<div class="rank-item">
        <button type="button" class="session-row" data-expand-key="${escHtml(key)}" aria-expanded="${expanded}">
          <span class="rank-ident">
            ${item.entityKind === 'bot' ? renderBotAvatarHtml({id:item.entityId, name:item.entityName}, false) : renderProjectGlyphHtml({name:item.entityName},item.provider,false)}
            <span class="rank-text">
              <span class="rank-name">${escHtml(item.entityName)}</span>
              <span class="rank-sub mono">${renderProviderLogoHtml(item.provider)}${escHtml(item.model)}</span>
              ${renderAutomationSummary(item)}
            </span>
          </span>
          <span class="session-times mono">${formatTime(item.firstActiveAt)} – ${formatTime(item.lastActiveAt)}</span>
          <span class="session-tools">${escHtml(item.tools.slice(0, 2).join(' · '))}</span>
          <span class="rank-text mono"><strong>${fmtTokens(item.totalTokens)} · ${fmtMoney(item.costUsd)}</strong>
          <span class="rank-time-val">${formatTime(item.lastActiveAt)} · ${fmtSharePct(100 * item.totalTokens / total)}</span></span>
        </button>
        ${expanded ? `<div class="entity-detail">
          ${renderAutomationBreakdown(item)}
          <div class="session-details"><strong class="mono">${fmtInt(item.requests)} ${t('requests')}</strong> ${tools}</div>
          <div class="detail-footer"><span class="mono">${escHtml(id || '')}</span>
          ${id ? `<button type="button" class="pill-btn" data-copy-session="${escHtml(id)}">${t('copyId')}</button>` : ''}
          ${local ? `<button type="button" class="pill-btn" data-open-ws="${escHtml(item.workspaceId)}" data-session-id="${escHtml(id || '')}">${t('openInOrca')}</button>` : ''}</div>
          </div>` : ''}
      </div>`;
    }).join('')}
    ${!state.search && list.length > 8 ? `<button type="button" id="toggleShowAllBtn" class="rank-more-btn">${state.showAllRows ? t('showLess') : t('showMore')(list.length - 8,list.length)}</button>` : ''}</div>`;
    bindBreakdownEvents(body);
    body.querySelectorAll('[data-copy-session]').forEach(btn => btn.addEventListener('click', async () => {
      showToast(await copyToClipboard(btn.dataset.copySession) ? t('copied') : t('toastCopyFailed'));
    }));
  }

  function renderBreakdown() {
    const body = $('breakdownBody');
    if (!body || !state.snapshot) return;
    const key = body.contains(document.activeElement) ? document.activeElement.dataset.expandKey : null;
    renderRows();
    if (key) Array.from(body.querySelectorAll('[data-expand-key]')).find(b => b.dataset.expandKey === key)?.focus({preventScroll:true});
  }


  function renderRows() {
    const snap = state.snapshot;
    const body = $('breakdownBody');
    if (!snap || !body) return;

    $('tabBotsCount').textContent = String((snap.bots || []).length);
    $('tabProjectsCount').textContent = String((snap.projects || []).length);
    $('tabModelsCount').textContent = String((snap.models || []).length);

    const q = state.search.trim().toLowerCase();
    const sortBy = effectiveSort();
    $('tabSessionsCount').textContent = String((snap.sessions || []).length);

    const sorter = (a, b) => {
      if (sortBy === 'speed') {
        return (b.liveSpeedTps || 0) - (a.liveSpeedTps || 0) || Number(!!b.active) - Number(!!a.active)
          || (b.totalTokens || 0) - (a.totalTokens || 0);
      }
      if (sortBy === 'cost') return (b.costUsd || 0) - (a.costUsd || 0);
      if (sortBy === 'recent') return (b.lastActiveAt || 0) - (a.lastActiveAt || 0);
      return (b.totalTokens || 0) - (a.totalTokens || 0);
    };

    const isBots = state.tab === 'bots';
    const isModels = state.tab === 'models';
    const rawList = snap[state.tab] || [];
    const dayList = isPage ? monitor.filterSessions(rawList) : rawList;
    const items = dayList
      .filter((x) => {
        if (!q) return true;
        if ((isBots || state.tab === 'sessions') && automationRows(x).some(task => task.name.toLowerCase().includes(q))) return true;
        if (state.tab === 'sessions') {
          return [x.entityName,x.provider,x.model,x.sessionId,...x.tools].join(' ').toLowerCase().includes(q);
        }
        const hay = `${x.name || ''} ${x.model || ''} ${x.provider || ''} ${x.agent || ''} ${(x.agents || []).join(' ')} ${x.path || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice()
      .sort(sorter);

    $('searchStats').classList.toggle('is-hidden', !q);
    $('searchStats').textContent = q ? `${t('matched')} ${items.length} / ${rawList.length} · ${t('shareBase')} · ${t('titleExportCsv')} (${items.length})` : '';
    if (state.tab === 'sessions' && isPage) {
      if (items.length !== rawList.length) $('tabSessionsCount').textContent = `${items.length}/${rawList.length}`;
      return monitor.sessions(items);
    }
    if (!items.length) {
      body.innerHTML = `<div class="empty-state">${escHtml(t('noData'))}</div>`;
      return;
    }

    const totalSum = Math.max(1, rawList.reduce((acc, x) => acc + (x.totalTokens || 0), 0));
    if (state.tab === 'sessions') return renderSessions(items, body, totalSum);
    const maxTok = rawList.reduce((max,x) => Math.max(max, x.totalTokens || 0), 1);
    const PAGE_LIMIT = state.layout === 'grid' ? 9 : 8;
    const showAll = state.showAllRows || Boolean(q) || items.length <= PAGE_LIMIT;
    const visible = showAll ? items : items.slice(0, PAGE_LIMIT);
    const hiddenCount = items.length - visible.length;

    // ---- BENTO GRID LAYOUT ----
    if (state.layout === 'grid') {
      const cardsHtml = visible
        .map((item) => {
          const itemId = isModels ? `${item.provider}:${item.model}` : item.id;
          const key = `${state.tab}:${itemId}`;
          const expanded = state.expandedEntityKey === key;
          const sharePct = (item.totalTokens / totalSum) * 100;
          const relPct = item.totalTokens > 0 ? Math.max(3, Math.round((item.totalTokens / maxTok) * 100)) : 0;
          const primaryAgent = isBots ? item.agent : isModels ? item.provider : (item.agents && item.agents[0]) || 'antigravity';
          const isLive = !state.stale && !state.focusDate && Boolean(item.active || item.liveSpeedTps > 0);
          const name = isModels ? item.model : item.name;
          const subtitleHtml = renderEntitySubtitleHtml(item, isBots, isModels);
          const leftVisual = isBots
            ? renderBotAvatarHtml(item, isLive)
            : isModels
              ? `<div class="avatar-glyph">${renderProviderLogoHtml(primaryAgent, true)}</div>`
              : renderProjectGlyphHtml(item, primaryAgent, isLive);
          const speedNode = rankingSpeed(item, isLive, sortBy);

          return `
            <div class="bento-card ${isLive ? 'is-live' : ''} ${expanded ? 'is-expanded' : ''}">
              <button type="button" class="bento-btn" data-expand-key="${escHtml(key)}" aria-expanded="${expanded}">
                <div class="bento-top">
                  ${leftVisual}
                  <div class="bento-ident">
                    <span class="rank-name">${escHtml(name)}</span>
                    <span class="rank-sub mono">${subtitleHtml}</span>
                    ${isBots ? renderAutomationSummary(item) : ''}
                  </div>
                </div>
                <div class="bento-metrics mono">
                  <span class="bento-tok" title="${escHtml(fmtInt(item.totalTokens))}">${escHtml(fmtTokens(item.totalTokens))}</span>
                  <span class="bento-cost">${escHtml(fmtMoney(item.costUsd))}</span>
                </div>
                <div class="rank-mini-bar"><div class="rank-mini-fill" style="width:${relPct}%;background:${agentColor(primaryAgent)}"></div></div>
                <div class="bento-foot mono">
                  ${speedNode}
                  <span>${sharePct >= 1 ? `${sharePct.toFixed(0)}%` : '<1%'} · ${escHtml(item.lastActiveAt ? fmtRelative(item.lastActiveAt) : `${fmtInt(item.requests)} req`)}</span>
                </div>
              </button>
              ${expanded ? renderDetailDrawer(item, state.source === 'local' ? item.workspaceId || null : null) : ''}
            </div>
          `;
        })
        .join('');

      const toggleBtn =
        !q && items.length > PAGE_LIMIT
          ? `<button type="button" id="toggleShowAllBtn" class="rank-more-btn" style="margin-top:8px;border:1px solid var(--border);border-radius:9px;">${escHtml(
              hiddenCount > 0 ? t('showMore')(hiddenCount, items.length) : t('showLess')
            )}</button>`
          : '';

      body.innerHTML = `<div class="bento-grid">${cardsHtml}</div>${toggleBtn}`;
      bindBreakdownEvents(body);
      return;
    }

    // ---- UNIFIED SERENE HAIRLINE TABLE (DEFAULT) ----
    const firstColLabel = isBots ? t('colBot') : isModels ? t('colModel') : t('colProject');
    const rowsHtml = visible
      .map((item) => {
        const itemId = isModels ? `${item.provider}:${item.model}` : item.id;
        const key = `${state.tab}:${itemId}`;
        const expanded = state.expandedEntityKey === key;
        const sharePct = (item.totalTokens / totalSum) * 100;
        const relPct = item.totalTokens > 0 ? Math.max(3, Math.round((item.totalTokens / maxTok) * 100)) : 0;
        const primaryAgent = isBots ? item.agent : isModels ? item.provider : (item.agents && item.agents[0]) || 'antigravity';
        const isLive = !state.stale && !state.focusDate && Boolean(item.active || item.liveSpeedTps > 0);
        const name = isModels ? item.model : item.name;
        const subtitleHtml = renderEntitySubtitleHtml(item, isBots, isModels);

        const leftVisual = isBots
          ? renderBotAvatarHtml(item, isLive)
          : isModels
            ? `<div class="avatar-glyph">${renderProviderLogoHtml(primaryAgent, true)}</div>`
            : renderProjectGlyphHtml(item, primaryAgent, isLive);

        const speedCell = rankingSpeed(item, isLive, sortBy, true);

        const hitCell =
          item.cacheReadTokens > 0
            ? `${escHtml(fmtPct(item.cacheHitRate))}`
            : `${escHtml(fmtInt(item.requests))} req`;

        return `
          <div class="rank-item ${isLive ? 'is-live' : ''}">
            <button type="button" class="rank-row" data-expand-key="${escHtml(key)}" aria-expanded="${expanded}">
              <div class="rank-ident">
                ${leftVisual}
                <div class="rank-text">
                  <div class="rank-name-line">
                    <span class="rank-name ${isModels ? 'mono' : ''}">${escHtml(name)}</span>
                    ${isLive && sortBy !== 'speed' ? `<span class="inline-rate mono">${item.liveSpeedTps > 0 ? fmtSpeed(item.liveSpeedTps) : t('active')}</span>` : ''}
                  </div>
                  <span class="rank-sub mono">${subtitleHtml}</span>
                  ${isBots ? renderAutomationSummary(item) : ''}
                </div>
              </div>

              ${compactValue(item, sortBy)}
              <div class="rank-tok-col mono">
                <div class="rank-tok-line">
                  <span class="rank-tok-val" title="${escHtml(fmtInt(item.totalTokens))}">${escHtml(fmtTokens(item.totalTokens))}</span>
                  <span class="rank-tok-pct">${sharePct >= 1 ? `${sharePct.toFixed(0)}%` : sharePct > 0 ? '<1%' : '0%'}</span>
                </div>
                <div class="rank-mini-bar"><div class="rank-mini-fill" style="width:${relPct}%;background:${agentColor(primaryAgent)}"></div></div>
              </div>

              <div class="rank-speed-col col-speed">
                ${speedCell}
              </div>

              <div class="rank-hit-col col-hit mono">
                ${hitCell}
              </div>

              <div class="rank-cost-col col-cost mono">
                <span class="rank-cost-val">${escHtml(fmtMoney(item.costUsd))}</span>
                <span class="rank-time-val">${escHtml(item.lastActiveAt ? fmtRelative(item.lastActiveAt) : `${fmtInt(item.requests)} req`)}</span>
              </div>
            </button>
            ${expanded ? renderDetailDrawer(item, state.source === 'local' ? item.workspaceId || null : null) : ''}
          </div>
        `;
      })
      .join('');

    const moreBtn =
      !q && items.length > PAGE_LIMIT
        ? `<button type="button" id="toggleShowAllBtn" class="rank-more-btn">${escHtml(
            hiddenCount > 0 ? t('showMore')(hiddenCount, items.length) : t('showLess')
          )}</button>`
        : '';

    body.innerHTML = `
      <div class="rank-surface" data-sort="${sortBy}">
        ${!q && sortBy === 'tokens' ? renderDistributionStrip(rawList) : ''}
        <div class="rank-head">
          <span>${escHtml(firstColLabel)}</span>
          <span class="col-right col-tokens">${escHtml(t('colTokens'))}</span>
          <span class="col-right col-speed">${escHtml(t('colSpeed'))}</span>
          <span class="col-right col-hit">${escHtml(t('colCache'))}</span>
          <span class="col-right col-cost">${escHtml(t('colCost'))}</span>
        </div>
        ${rowsHtml}
        ${moreBtn}
      </div>
    `;

    bindBreakdownEvents(body);
  }

  function renderDetailDrawer(item, workspaceId) {
    return `
      <div class="entity-detail">
        ${state.tab === 'bots' ? renderAutomationBreakdown(item) : ''}
        <div class="detail-grid mono">
          <div class="detail-kv"><span class="detail-k">${escHtml(t('subFreshInput'))}</span><span class="detail-v">${escHtml(fmtInt(item.freshInputTokens))}</span></div>
          <div class="detail-kv"><span class="detail-k">${escHtml(t('subOutput'))}${item.outputEstimated ? ' *' : ''}</span><span class="detail-v">${escHtml(fmtInt(item.outputTokens))}</span></div>
          <div class="detail-kv"><span class="detail-k">${escHtml(t('subCacheRead'))}</span><span class="detail-v">${escHtml(fmtInt(item.cacheReadTokens))}</span></div>
          <div class="detail-kv"><span class="detail-k">${escHtml(t('subCacheWrite'))}</span><span class="detail-v">${escHtml(fmtInt(item.cacheWriteTokens))}</span></div>
          <div class="detail-kv"><span class="detail-k">${escHtml(t('metricCacheHit'))}</span><span class="detail-v">${escHtml(fmtPct(item.cacheHitRate))}</span></div>
          <div class="detail-kv"><span class="detail-k">${escHtml(t('avg'))} / ${escHtml(t('peak'))}</span><span class="detail-v">${escHtml(fmtSpeed(item.avgSpeedTps))} / ${escHtml(fmtSpeed(item.peakSpeedTps || item.avgSpeedTps))}</span></div>
          <div class="detail-kv"><span class="detail-k">${escHtml(t('requestsLabel'))}</span><span class="detail-v">${escHtml(fmtInt(item.requests))}</span></div>
          <div class="detail-kv"><span class="detail-k">${escHtml(t('metricEstCost'))}</span><span class="detail-v">${escHtml(fmtMoney(item.costUsd, 4))}</span></div>
        </div>
        ${renderEntityCompositionHtml(item.composition)}
        <div class="detail-footer">
          <span class="mono">${escHtml(item.path || (item.hostId ? `host: ${item.hostId}` : ''))}</span>
          ${workspaceId ? `<button type="button" class="pill-btn" data-open-ws="${escHtml(workspaceId)}">${escHtml(t('openInOrca'))}</button>` : ''}
        </div>
      </div>
    `;
  }

  function bindBreakdownEvents(container) {
    container.querySelectorAll('[data-expand-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.getAttribute('data-expand-key');
        state.expandedEntityKey = state.expandedEntityKey === k ? null : k;
        renderBreakdown();
      });
    });
    container.querySelectorAll('[data-open-ws]').forEach((btn) => {
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const wsId = btn.getAttribute('data-open-ws');
        try {
          if (isPage) await monitor.persist();
          const res = await bridge.request('monitor.openWorkspace', { workspaceId: wsId, sessionId: btn.dataset.sessionId || undefined });
          if (!res.ok) showToast(res.message || t('toastOpenWorkspaceFailed'));
        } catch (err) {
          showToast(String(err));
        }
      });
    });
    const moreBtn = container.querySelector('#toggleShowAllBtn');
    if (moreBtn) {
      moreBtn.addEventListener('click', () => {
        state.showAllRows = !state.showAllRows;
        renderBreakdown();
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 7. Rendering — Multi-Machine CPU / Memory / Network / Disk Monitor
  // ---------------------------------------------------------------------------
  function buildRingGaugeSvg(pct, color) {
    const r = 18.5;
    const c = 2 * Math.PI * r;
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    const offset = c * (1 - clamped / 100);
    return `
      <svg class="ring-gauge" viewBox="0 0 48 48">
        <circle class="ring-bg" cx="24" cy="24" r="${r}" />
        <circle class="ring-fg" cx="24" cy="24" r="${r}" stroke="${color}"
          stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
          transform="rotate(-90 24 24)" />
        <text class="ring-text" x="24" y="27.5" text-anchor="middle">${Math.round(clamped)}%</text>
      </svg>
    `;
  }

  function buildTileSparkSvg(values, color, maxOverride, secondValues, secondColor) {
    const split = machineLayout === 'split';
    if (split && !(values?.length >= 2)) return '';
    const arr = values && values.length >= 2 ? values : [0, 0];
    const arr2 = secondValues && secondValues.length >= 2 ? secondValues : null;
    const maxV = Math.max(maxOverride || 1, ...arr, ...(arr2 || [0])) * 1.05;
    const w = split ? 380 : 180;
    const h = split ? 65 : 28;
    const toPts = (a) =>
      a.map((v, i) => ({
        x: (i / (a.length - 1)) * w,
        y: h - 2 - (Math.min(v, maxV) / maxV) * (h - 5)
      }));
    const pts1 = toPts(arr);
    const d1 = monotoneSplinePath(pts1);
    const area1 = monotoneAreaPath(pts1, h);
    const d2 = arr2 ? monotoneSplinePath(toPts(arr2)) : '';

    const graph = `
      <svg class="tile-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
        <path d="${area1}" fill="${color}" fill-opacity="0.16" />
        <path d="${d1}" fill="none" stroke="${color}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" />
        ${d2 ? `<path d="${d2}" fill="none" stroke="${secondColor}" stroke-width="1.4" stroke-dasharray="3 2.5" stroke-linecap="round" />` : ''}
      </svg>
    `;
    return split ? `<div class="pm-trace">${graph}<span class="mono"></span></div>` : graph;
  }

  // Machine controls are shared by both dashboard surfaces.
  const MACHINE_LABELS = {
    en: {
      cards: 'Cards', list: 'Compact list', issues: 'Issues first', details: 'Details', coverage: 'Full metrics',
      last: 'Last success', stale: 'Stale data', never: 'No samples', test: 'Test connection', testing: 'Testing…',
      ok: 'Connected', invalid_target: 'Check the address.', unauthorized: 'Check credentials or the peer token.',
      timeout: 'Timed out. Check the address and network.', unreachable: 'Unreachable. Check the host and probe settings.',
      disabled: 'Enable remote probes in settings.', invalid_response: 'Unexpected response. Check the telemetry endpoint.',
      degraded: 'Bind SSH or LAN telemetry for host metrics.',
      noLanAddress: 'No LAN address found. Connect to a local network.',
      bindError: 'LAN telemetry could not start', confirm: 'Remove this monitor?', savedOffline: 'Saved, but the probe failed.'
    },
    'zh-CN': {
      cards: '卡片', list: '紧凑列表', issues: '异常优先', details: '详情', coverage: '完整采集',
      last: '上次成功', stale: '数据已过期', never: '暂无采样', test: '测试连接', testing: '测试中…',
      ok: '连接成功', invalid_target: '请检查目标地址。', unauthorized: '请检查登录凭据或对端 Token。',
      timeout: '连接超时，请检查地址与网络。', unreachable: '无法连接，请检查主机与采集设置。',
      disabled: '请在设置中启用远程采集。', invalid_response: '响应异常，请检查采集地址。',
      degraded: '绑定 SSH 或局域网探针后，可查看主机的完整指标。',
      noLanAddress: '未找到局域网地址，请连接本地网络。',
      bindError: '局域网采集服务启动失败', confirm: '移除此机器的监控配置？', savedOffline: '配置已保存，采集失败。'
    },
    'zh-TW': {
      cards: '卡片', list: '精簡清單', issues: '異常優先', details: '詳細資料', coverage: '完整採集',
      last: '上次成功', stale: '資料已過期', never: '尚無樣本', test: '測試連線', testing: '測試中…',
      ok: '連線成功', invalid_target: '請檢查目標位址。', unauthorized: '請檢查登入憑證或對端 Token。',
      timeout: '連線逾時，請檢查位址與網路。', unreachable: '無法連線，請檢查主機與採集設定。',
      disabled: '請在設定中啟用遠端採集。', invalid_response: '回應異常，請檢查採集位址。',
      degraded: '綁定 SSH 或區域網路探針後，即可查看主機的完整指標。',
      noLanAddress: '找不到區域網路位址，請連線到本機網路。',
      bindError: '區域網路採集服務啟動失敗', confirm: '移除此機器的監控設定？', savedOffline: '設定已儲存，採集失敗。'
    },
    ja: {
      cards: 'カード', list: 'コンパクト', issues: '問題を優先', details: '詳細', coverage: '全指標',
      last: '前回の成功', stale: '古いデータ', never: '未取得', test: '接続テスト', testing: 'テスト中…',
      ok: '接続成功', invalid_target: 'アドレスを確認してください。', unauthorized: '認証情報またはトークンを確認してください。',
      timeout: 'タイムアウト。アドレスとネットワークを確認してください。', unreachable: '接続できません。ホストと収集設定を確認してください。',
      disabled: '設定でリモート収集を有効にしてください。', invalid_response: '応答が無効です。収集先を確認してください。',
      degraded: 'ホストの全指標を表示するには SSH または LAN を設定してください。',
      noLanAddress: 'LAN アドレスが見つかりません。ローカルネットワークに接続してください。',
      bindError: 'LAN 収集サービスを開始できません', confirm: 'このマシンの監視設定を削除しますか？', savedOffline: '保存しましたが、収集に失敗しました。'
    },
    ko: {
      cards: '카드', list: '간략 목록', issues: '문제 우선', details: '상세', coverage: '전체 지표',
      last: '최근 성공', stale: '오래된 데이터', never: '수집 내역 없음', test: '연결 테스트', testing: '테스트 중…',
      ok: '연결 성공', invalid_target: '주소를 확인하세요.', unauthorized: '인증 정보 또는 토큰을 확인하세요.',
      timeout: '시간 초과. 주소와 네트워크를 확인하세요.', unreachable: '연결할 수 없습니다. 호스트와 수집 설정을 확인하세요.',
      disabled: '설정에서 원격 수집을 켜세요.', invalid_response: '잘못된 응답입니다. 수집 주소를 확인하세요.',
      degraded: '전체 호스트 지표를 보려면 SSH 또는 LAN 수집을 설정하세요.',
      noLanAddress: 'LAN 주소를 찾을 수 없습니다. 로컬 네트워크에 연결하세요.',
      bindError: 'LAN 수집 서비스를 시작할 수 없습니다', confirm: '이 기기의 모니터링 설정을 삭제할까요?', savedOffline: '저장했지만 수집에 실패했습니다.'
    },
    de: {
      cards: 'Karten', list: 'Kompaktliste', issues: 'Probleme zuerst', details: 'Details', coverage: 'Vollständige Daten',
      last: 'Letzter Erfolg', stale: 'Daten veraltet', never: 'Keine Messung', test: 'Verbindung testen', testing: 'Prüfung läuft…',
      ok: 'Verbunden', invalid_target: 'Adresse prüfen.', unauthorized: 'Zugangsdaten oder Token prüfen.',
      timeout: 'Zeitüberschreitung. Adresse und Netzwerk prüfen.', unreachable: 'Nicht erreichbar. Host und Einstellungen prüfen.',
      disabled: 'Remote-Abfragen in den Einstellungen aktivieren.', invalid_response: 'Ungültige Antwort. Telemetrieadresse prüfen.',
      degraded: 'Für alle Hostdaten SSH oder LAN-Telemetrie einrichten.',
      noLanAddress: 'Keine LAN-Adresse gefunden. Mit einem lokalen Netzwerk verbinden.',
      bindError: 'LAN-Telemetrie konnte nicht starten', confirm: 'Überwachung dieses Geräts entfernen?', savedOffline: 'Gespeichert, aber die Abfrage ist fehlgeschlagen.'
    },
    fr: {
      cards: 'Cartes', list: 'Liste compacte', issues: 'Alertes en tête', details: 'Détails', coverage: 'Données complètes',
      last: 'Dernier succès', stale: 'Données périmées', never: 'Aucun relevé', test: 'Tester la connexion', testing: 'Test en cours…',
      ok: 'Connexion réussie', invalid_target: 'Vérifiez l’adresse.', unauthorized: 'Vérifiez vos identifiants ou le jeton.',
      timeout: 'Délai dépassé. Vérifiez l’adresse et le réseau.', unreachable: 'Hôte inaccessible. Vérifiez la configuration de la sonde.',
      disabled: 'Activez les sondes distantes dans les réglages.', invalid_response: 'Réponse incorrecte. Vérifiez l’adresse de télémétrie.',
      degraded: 'Configurez SSH ou la télémétrie LAN pour afficher toutes les mesures.',
      noLanAddress: 'Adresse LAN introuvable. Connectez-vous au réseau local.',
      bindError: 'Échec du démarrage de la télémétrie LAN', confirm: 'Supprimer la supervision de cette machine ?', savedOffline: 'Enregistré, mais la collecte a échoué.'
    },
    es: {
      cards: 'Tarjetas', list: 'Lista compacta', issues: 'Alertas primero', details: 'Detalles', coverage: 'Datos completos',
      last: 'Último éxito', stale: 'Datos obsoletos', never: 'Sin muestras', test: 'Probar conexión', testing: 'Probando…',
      ok: 'Conexión correcta', invalid_target: 'Comprueba la dirección.', unauthorized: 'Comprueba las credenciales o el token.',
      timeout: 'Tiempo agotado. Comprueba la dirección y la red.', unreachable: 'No se pudo conectar. Comprueba el equipo y la configuración.',
      disabled: 'Activa las sondas remotas en los ajustes.', invalid_response: 'Respuesta no válida. Comprueba la dirección de telemetría.',
      degraded: 'Configura SSH o la telemetría LAN para ver todas las métricas del equipo.',
      noLanAddress: 'No se encontró una dirección LAN. Conéctate a la red local.',
      bindError: 'No se pudo iniciar la telemetría LAN', confirm: '¿Eliminar la supervisión de este equipo?', savedOffline: 'Guardado, pero falló la recopilación.'
    }
  };

  function machineText(key) {
    return MACHINE_LABELS[getLang()]?.[key] ?? MACHINE_LABELS.en[key];
  }

  let machineLayout;
  let issuesFirst;
  let pendingRemoval = null;
  let deletingMachine = false;
  let freshnessTimer;
  const expandedMachines = new Set();
  const machineTests = new Map();

  function syncMachineControls() {
    const preferred = readPref('machineLayout', isPage ? 'split' : 'cards');
    machineLayout = isPage && preferred === 'split' ? 'split' : preferred === 'list' ? 'list' : 'cards';
    issuesFirst = readPref('machineIssuesFirst', true);
    document.querySelectorAll('[data-machine-label]').forEach((el) => {
      el.textContent = machineText(el.dataset.machineLabel);
    });
    document.querySelectorAll('[data-machine-layout]').forEach((btn) => {
      const active = btn.dataset.machineLayout === machineLayout;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    $('machineIssuesFirst').checked = issuesFirst;
    $('closeMachineFormBtn').setAttribute('aria-label', t('cancel'));
  }

  function machineHealth(m, now, staleAfter) {
    // A paired device's presence timestamp is not a telemetry sample.
    const last = m.probeMode === 'none' ? 0 : m.lastSeenAt;
    const stale = Boolean(last && now - last > staleAfter);
    const hot = m.status === 'online' && Math.max(m.cpu.usagePercent, m.memory.usagePercent, m.disk.usagePercent) >= 90;
    const priority = m.status === 'offline' ? 0 : stale ? 1 : hot ? 2 : m.status === 'degraded' ? 3 : m.status === 'paired-only' ? 4 : 5;
    return { m, priority, last, stale, hot };
  }

  function renderPeerBanner(settings, local) {
    const banner = $('peerEndpointBanner');
    const enabled = settings?.enablePeerTelemetryServer;
    banner.classList.toggle('is-hidden', !enabled);
    if (!enabled) {
      banner.replaceChildren();
      return;
    }
    const failed = settings.peerTelemetryReady === false || settings.peerTelemetryError || !settings.peerTelemetryToken;
    banner.classList.toggle('has-error', Boolean(failed));
    if (failed) {
      banner.textContent = [machineText('bindError'), settings.peerTelemetryError].filter(Boolean).join(' · ');
      return;
    }
    const ip = settings.peerTelemetryLoopbackOnly ? '127.0.0.1' : local?.ipAddress;
    if (!settings.peerTelemetryLoopbackOnly && (!ip || ip.startsWith('127.') || ip === '0.0.0.0' || ip === '::1')) {
      banner.classList.add('has-error');
      banner.textContent = machineText('noLanAddress');
      return;
    }
    const url = `http://${ip}:${settings.peerTelemetryPort}/telemetry`;
    if (!$('copyPeerUrlBtn')) {
      banner.innerHTML = `
        <div class="peer-banner-info">
          <div class="peer-banner-line"><span></span><strong class="mono"></strong></div>
          <div class="peer-banner-hint"></div>
        </div>
        <div class="peer-banner-actions">
          <button type="button" class="pill-btn is-compact" id="copyPeerUrlBtn"></button>
          <button type="button" class="pill-btn is-compact" id="copyPeerTokenBtn"></button>
        </div>`;
      $('copyPeerUrlBtn').onclick = async () => {
        const ok = await copyToClipboard(banner.querySelector('strong').textContent);
        showToast(ok ? t('toastCopiedUrl') : t('toastCopyFailed'));
      };
      $('copyPeerTokenBtn').onclick = async () => {
        const ok = await copyToClipboard(state.snapshot.settings.peerTelemetryToken);
        showToast(ok ? t('toastCopiedToken') : t('toastCopyFailed'));
      };
    }
    banner.querySelector('span').textContent = t(settings.peerTelemetryLoopbackOnly ? 'modeTunnel' : 'peerBannerPrefix');
    banner.querySelector('strong').textContent = url;
    banner.querySelector('.peer-banner-hint').textContent = settings.peerTelemetryLoopbackOnly
      ? `-L 127.0.0.1:29680:127.0.0.1:${settings.peerTelemetryPort}` : t('peerBannerHint');
    $('copyPeerUrlBtn').textContent = t('copyUrlBtn');
    $('copyPeerTokenBtn').textContent = t('copyTokenBtn');
  }

  // Only the worker holds the signing key. Both panels receive display codes and
  // opaque request IDs, and neither screen needs the other machine's bearer token.
  const lan = {
    openUntil: 0, pending: [], approved: [], candidates: null, linkedDeviceId: null,
    code: '', name: '', error: '', busy: '', active: '', request: 0, timer: null
  };
  const lanMarkup = new WeakMap();

  function syncLanPairing() {
    const settings = state.snapshot?.settings;
    const viewer = settings?.remoteProbeEnabled === true;
    const host = settings?.peerTelemetryReady === true;
    const active = state.view === 'machines' && !document.hidden && (viewer || host)
      ? JSON.stringify([viewer, host]) : '';
    if (!viewer) {
      lan.code = '';
      lan.candidates = null;
    }
    if (!host) {
      lan.openUntil = 0;
      lan.pending = lan.approved = [];
    }
    if (active !== lan.active) {
      lan.active = active;
      clearTimeout(lan.timer);
      if (active && !lan.busy) void requestLan({ action: lan.code ? 'poll' : 'state' });
    }
    renderLanPairing();
  }

  function renderLanPairing() {
    const el = $('lanPairing');
    el.classList.toggle('is-hidden', !lan.active);
    if (!lan.active) return;
    // A discovery list may still be open when either dashboard hides a machine.
    if (lan.candidates && state.snapshot.hiddenMachines?.length) {
      const hidden = new Set(state.snapshot.hiddenMachines.map(m => m.id));
      lan.candidates = hidden.has(lan.linkedDeviceId) ? null
        : lan.candidates.filter(peer => !hidden.has(peer.linkedDeviceId));
    }
    const settings = state.snapshot.settings;
    const host = settings.peerTelemetryReady;
    const open = host && lan.openUntil > Date.now();
    const button = (action, label, attrs = '', accent = false) =>
      `<button type="button" class="pill-btn is-compact${accent ? ' is-accent' : ''}" data-lan="${action}" ${attrs}>${escHtml(label)}</button>`;
    const identity = (name, code) => `<div class="lan-label"><strong><bdi>${escHtml(name)}</bdi></strong><span class="lan-code">${escHtml(code)}</span></div>`;
    const controls = [];
    const rows = [];
    if (settings.remoteProbeEnabled && !lan.code) {
      controls.push(button('find', t(lan.busy === 'find' ? 'lanFinding' : 'lanFind')));
    }
    if (host) {
      controls.push(open ? button('close', t('lanClose')) : button('open', t('lanOpen')));
    }
    if (open) {
      const hint = settings.peerTelemetryLoopbackOnly ? 'tunnelHostHint' : 'lanHostHint';
      rows.push(`<div>${escHtml(t(lan.pending.length ? 'lanConsent' : hint))}</div>`);
      for (const peer of lan.pending) {
        const id = `data-id="${escHtml(peer.id)}"`;
        rows.push(`<div class="lan-row">${identity(peer.name, peer.code)}${button('deny', t('lanDeny'), id)}${button('approve', t('lanAllow'), id, true)}</div>`);
      }
    }
    if (lan.code) {
      rows.push(`<div>${escHtml(t('lanCompare'))}</div>
        <div class="lan-row">${identity(lan.name, lan.code)}${button('cancel', t('cancel'))}</div>`);
    } else if (lan.candidates) {
      const binding = state.snapshot.machines?.find((m) => m.id === lan.linkedDeviceId);
      rows.push(`<div class="lan-row"><div class="lan-label">${escHtml(lan.candidates.length ? binding?.name || t('lanConnect') : t('lanNoPeers'))}</div>${button('dismiss', t('cancel'))}</div>`);
      lan.candidates.forEach((peer, index) => {
        rows.push(`<div class="lan-row">
          <div class="lan-label"><strong><bdi>${escHtml(peer.name)}</bdi></strong><small class="mono">${escHtml(peer.target)}</small></div>
          ${button('connect', t('lanPair'), `data-index="${index}"`, true)}</div>`);
      });
    }
    if (lan.error) {
      const keys = { expired:'lanExpired', denied:'lanDenied', keychain:'lanKeychain', conflict:'lanConflict', discovery:'lanDiscoveryError' };
      const message = machineText(lan.error) || t(keys[lan.error] || 'lanUnavailable');
      rows.push(`<div class="lan-error">${escHtml(message)}</div>`);
    }
    if (host && lan.approved.length) {
      rows.push(`<div>${escHtml(t('lanViewers'))}</div>`);
      for (const peer of lan.approved) {
        rows.push(`<div class="lan-row">${identity(peer.name, peer.code)}${button('revoke', t('lanRevoke'), `data-id="${escHtml(peer.id)}"`)}</div>`);
      }
    }
    // Avoid replacing an approval button under the pointer during live ticks.
    for (const [selector, parts] of [['.lan-actions', controls], ['.lan-results', rows]]) {
      const section = el.querySelector(selector);
      const html = parts.join('');
      if (lanMarkup.get(section) !== html) {
        section.innerHTML = html;
        lanMarkup.set(section, html);
      }
    }
    el.querySelectorAll('button').forEach((btn) => { btn.disabled = Boolean(lan.busy); });
    $('pairMachineBtn').disabled = Boolean(lan.busy || lan.code || machineFormSaving);
  }

  async function requestLan(input, name = '') {
    if (lan.busy) return;
    clearTimeout(lan.timer);
    const seq = ++lan.request;
    const action = input.action;
    const passive = action === 'state' || action === 'poll';
    if (!passive) {
      lan.busy = action;
      lan.error = '';
      if (action === 'find') {
        lan.candidates = null;
        lan.linkedDeviceId = input.linkedDeviceId;
      }
      renderLanPairing();
    }
    let reply;
    try {
      reply = await bridge.request('monitor.lanPairing', input);
    } catch {
      reply = { error: 'unavailable' };
    }
    // A user action can supersede a background status read.
    if (seq !== lan.request) return;
    lan.busy = '';
    if (state.snapshot?.settings?.peerTelemetryReady && Number.isFinite(reply.openUntil)) {
      lan.openUntil = reply.openUntil;
      lan.pending = reply.pending || [];
      lan.approved = reply.approved || [];
    }
    if (reply.error) {
      if (action !== 'state') lan.error = reply.error;
      if (action === 'poll') lan.code = '';
    } else if (action === 'find' && state.snapshot?.settings?.remoteProbeEnabled) {
      lan.candidates = reply.candidates || [];
    } else if (action === 'connect' || action === 'poll' || action === 'cancel') {
      lan.code = '';
      if (reply.status === 'waiting' && state.snapshot?.settings?.remoteProbeEnabled) {
        lan.name = name || lan.name;
        lan.code = reply.code;
        lan.candidates = null;
      } else if (reply.status === 'denied') {
        lan.error = 'denied';
      } else if (reply.status === 'connected') {
        lan.candidates = null;
        if (!$('machineFormDrawer').classList.contains('is-hidden') && machineFormValues().target === (input.target || lan.name)) closeMachineForm();
        void loadSnapshot(false);
        showToast(machineText('ok'));
      }
    }
    renderLanPairing();
    if (action === 'find' || action === 'connect') $('lanPairing').scrollIntoView({ block: 'nearest' });
    if (lan.active && (lan.code || lan.openUntil > Date.now())) {
      lan.timer = setTimeout(() => void requestLan({ action: lan.code ? 'poll' : 'state' }), 2000);
    }
  }

  $('lanPairing').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-lan]');
    if (!btn || btn.disabled) return;
    const { lan: action, id, index } = btn.dataset;
    if (action === 'connect') {
      const peer = lan.candidates?.[index];
      if (peer) void requestLan({ action, target: peer.target, linkedDeviceId: lan.linkedDeviceId || peer.linkedDeviceId }, peer.name);
    } else if (action === 'dismiss') {
      lan.candidates = null;
      lan.error = '';
      renderLanPairing();
    } else {
      void requestLan({ action, id });
    }
  });

  function machineKindLabel(m) {
    return {
      local: t('kindLocal'),
      ssh: 'SSH',
      wsl: 'WSL',
      environment: t('kindOrcaEnv'),
      paired: t('kindPaired'),
      custom: m.probeMode === 'http' ? t('kindLanPeer') : 'SSH'
    }[m.kind] || m.kind;
  }

  let hiddenMachineMarkup = '';
  function renderHiddenMachines(entries) {
    const el = $('hiddenMachines');
    el.classList.toggle('is-hidden', !entries.length);
    if (!entries.length) el.open = false;
    el.querySelector('summary').textContent = `${t('hiddenMachines')} (${entries.length})`;
    const html = entries.map(m => `
      <div class="hidden-machine-row">
        <bdi title="${escHtml(m.id)}">${escHtml(m.name)}</bdi>
        <span class="tag-pill">${escHtml(machineKindLabel(m))}</span>
        <button type="button" class="pill-btn is-compact" data-restore-machine="${escHtml(m.id)}"
          aria-label="${escHtml(t('restoreMachine'))} ${escHtml(m.name)}">${escHtml(t('restoreMachine'))}</button>
      </div>`).join('');
    if (hiddenMachineMarkup !== html) {
      el.querySelector('.hidden-machine-list').innerHTML = html;
      hiddenMachineMarkup = html;
    }
  }

  function renderMachines() {
    const snap = state.snapshot;
    if (!snap) return;
    const f = snap.fleet;
    const machines = snap.machines || [];
    // Both saved servers and incoming Orca clients stay paired after a probe is bound.
    const paired = machines.filter((m) => m.kind === 'environment' || m.kind === 'paired').length;
    const full = f.fullMetricsMachines ?? machines.filter((m) => m.status === 'online').length;
    $('fleetOnline').textContent = `${f.onlineMachines} / ${f.totalMachines}`;
    $('fleetCoresSub').textContent = t('fleetCoresSub')(f.totalCpuCores, paired);
    $('fleetCpu').textContent = full ? `${f.avgCpuPercent.toFixed(1)}%` : '—';
    $('fleetCpuSub').textContent = `${machineText('coverage')} · ${full}/${f.totalMachines}`;
    $('fleetMem').textContent = full ? `${f.memPercent.toFixed(1)}%` : '—';
    $('fleetMemSub').textContent = full ? `${fmtBytes(f.usedMemBytes)} / ${fmtBytes(f.totalMemBytes)}` : '—';
    $('fleetNet').textContent = full ? `↓ ${fmtBytesRate(f.totalNetRxBps)}` : '—';
    $('fleetNetSub').textContent = full ? `↑ ${fmtBytesRate(f.totalNetTxBps)}` : '—';
    renderPeerBanner(snap.settings, machines.find((m) => m.kind === 'local'));
    renderHiddenMachines(snap.hiddenMachines || []);
    syncLanPairing();

    const grid = $('machinesGrid');
    grid.classList.toggle('is-list', machineLayout === 'list');
    const split = machineLayout === 'split' && machines.length > 0;
    $('machineSplit').classList.toggle('is-split', split);
    $('machinePicker').classList.toggle('is-hidden', !split);
    clearTimeout(freshnessTimer);
    if (!machines.length) {
      grid.innerHTML = `<div class="empty-state">${escHtml(t('noData'))}</div>`;
      return;
    }
    const now = Date.now();
    const staleAfter = Math.max(30, (snap.settings?.refreshIntervalSec || 2) * 3) * 1000;
    const rows = machines.map((m) => machineHealth(m, now, staleAfter));
    // If live updates stop altogether, still surface the expired sample.
    const nextExpiry = Math.min(...rows.filter((r) => r.last && !r.stale).map((r) => r.last + staleAfter - now));
    if (state.view === 'machines' && Number.isFinite(nextExpiry)) {
      freshnessTimer = setTimeout(renderMachines, nextExpiry + 100);
    }
    if (issuesFirst) rows.sort((a, b) => a.priority - b.priority);

    // Keep card controls mounted during live refreshes, including pending confirmations.
    const cards = new Map(Array.from(grid.children, (el) => [el.dataset.machineId, el]));
    const focused = grid.contains(document.activeElement) ? document.activeElement : null;
    const visibleRows = split ? [monitor.machinePicker(rows)] : rows;
    visibleRows.forEach((row, idx) => {
      const id = row.m.id;
      let card = cards.get(id);
      if (!card) {
        card = document.createElement('article');
        card.dataset.machineId = id;
        card.innerHTML = `
          <div class="machine-card-head">
            <div class="machine-ident"></div>
            <div class="machine-summary"></div>
            <div class="machine-head-actions"></div>
          </div>
          <div class="machine-feedback probe-feedback" role="status"></div>
          <div class="machine-confirm"></div>
          <div class="machine-body"></div>`;
      }
      cards.delete(id);
      renderMachineCard(card, row);
      if (grid.children[idx] !== card) grid.insertBefore(card, grid.children[idx] || null);
    });
    cards.forEach((card, id) => {
      card.remove();
      expandedMachines.delete(id);
      machineTests.delete(id);
    });
    if (focused?.isConnected && focused !== document.activeElement) focused.focus({ preventScroll: true });
    monitor.historyPicker(split ? visibleRows[0] : null);
  }

  function renderMachineSummary(m) {
    const stats = [['resCpu', m.cpu], ['resMemory', m.memory], ['resDisk', m.disk]];
    return stats.map(([label, resource]) => {
      const value = resource.usagePercent;
      const tone = value >= 90 ? 'is-critical' : value >= 75 ? 'is-warning' : '';
      return `<div><span>${escHtml(t(label))}</span><b class="mono ${tone}">${Math.round(value)}%</b></div>`;
    }).join('') + `<div class="machine-network"><span>${escHtml(t('resNetwork'))}</span><b class="mono">↓${escHtml(fmtBytesRate(m.network.rxBytesPerSec))} ↑${escHtml(fmtBytesRate(m.network.txBytesPerSec))}</b></div>`;
  }

  function machineNote(m) {
    if (m.kind === 'environment' && m.status === 'paired-only') return t('savedPairing');
    if (m.viaTunnel && m.status === 'degraded' && !m.customConfigId) return t('tunnelHelp');
    if (m.status === 'paired-only') return t('pairedHint');
    if (m.status === 'degraded') return machineText('degraded');
    const note = m.probeNote || '';
    if (/timed? ?out|ETIMEDOUT/i.test(note)) return machineText('timeout');
    if (/401|permission denied|authentication failed|unauthorized/i.test(note)) {
      return machineConfig(m).signed ? t('lanUnauthorized') : machineText('unauthorized');
    }
    if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH/i.test(note)) return machineText('unreachable');
    return note;
  }

  function renderMachineCard(card, { m, stale, last, hot }) {
    const statusMap = {
      online: { cls: 'is-online', label: t('statusOnline') },
      degraded: { cls: 'is-degraded', label: t('statusDegraded') },
      'paired-only': { cls: 'is-paired-only', label: t('statusPaired') },
      offline: { cls: 'is-offline', label: t('statusOffline') }
    };
    const st = statusMap[m.status] || statusMap.offline;

    const specParts = [
      m.platform === 'unknown' ? '' : m.platform,
      m.cpuCores > 0 ? `${m.cpuCores}C` : '',
      m.status !== 'paired-only' && m.cpuModel && !['unknown', 'Unreachable'].includes(m.cpuModel) ? m.cpuModel : '',
      m.uptimeSec ? `up ${fmtUptime(m.uptimeSec)}` : '',
      m.ipAddress || ''
    ].filter(Boolean);

    const compact = machineLayout === 'list';
    const expanded = !compact || expandedMachines.has(m.id);
    const canTest = m.probeMode === 'ssh' || m.probeMode === 'http';
    const signed = machineConfig(m).signed;
    const canPair = !m.customConfigId && (m.kind === 'environment' || m.kind === 'paired') &&
      state.snapshot.settings?.remoteProbeEnabled === true;
    const canTunnel = canPair && m.kind === 'environment';
    const test = machineTests.get(m.id);
    const date = new Date(last);
    const now = new Date();
    const when = date.toDateString() === now.toDateString() ? date.toTimeString().slice(0, 8) : date.toLocaleDateString(getLang());
    const time = last ? `${machineText('last')} · ${when}` : machineText('never');
    card.className = `machine-card${stale ? ' is-stale' : ''}${hot ? ' is-hot' : ''}`;
    card.querySelector('.machine-ident').innerHTML = `
      <div class="machine-title-row">
        <span class="machine-name">${escHtml(m.name)}</span>
        <span class="tag-pill">${escHtml(machineKindLabel(m))}</span>
        ${m.viaTunnel ? `<span class="tag-pill">${escHtml(t('localForward'))}</span>` : ''}
        <span class="status-badge ${st.cls}">${escHtml(st.label)}</span>
        ${hot && !stale && m.status === 'online' ? `<span class="status-badge is-degraded">${escHtml(t('pm_critical'))}</span>` : ''}
        ${stale ? `<span class="status-badge is-degraded">${escHtml(machineText('stale'))}</span>` : ''}
      </div>
      ${expanded && specParts.length ? `<div class="machine-specs mono" title="${escHtml(specParts.join(' · '))}">${escHtml(specParts.join(' · '))}</div>` : ''}
      <div class="machine-time" title="${last ? escHtml(date.toLocaleString(getLang())) : ''}">${escHtml(time)}</div>`;
    const summary = card.querySelector('.machine-summary');
    summary.innerHTML = compact && !expanded && m.status === 'online' ? renderMachineSummary(m) : '';
    card.classList.toggle('is-offline', m.status === 'offline');
    const btn = (action, label) =>
      `<button type="button" class="pill-btn" data-${action}="${escHtml(m.id)}">${escHtml(label)}</button>`;
    const actions = card.querySelector('.machine-head-actions');
    const canHide = !m.customConfigId && m.kind !== 'local' && m.kind !== 'custom';
    const supportsUsage = state.snapshot.tokenSources?.some(s => s.id === (m.kind === 'local' ? 'local' : m.id)) &&
      (m.probeMode === 'http' || (isPage && m.kind === 'local'));
    const actionKey = JSON.stringify([compact, m.name, m.status, m.probeMode, m.customConfigId, signed, canPair, canHide, canTunnel, m.viaTunnel, supportsUsage, getLang()]);
    if (actions.dataset.key !== actionKey) {
      actions.dataset.key = actionKey;
      actions.innerHTML = [
        compact && m.status !== 'offline' && btn('machine-details', machineText('details')),
        supportsUsage && btn('view-tokens', t('viewTokensBtn')),
        canTest && btn('machine-test', machineText('test')),
        canPair && !m.viaTunnel && btn('connect-lan', t('lanConnect')),
        canTunnel && btn('connect-tunnel', t('connectTunnel')),
        m.kind !== 'local' && !signed && btn('bind-machine', t(m.customConfigId || canTest ? 'editProbe' : 'bindProbe')),
        canHide && `<button type="button" class="pill-btn" data-hide-machine="${escHtml(m.id)}"
          aria-label="${escHtml(t('hideMachine'))} ${escHtml(m.name)}" title="${escHtml(t('hideMachineHint'))}">${escHtml(t('hideMachine'))}</button>`,
        m.customConfigId && `<button type="button" class="pill-btn" data-delete-custom="${escHtml(m.customConfigId)}">${escHtml(t('remove'))}</button>`
      ].filter(Boolean).join('');
    }
    actions.querySelector('[data-machine-details]')?.setAttribute('aria-expanded', String(expanded));
    const testBtn = actions.querySelector('[data-machine-test]');
    if (testBtn) testBtn.disabled = Boolean(test?.pending);
    showProbeFeedback(card.querySelector('.machine-feedback'), test);

    const confirm = card.querySelector('.machine-confirm');
    const isRemoving = pendingRemoval && pendingRemoval === m.customConfigId;
    if (isRemoving) {
      if (!confirm.childElementCount) {
        confirm.innerHTML = `
          <strong>${escHtml(machineText('confirm'))} · ${escHtml(m.name)}</strong>
          ${btn('cancel-remove', t('cancel'))}
          ${btn('confirm-remove', t('remove'))}`;
      }
      confirm.querySelectorAll('button').forEach((b) => { b.disabled = deletingMachine; });
    } else {
      confirm.replaceChildren();
    }

    const body = card.querySelector('.machine-body');
    const note = machineNote(m);
    const noteHtml = note ? `
      <div class="machine-note">
        <span title="${escHtml(m.probeNote || '')}">${escHtml(note)}</span>
        ${expanded && m.status === 'paired-only' ? `<div class="machine-note-steps"><div>${escHtml(t('pairedStep1'))}</div><div>${escHtml(t(canTunnel ? 'tunnelHelp' : 'pairedStep2'))}</div></div>` : ''}
      </div>` : '';
    if (!expanded) {
      body.innerHTML = noteHtml;
      return;
    }
    const hasOsMetrics = m.status === 'online';
    const cpuColor = thresholdColor(m.cpu.usagePercent);
    const memColor = thresholdColor(m.memory.usagePercent);
    const diskColor = thresholdColor(m.disk.usagePercent);

    const tilesHtml = hasOsMetrics
      ? `
        <div class="resource-grid">
          <div class="res-tile">
            <div class="res-head">
              <span class="res-title">${escHtml(t('resCpu'))}</span>
              <span class="res-badge mono">${m.cpuCores}C</span>
            </div>
            <div class="res-gauge-row">
              ${buildRingGaugeSvg(m.cpu.usagePercent, cpuColor)}
              <div class="res-stats mono">
                <div class="res-primary">${escHtml(t('resLoad'))} ${m.cpu.loadAvg.map((v) => v.toFixed(2)).join(' ')}</div>
                <div class="res-secondary">usr ${m.cpu.userPercent.toFixed(0)}% · sys ${m.cpu.sysPercent.toFixed(0)}%</div>
                ${m.cpu.orcaCpuPercent !== null ? `<div class="res-secondary">Orca ${m.cpu.orcaCpuPercent.toFixed(1)}%</div>` : ''}
              </div>
            </div>
            ${buildTileSparkSvg(m.history.cpu, cpuColor, 100)}
          </div>

          <div class="res-tile">
            <div class="res-head">
              <span class="res-title">${escHtml(t('resMemory'))}</span>
              <span class="res-badge mono">${escHtml(fmtBytes(m.memory.totalBytes))}</span>
            </div>
            <div class="res-gauge-row">
              ${buildRingGaugeSvg(m.memory.usagePercent, memColor)}
              <div class="res-stats mono">
                <div class="res-primary">${escHtml(fmtBytes(m.memory.usedBytes))}</div>
                <div class="res-secondary">${escHtml(t('resFree'))} ${escHtml(fmtBytes(m.memory.availableBytes))}</div>
                ${m.memory.swapUsedBytes > 0 ? `<div class="res-secondary">${escHtml(t('resSwap'))} ${escHtml(fmtBytes(m.memory.swapUsedBytes))}</div>` : ''}
              </div>
            </div>
            ${buildTileSparkSvg(m.history.mem, memColor, 100)}
          </div>

          <div class="res-tile">
            <div class="res-head">
              <span class="res-title">${escHtml(t('resNetwork'))}</span>
              <span class="res-badge mono">${escHtml(m.network.interfaceName)}</span>
            </div>
            <div class="net-speeds mono">
              <div class="net-line"><span class="net-rx">↓ ${escHtml(fmtBytesRate(m.network.rxBytesPerSec))}</span><span class="res-secondary">${escHtml(fmtBytes(m.network.totalRxBytes))}</span></div>
              <div class="net-line"><span class="net-tx">↑ ${escHtml(fmtBytesRate(m.network.txBytesPerSec))}</span><span class="res-secondary">${escHtml(fmtBytes(m.network.totalTxBytes))}</span></div>
            </div>
            ${buildTileSparkSvg(m.history.netRx, 'var(--chart-usage)', 1024, m.history.netTx, 'var(--chart-2)')}
          </div>

          <div class="res-tile">
            <div class="res-head">
              <span class="res-title">${escHtml(t('resDisk'))}</span>
              <span class="res-badge mono">${m.disk.usagePercent.toFixed(1)}%</span>
            </div>
            <div class="res-stats mono">
              <div class="res-primary">${escHtml(fmtBytes(m.disk.usedBytes))} / ${escHtml(fmtBytes(m.disk.totalBytes))}</div>
              <div class="disk-bar-track"><div class="disk-bar-fill" style="width:${m.disk.usagePercent}%;background:${diskColor}"></div></div>
              <div class="res-secondary">I/O ${escHtml(fmtBytesRate(m.disk.ioTotalBytesPerSec))} · ${m.disk.iops} IOPS</div>
            </div>
            ${buildTileSparkSvg(m.history.diskIo, 'var(--chart-3)', 1024 * 64)}
          </div>
        </div>
      `
      : '';

    const orcaDiagHtml =
      m.orca && (m.orca.appTotalMemBytes || (m.orca.topWorktrees && m.orca.topWorktrees.length))
        ? `
          <div class="orca-diag-strip">
            <div class="orca-diag-head">
              <span>${escHtml(t('orcaMem'))}: <strong class="mono">${escHtml(fmtBytes(m.orca.appTotalMemBytes || 0))}</strong></span>
              <span class="mono">Main ${escHtml(fmtBytes(m.orca.appMainMemBytes || 0))} · UI ${escHtml(fmtBytes(m.orca.appRendererMemBytes || 0))}</span>
            </div>
            ${
              m.orca.topWorktrees && m.orca.topWorktrees.length
                ? `<div class="worktree-pills">${m.orca.topWorktrees
                    .slice(0, 5)
                    .map((w) => `<span class="wt-pill mono">${escHtml(w.name)} · ${escHtml(fmtBytes(w.memoryBytes))}</span>`)
                    .join('')}</div>`
                : ''
            }
          </div>
        `
        : '';

    body.innerHTML = tilesHtml + orcaDiagHtml + noteHtml;
  }

  function renderFooter() {
    const snap = state.snapshot;
    if (!snap) return;
    const dt = new Date(snap.generatedAt || Date.now());
    const hhmmss = dt.toTimeString().slice(0, 8);
    $('footerSync').textContent = t('syncedAt')(hhmmss);
    $('footerInfo').textContent = t('footerStats')((snap.bots || []).length, (snap.projects || []).length, (snap.machines || []).length);
  }

  // ---------------------------------------------------------------------------
  // 8. Machine Form Drawer
  // ---------------------------------------------------------------------------
  let machineFormVersion = 0;
  let machineFormSaving = false;
  let formTrigger;

  function clearMachineTest() {
    machineFormVersion++;
    $('testMachineBtn').disabled = machineFormSaving;
    showProbeFeedback($('machineFormFeedback'), null);
  }

  function closeMachineForm() {
    if (machineFormSaving) return;
    $('machineFormDrawer').classList.add('is-hidden');
    $('machineForm').reset();
    $('mfToken').value = '';
    clearMachineTest();
    if (formTrigger?.isConnected) formTrigger.focus();
  }

  function openMachineForm(preset) {
    if (machineFormSaving) return;
    if (state.snapshot?.settings?.remoteProbeEnabled !== true) return showToast(machineText('disabled'));
    formTrigger = document.activeElement;
    const drawer = $('machineFormDrawer');
    drawer.classList.remove('is-hidden');
    clearMachineTest();
    $('mfId').value = preset?.id || '';
    $('mfLinkedDeviceId').value = preset?.linkedDeviceId || '';
    $('mfName').value = preset?.name || '';
    $('mfMode').value = preset?.mode || 'ssh';
    $('mfTarget').value = preset?.target || '';
    $('mfToken').value = preset?.token || '';
    syncMachineFormMode();
    ($('mfName').value ? $('mfTarget') : $('mfName')).focus({ preventScroll: true });
    drawer.scrollIntoView({ block: 'nearest' });
  }

  function machineConfig(m) {
    const existing = (state.snapshot?.customMachines || []).find(
      (c) => c.id === m.customConfigId || c.linkedDeviceId === m.id
    );
    return {
      id: existing?.id || m.customConfigId || '',
      linkedDeviceId: m.kind === 'custom' ? null : m.id,
      name: existing?.name || m.name,
      mode: existing?.mode || (m.probeMode === 'http' ? 'http' : 'ssh'),
      target: existing?.target || (m.probeMode === 'ssh' || m.probeMode === 'http' ? m.probeTarget || '' : ''),
      signed: existing?.signed === true,
      token: existing?.token || ''
    };
  }

  function syncMachineFormMode() {
    syncMachineControls();
    const isHttp = $('mfMode').value === 'http';
    const tunnel = $('mfMode').value === 'tunnel';
    const linked = $('mfLinkedDeviceId').value;
    const canPair = !$('mfId').value && (!linked || state.snapshot?.machines?.some(
      m => m.id === linked && (m.kind === 'environment' || m.kind === 'paired') && !m.customConfigId
    ));
    $('mfMode').querySelector('[value=tunnel]').disabled = !canPair;
    $('mfName').required = !tunnel;
    $('tunnelInstructions').classList.toggle('is-hidden', !tunnel);
    $('testMachineBtn').classList.toggle('is-hidden', tunnel);
    $('saveMachineBtn').classList.toggle('is-hidden', tunnel);
    $('mfTokenField').classList.toggle('is-hidden', !isHttp);
    $('pairMachineBtn').classList.toggle('is-hidden', !(isHttp || tunnel) || !canPair);
    $('pairMachineBtn').classList.toggle('is-accent', tunnel);
    $('mfTargetLabel').textContent = t(tunnel ? 'tunnelPort' : isHttp ? 'fieldTargetHttp' : 'fieldTargetSsh');
    $('mfTarget').inputMode = tunnel ? 'numeric' : 'text';
    $('mfTarget').placeholder = tunnel ? '29680' : isHttp ? 'http://192.168.31.100:19680/telemetry' : 'user@192.168.1.100';
    const title = $('mfId').value ? 'editProbe' : $('mfLinkedDeviceId').value ? 'formBindTitle' : 'formAddTitle';
    $('machineFormTitle').textContent = t(title);
  }

  function machineFormValues() {
    const mode = $('mfMode').value;
    const target = $('mfTarget').value.trim();
    return {
      id: $('mfId').value || undefined,
      name: $('mfName').value.trim(),
      mode: mode === 'tunnel' ? 'http' : mode,
      target: mode === 'tunnel' ? 'http://127.0.0.1:' + target : target,
      token: mode === 'http' ? $('mfToken').value.trim() || undefined : undefined,
      linkedDeviceId: $('mfLinkedDeviceId').value || null
    };
  }

  async function testProbe({ mode, target, token, signed }) {
    if (!target) return { ok: false, code: 'invalid_target' };
    try {
      const result = await bridge.request('monitor.testMachine', signed ? { mode, target, signed } :
        { mode, target, token: mode === 'http' ? token : undefined });
      return signed && result?.code === 'unauthorized' ? { ok: false, message: t('lanUnauthorized') } : result;
    } catch (err) {
      return { ok: false, message: err.message || String(err) };
    }
  }

  function showProbeFeedback(el, result) {
    let text = '';
    if (result?.pending) text = machineText('testing');
    else if (result?.ok) {
      text = [machineText('ok'), result.hostname, Number.isFinite(result.latencyMs) ? `${result.latencyMs} ms` : ''].filter(Boolean).join(' · ');
    } else if (result) {
      text = machineText(result.code) || result.message || machineText('unreachable');
    }
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('has-error', Boolean(result && !result.ok && !result.pending));
    el.classList.toggle('has-success', Boolean(result?.ok));
  }

  // ---------------------------------------------------------------------------
  // 9. Event Listeners
  // ---------------------------------------------------------------------------
  function syncMetricButtons() {
    document.querySelectorAll('[data-metric-btn]').forEach((b) => {
      const active = b.getAttribute('data-metric-btn') === state.metric;
      b.classList.toggle('is-selected', active);
      b.setAttribute('aria-pressed', String(active));
      b.setAttribute('aria-label', b.parentElement.querySelector('.metric-label').textContent);
    });
  }

  function syncChartModeButtons() {
    document.querySelectorAll('[data-chart]').forEach((b) => {
      b.classList.toggle('is-active', b.getAttribute('data-chart') === state.chartMode);
    });
  }

  function syncTrendStyleButtons() {
    document.querySelectorAll('[data-trend-style]').forEach((b) => {
      b.classList.toggle('is-active', b.getAttribute('data-trend-style') === state.trendStyle);
    });
  }

  function syncCompModeButtons(activeMode = state.compositionMode) {
    document.querySelectorAll('[data-comp-mode]').forEach((b) => {
      b.classList.toggle('is-active', b.getAttribute('data-comp-mode') === activeMode);
    });
  }

  const narrow = window.matchMedia('(max-width: 540px)');

  function clearDaySelection() {
    if (isPage) monitor.resetDay();
    state.focusDate = null;
    state.focusTimestamp = null;
    if (state.tab === 'sessions') state.tab = 'bots';
    state.expandedEntityKey = null;
    state.showAllRows = false;
  }

  async function selectDay(date, timestamp = null, openSessions = false, keepDrill = false) {
    const samePoint = date === state.focusDate && (timestamp == null || timestamp === state.focusTimestamp);
    if (!date || (samePoint && !openSessions)) clearDaySelection();
    else {
      if (isPage) monitor.resetDay(keepDrill);
      state.focusDate = date;
      state.focusTimestamp = timestamp;
      if (openSessions || isPage) state.tab = 'sessions';
      state.expandedEntityKey = null;
      state.showAllRows = false;
    }
    state.search = $('searchInput').value = '';
    await loadSnapshot();
    if (isPage && state.focusDate === date && !state.stale) document.querySelector('.main-scroll').scrollTop = 0;
    if (!isPage && openSessions && state.tab === 'sessions' && state.focusDate === date && !state.stale) {
      $('focusBar').scrollIntoView({ block: 'start' });
    }
  }

  function setFiltersOpen(show) {
    $('tokenControls').classList.toggle('is-open', show);
    $('filterToggle').setAttribute('aria-expanded', String(show));
  }

  function syncControls() {
    // Each wide tab keeps its own selection on reload, even if it was
    // launched from the sidebar with different filters in the original URL.
    const url = isWideMode ? new URL(window.location.href) : null;
    const overview = state.view === 'overview';
    const machines = state.view === 'machines';
    const watching = state.view === 'bots' || state.view === 'automations';
    for (const [name, value] of Object.entries(overview ? {} : viewOptions())) {
      if (isPage || (name !== 'focusDate' && !(name === 'tab' && value === 'sessions'))) writePref(name, value);
      if (url) {
        if (value == null) url.searchParams.delete(name);
        else url.searchParams.set(name, value);
      }
    }
    if (url && url.href !== window.location.href) {
      try { window.history.replaceState(window.history.state, '', url); } catch { /* Sandboxed frame. */ }
    }
    const tokens = state.view === 'tokens';
    document.body.classList.toggle('is-overview', overview);
    document.body.classList.toggle('is-watching', watching);
    $('tokensView').classList.toggle('is-hidden', !tokens);
    $('machinesView').classList.toggle('is-hidden', !machines);
    $('botView').classList.toggle('is-hidden', !watching);
    $('overviewView').classList.toggle('is-hidden', !overview);
    $('tokenControls').classList.toggle('is-hidden', !tokens && !watching);
    $('machineControls').classList.toggle('is-hidden', !machines);
    if (isSidebar) {
      $('sideToggle').textContent = t(overview ? 'detailsLabel' : 'overview');
      $('wideBtn').querySelector('span').textContent = t('openCenter');
      $('wideBtn').title = t('openCenter');
      $('wideBtn').setAttribute('aria-label', t('openCenter'));
    }
    if (isPage) {
      writePref('focusTimestamp', state.focusTimestamp);
      writePref('search', state.search);
    }
    document.querySelectorAll('[data-view],[data-range],[data-tab]').forEach(b => {
      const active = b.dataset.view === state.view || b.dataset.range === state.range || b.dataset.tab === state.tab;
      b.classList.toggle('is-active', active);
      b.setAttribute(b.dataset.view ? 'aria-selected' : 'aria-pressed', String(active));
    });
    const sessions = state.tab === 'sessions';
    document.querySelector('[data-tab=sessions]').classList.toggle('is-hidden', !state.focusDate);
    $('layoutSwitcher').classList.toggle('is-hidden', sessions);
    $('sortSelect').querySelector('[value=speed]').disabled = Boolean(state.focusDate || sessions);
    $('sortSelect').querySelector('[value=recent]').disabled = state.tab === 'models';
    $('sortSelect').value = effectiveSort();
    syncSelectPillLabel('sortSelect','sortSelectLabel');
    $('heroExpandBtn').setAttribute('aria-expanded', String(state.heroExpanded));
    $('heroSubDrawer').classList.toggle('is-open', state.heroExpanded);
    $('compositionToggle').setAttribute('aria-expanded', String(state.compositionOpen));
    $('compositionSection').classList.toggle('is-open', state.compositionOpen);
    $('tokensView').classList.toggle('is-focused', Boolean(state.focusDate));
    $('focusBar').classList.toggle('is-hidden', !state.focusDate);
    const zone = state.source !== 'local' && state.snapshot?.sourceTimeZone;
    $('focusDay').textContent = [state.focusDate, zone].filter(Boolean).join(' · ');
    const summary = state.snapshot?.focusSummary;
    $('focusSummary').textContent = summary ? `${fmtTokens(summary.totalTokens)} Token · ${fmtMoney(summary.costUsd)} · ${fmtInt(summary.requests)} ${t('requests')}` : '';
    const name = state.source === 'local' ? t('localMachine') : ($('sourceSelectLabel').textContent || state.source);
    const range = document.querySelector('[data-range].is-active')?.textContent || state.range;
    $('filterSummary').textContent = [name, state.agent !== 'all' ? state.agent : '', range].filter(Boolean).join(' · ');
    $('filterToggle').title = $('filterSummary').textContent;
    const compactLabels = { navTokens:'Token', navMachines:t('shortMachines'), chartTrend:t('shortTrend'),
      chartLive:t('liveNow'), chartHeatmap:t('shortHeat'), tabBots:'Bot' };
    for (const [key, label] of Object.entries(compactLabels)) {
      document.querySelector(`[data-i18n="${key}"]`).textContent = narrow.matches ? label : t(key);
    }
    if (isPage) document.querySelector('[data-i18n=navTokens]').textContent = t('navUsage');
    for (const key of ['tabProjects','tabModels']) {
      document.querySelector(`[data-i18n="${key}"]`).textContent = narrow.matches ? t(key).replace(/^按/, '') : t(key);
    }
    const searchHint = t(sessions || state.tab === 'bots' ? 'automationSearch' : 'searchPlaceholder');
    $('searchInput').placeholder = searchHint;
    $('searchInput').setAttribute('aria-label', searchHint);
    $('exportBtn').title = `${t('titleExportCsv')} · ${tokens ? document.querySelector('[data-tab].is-active span').textContent
      : t(machines ? 'navMachines' : state.view === 'bots' ? 'navBotHealth' : 'navTasks')}`;
    $('exportBtn').setAttribute('aria-label', $('exportBtn').title);
    $('exportBtn').disabled = !machines && (state.stale || state.snapshot?.loadingHistory || !matchesSelection(state.snapshot));
    syncMetricButtons();
    syncChartModeButtons();
    syncTrendStyleButtons();
    syncLayoutButtons();
    syncCompModeButtons();
  }

  function effectiveSort() {
    if (state.focusDate && state.sort === 'speed' || state.tab === 'models' && state.sort === 'recent') return 'tokens';
    return state.sort;
  }

  function switchToView(view, resetPosition = false) {
    if (isPage) monitor.switchPosition(view, resetPosition);
    state.view = view;
    setFiltersOpen(false);
    syncLanPairing();
    syncControls();
    if (!isPage) document.querySelector('.main-scroll').scrollTop = 0;
    if (state.loading || !matchesSelection(state.snapshot)) return loadSnapshot();
    renderAll();
  }

  $('filterToggle').addEventListener('click', () => setFiltersOpen(!$('tokenControls').classList.contains('is-open')));
  document.addEventListener('pointerdown', (ev) => {
    if (!$('tokenControls').contains(ev.target)) setFiltersOpen(false);
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      if ($('tokenControls').classList.contains('is-open')) setFiltersOpen(false);
      else if (state.view === 'tokens' && state.focusDate && ev.target.tagName !== 'INPUT') selectDay(null);
    }
  });
  $('clearFocus').addEventListener('click', () => selectDay(null));
  $('compositionToggle').addEventListener('click', () => {
    state.compositionOpen = !state.compositionOpen;
    writePref('compositionOpen', state.compositionOpen);
    syncControls();
  });
  $('toolsToggle').addEventListener('click', () => {
    const open = document.querySelector('.breakdown-head').classList.toggle('is-open');
    $('toolsToggle').setAttribute('aria-expanded', String(open));
    if (open) $('searchInput').focus();
    else if (state.search) {
      state.search = $('searchInput').value = '';
      renderBreakdown();
    }
  });

  function filterChanged() {
    setFiltersOpen(false);
    clearDaySelection();
    if (isPage) monitor.resetScope();
    syncControls();
    void loadSnapshot();
  }

  document.querySelectorAll('[data-view]').forEach(btn => btn.addEventListener('click', () => switchToView(btn.dataset.view)));
  document.querySelector('.main-switcher').addEventListener('keydown', ev => {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(ev.key)) return;
    const tabs = [...document.querySelectorAll('[data-view]')].filter(el => el.offsetWidth);
    const index = tabs.indexOf(ev.target);
    if (index < 0) return;
    ev.preventDefault();
    const step = ev.key === 'ArrowLeft' ? -1 : 1;
    const next = ev.key === 'Home' ? tabs[0] : ev.key === 'End' ? tabs.at(-1) : tabs[(index+step+tabs.length)%tabs.length];
    next.focus();
    next.click();
  });
  document.querySelectorAll('[data-range]').forEach(btn => btn.addEventListener('click', () => {
    state.range = btn.dataset.range;
    filterChanged();
  }));

  $('sourceSelect').addEventListener('change', (ev) => {
    const val = ev.target.value;
    if (val === '__add_remote__') {
      ev.target.value = state.source;
      if (state.snapshot?.settings?.remoteProbeEnabled !== true) return showToast(machineText('disabled'));
      switchToView('machines');
      openMachineForm({ mode: 'http' });
      return;
    }
    state.source = val || 'local';
    state.agent = 'all';
    $('agentSelect').value = 'all';
    syncSelectPillLabel('agentSelect', 'agentSelectLabel');
    syncSelectPillLabel('sourceSelect', 'sourceSelectLabel');
    filterChanged();
  });
  $('agentSelect').addEventListener('change', (ev) => {
    state.agent = ev.target.value;
    syncSelectPillLabel('agentSelect', 'agentSelectLabel');
    filterChanged();
  });

  document.querySelectorAll('[data-metric-btn]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.metric = btn.dataset.metricBtn;
      if (state.metric === 'speed') state.chartMode = 'live';
      else if (state.chartMode === 'live') state.chartMode = 'trend';
      syncControls();
      renderChart();
    });
  });
  $('heroExpandBtn').addEventListener('click', () => {
    state.heroExpanded = !state.heroExpanded;
    syncControls();
  });
  document.querySelectorAll('[data-chart]').forEach(btn => btn.addEventListener('click', () => {
    state.chartMode = btn.dataset.chart;
    if (state.chartMode === 'live') state.metric = 'speed';
    if (state.chartMode === 'heatmap' && state.metric === 'speed') state.metric = 'tokens';
    syncControls();
    renderChart();
  }));
  document.querySelectorAll('[data-trend-style]').forEach(btn => btn.addEventListener('click', () => {
    state.trendStyle = btn.dataset.trendStyle;
    syncControls();
    renderChart();
  }));
  document.querySelectorAll('[data-comp-mode]').forEach(btn => btn.addEventListener('click', () => {
    state.compositionMode = btn.dataset.compMode;
    syncControls();
    renderComposition();
  }));


  function syncLayoutButtons() {
    document.querySelectorAll('[data-layout]').forEach((b) => {
      b.classList.toggle('is-active', b.getAttribute('data-layout') === state.layout);
    });
  }

  document.querySelectorAll('[data-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.layout = btn.getAttribute('data-layout');
      syncControls();
      renderBreakdown();
    });
  });

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tab = btn.getAttribute('data-tab');
      state.expandedEntityKey = null;
      state.showAllRows = false;
      state.search = $('searchInput').value = '';
      if (isPage && state.focusDate && state.snapshot) return renderAll();
      syncControls();
      renderBreakdown();
    });
  });

  $('searchInput').addEventListener('input', (ev) => {
    state.search = ev.target.value || '';
    if (isPage) writePref('search',state.search);
    renderBreakdown();
  });

  $('sortSelect').addEventListener('change', (ev) => {
    state.sort = ev.target.value;
    syncControls();
    renderBreakdown();
  });

  $('refreshBtn').addEventListener('click', () => {
    void loadSnapshot(true);
  });

  $('wideBtn')?.addEventListener('click', async () => {
    if (isSidebar) return monitor.openPage(state.view === 'overview' ? {} : { ...viewOptions(), search:state.search });
    try {
      const res = await bridge.request('monitor.openWideDashboard', {
        ...viewOptions(), locale: getLang()
      });
      showToast(res.ok ? t('toastWideOpened') : res.message || t('toastWideOpened'));
    } catch (err) {
      showToast(String(err));
    }
  });

  $('exportBtn').addEventListener('click', async () => {
    try {
      const res = await bridge.request('monitor.exportCsv', state.view === 'machines'
        ? { kind: 'machines' }
        : { ...selection(), kind: state.tab, search: state.search.trim(), ...(isPage ? monitor.exportOptions() : {}) });
      if (await bridge.saveCsv(res.filename, res.csv)) showToast(t('toastExported')(res.filename));
    } catch (err) {
      showToast(String(err));
    }
  });

  $('themeToggleBtn')?.addEventListener('click', () => {
    const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
    applyTheme(next);
    writePref('theme', next);
    try { localStorage.setItem('orca-monitor-theme', next); } catch {}
    renderChart();
    renderMachines();
  });

  $('probeNowBtn').addEventListener('click', async () => {
    $('probeNowBtn').disabled = true;
    try {
      await bridge.request('monitor.probeMachinesNow', {});
      await loadSnapshot(false);
      showToast(state.snapshot?.settings?.remoteProbeEnabled === true ? t('toastMachinesRefreshed') : machineText('disabled'));
    } catch (err) {
      showToast(String(err));
    } finally {
      $('probeNowBtn').disabled = false;
    }
  });

  document.querySelectorAll('[data-machine-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      writePref('machineLayout', btn.dataset.machineLayout);
      syncMachineControls();
      renderMachines();
    });
  });
  $('machineIssuesFirst').addEventListener('change', (ev) => {
    writePref('machineIssuesFirst', ev.target.checked);
    syncMachineControls();
    renderMachines();
  });

  async function setMachineHidden(btn, id, hidden) {
    btn.disabled = true;
    try {
      await bridge.request('monitor.setMachineHidden', { id, hidden });
      if (hidden && $('mfLinkedDeviceId').value === id) closeMachineForm();
      await loadSnapshot(false);
    } catch (err) {
      showToast(err.message || String(err));
    } finally {
      btn.disabled = false;
    }
  }

  $('hiddenMachines').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-restore-machine]');
    if (btn) void setMachineHidden(btn, btn.dataset.restoreMachine, false);
  });

  $('machinesGrid').addEventListener('click', async (ev) => {
    const btn = ev.target.closest('button');
    const id = btn?.closest('[data-machine-id]')?.dataset.machineId;
    const m = (state.snapshot?.machines || []).find((entry) => entry.id === id);
    if (!m) return;
    const d = btn.dataset;
    if (d.machineDetails) {
      if (expandedMachines.has(id)) expandedMachines.delete(id);
      else expandedMachines.add(id);
      renderMachines();
    } else if (d.viewTokens) {
      state.source = m.kind === 'local' ? 'local' : id;
      state.agent = 'all';
      state.search = $('searchInput').value = '';
      $('agentSelect').value = 'all';
      $('sourceSelect').value = state.source;
      syncSelectPillLabel('agentSelect', 'agentSelectLabel');
      syncSelectPillLabel('sourceSelect', 'sourceSelectLabel');
      clearDaySelection();
      switchToView('tokens', true);
    } else if (d.connectTunnel) {
      if (lan.code) return $('lanPairing').scrollIntoView({ block: 'nearest' });
      openMachineForm({ ...machineConfig(m), mode: 'tunnel', target: '29680' });
      $('mfTarget').select();
    } else if (d.connectLan) {
      if (lan.code) return $('lanPairing').scrollIntoView({ block: 'nearest' });
      void requestLan({ action: 'find', linkedDeviceId: id });
    } else if (d.bindMachine) {
      openMachineForm(machineConfig(m));
    } else if (d.machineTest) {
      const test = { pending: true };
      machineTests.set(id, test);
      renderMachines();
      const result = await testProbe(machineConfig(m));
      if (machineTests.get(id) !== test) return;
      machineTests.set(id, result);
      renderMachines();
      setTimeout(() => {
        if (machineTests.get(id) === result) {
          machineTests.delete(id);
          renderMachines();
        }
      }, 12000);
    } else if (d.hideMachine) {
      await setMachineHidden(btn, id, true);
    } else if (d.deleteCustom && !deletingMachine) {
      pendingRemoval = d.deleteCustom;
      renderMachines();
      btn.closest('article').querySelector('[data-cancel-remove]')?.focus();
    } else if (d.cancelRemove && !deletingMachine) {
      const remove = btn.closest('article').querySelector('[data-delete-custom]');
      pendingRemoval = null;
      renderMachines();
      remove?.focus();
    } else if (d.confirmRemove && pendingRemoval && m.customConfigId === pendingRemoval && !deletingMachine) {
      deletingMachine = true;
      renderMachines();
      try {
        await bridge.request('monitor.deleteCustomMachine', { id: pendingRemoval });
        if ($('mfId').value === pendingRemoval) closeMachineForm();
        if (state.source === id) {
          state.source = 'local';
          state.agent = 'all';
          clearDaySelection();
          syncControls();
        }
        await loadSnapshot(false);
      } catch (err) {
        showToast(err.message || String(err));
      } finally {
        deletingMachine = false;
        pendingRemoval = null;
        renderMachines();
      }
    }
  });

  $('addMachineBtn').addEventListener('click', () => openMachineForm(null));
  $('closeMachineFormBtn').addEventListener('click', closeMachineForm);
  $('cancelMachineFormBtn').addEventListener('click', closeMachineForm);
  $('mfMode').addEventListener('change', () => {
    if ($('mfMode').value === 'tunnel') $('mfTarget').value = '29680';
    else if ($('mfTarget').inputMode === 'numeric') $('mfTarget').value = '';
    syncMachineFormMode();
  });
  $('pairMachineBtn').addEventListener('click', () => {
    if (!$('mfTarget').reportValidity()) return;
    if ($('mfMode').value === 'tunnel') {
      const port = $('mfTarget').value.trim();
      if (!/^\d{4,5}$/.test(port) || Number(port) < 1024 || Number(port) > 65535) {
        showProbeFeedback($('machineFormFeedback'), { message: t('tunnelPort') });
        return;
      }
    }
    const { target, linkedDeviceId, name } = machineFormValues();
    void requestLan({ action: 'connect', target, alias: name || undefined, linkedDeviceId: linkedDeviceId || undefined }, target);
  });
  $('machineForm').addEventListener('input', clearMachineTest);
  $('machineForm').addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      closeMachineForm();
    }
  });
  $('testMachineBtn').addEventListener('click', async () => {
    if (!$('mfTarget').reportValidity()) return;
    const version = ++machineFormVersion;
    $('testMachineBtn').disabled = true;
    showProbeFeedback($('machineFormFeedback'), { pending: true });
    const result = await testProbe(machineFormValues());
    if (version !== machineFormVersion) return;
    $('testMachineBtn').disabled = false;
    showProbeFeedback($('machineFormFeedback'), result);
  });

  $('machineForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if ($('mfMode').value === 'tunnel') return $('pairMachineBtn').click();
    if (machineFormSaving) return;
    if (state.snapshot?.settings?.remoteProbeEnabled !== true) {
      showProbeFeedback($('machineFormFeedback'), { code: 'disabled' });
      return;
    }
    machineFormSaving = true;
    clearMachineTest();
    const controls = $('machineFormDrawer').querySelectorAll('input, select, button');
    controls.forEach((el) => { el.disabled = true; });
    const values = machineFormValues();
    let result;
    try {
      result = await bridge.request('monitor.saveCustomMachine', values);
    } catch (err) {
      const message = err.message || String(err);
      const code = /remote probes disabled/i.test(message) ? 'disabled' : /invalid target/i.test(message) ? 'invalid_target' : '';
      showProbeFeedback($('machineFormFeedback'), { code, message });
      return;
    } finally {
      machineFormSaving = false;
      controls.forEach((el) => { el.disabled = false; });
    }
    closeMachineForm();
    await loadSnapshot(false);
    const saved = result.machine?.id;
    const row = saved && state.snapshot?.machines?.find((m) => m.customConfigId === saved);
    if (row) {
      machineTests.delete(row.id);
      renderMachines();
      const card = Array.from($('machinesGrid').children).find((el) => el.dataset.machineId === row.id);
      card?.scrollIntoView({ block: 'nearest' });
    }
    showToast(row?.status === 'offline' ? machineText('savedOffline') : t('toastMachineSaved'));
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.view === 'tokens') renderChart();
    }, 120);
  });

  const monitor = window.createPulseMonitor({
    $, state, bridge, t, getLang, fmtTokens, fmtInt, fmtPct, fmtMoney, fmtSpeed, fmtRelative, fmtBytesRate,
    escHtml, renderBotAvatarHtml, renderProjectGlyphHtml, triggerLabel,
    machineHealth, machineText, machineKindLabel, readPref, writePref, flushPrefs, copyToClipboard, showToast,
    renderBreakdown, renderMachines, switchToView, bindBreakdownEvents, renderBudgets, selectDay
  });

  function initializeView(launch) {
    if (isPage && launch?.view) {
      // Only navigation options may override page preferences. In particular
      // never copy URL credentials, settings or an arbitrary request into storage.
      const changedSource = launch.source && launch.source !== readPref('source', 'local');
      if (launch.view === 'tokens' || changedSource) {
        monitor.resetDay();
        preferences.focusDate = preferences.focusTimestamp = null;
        preferences.search = '';
      }
      for (const key of [...Object.keys(viewOptions()), 'search']) {
        if (typeof launch[key] === 'string' && launch[key].length < 1024) preferences[key] = launch[key];
      }
      if (launch.machineId) preferences.machineLayout = 'split';
    }
    Object.assign(state, initialSelection());
    if (isPage) {
      state.search = $('searchInput').value = String(readPref('search','')).slice(0,180);
      state.focusTimestamp = state.focusDate ? readPref('focusTimestamp',null) : null;
      monitor.init(launch);
    }
  }

  $('sideToggle').addEventListener('click', () => {
    if (state.view === 'overview') {
      const restored = initialSelection();
      Object.assign(state, restored);
      switchToView(restored.view);
    } else {
      state.source = 'local';
      state.agent = 'all';
      state.range = 'today';
      clearDaySelection();
      state.search = $('searchInput').value = '';
      switchToView('overview');
    }
  });

  async function start() {
    applyStaticI18n();
    let launch = null;
    if (!isWideMode && window.orca?.plugin) {
      try {
        const surface = await bridge.request('monitor.surface', {});
        isPage = surface?.page === true;
        isSidebar = surface?.page === false;
        if (isPage) {
          document.body.classList.add('is-page','is-wide');
          prefKey = 'dashboardPrefs.page';
          preferences = {};
          launch = surface.launch;
          try { preferences = JSON.parse(localStorage.getItem(prefKey) || '{}') || {}; } catch {}
        }
        if (isSidebar) document.body.classList.add('is-sidebar');
      } catch { /* Older bridges fall back to the classic sidebar. */ }
    }
    try {
      const stored = isWideMode ? await bridge.request('monitor.getPreferences', {})
        : await window.orca?.storage?.get(prefKey);
      if (stored && typeof stored === 'object') preferences = { ...preferences, ...stored };
      if (isWideMode && !urlParams.has('theme') && readPref('theme', '')) applyTheme(readPref('theme', ''));
    } catch { /* Keep local preferences when the host is unavailable. */ }
    initializeView(launch);
    if (isSidebar) Object.assign(state, { view:'overview', range:'today', agent:'all', source:'local', focusDate:null });
    if (isPage) {
      window.addEventListener('pagehide', () => void monitor.persist());
      window.orca.plugin.on('monitor.navigate', async () => {
        try {
          const {launch} = await bridge.request('monitor.surface',{});
          if (!launch?.view) return;
          initializeView(launch);
          syncControls();
          void loadSnapshot();
        } catch { showToast(t('pageHelp')); }
      });
    }
    applyStaticI18n();
    syncControls();
    narrow.addEventListener('change', () => {
      setFiltersOpen(false);
      syncControls();
      renderHeaderLive();
    });
    window.addEventListener('focus', syncLocaleIfChanged);
    document.addEventListener('visibilitychange', () => {
      syncLanPairing();
      if (isPage && document.hidden) void monitor.persist();
      if (!document.hidden) { syncLocaleIfChanged(); checkFreshness(); }
    });
    window.orca?.settings?.onDidChange?.(() => setTimeout(() => void loadSnapshot(false, true), 500));
    bridge.onTick(applyLiveTick);
    window.orca?.plugin?.on('monitor.invalidate', ({full}) => {
      if (!document.hidden) void (full ? loadSnapshot(false,true) : requestOwnTick());
    });
    bridge.onSnapshot((snap) => {
      if (state.loading) return;
      if (matchesSelection(snap)) acceptSnapshot(snap);
      else void loadSnapshot(false, true);
    });
    setInterval(checkFreshness, 2000);
    void loadSnapshot();
  }
  void start();
})();
