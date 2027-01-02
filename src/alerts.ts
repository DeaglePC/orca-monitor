// Local desktop alerts are opt-in and independent of the current dashboard filters.
import type { BudgetSnapshot, MachineMetrics, UiLanguage } from './types'
import type { TokenCollector } from './token-collector'
import type { BotHistory } from './bot-monitor'

type Usage = ReturnType<TokenCollector['getAlertUsage']>

const labels = {
  en: ['Today', 'This month', 'estimated cost', 'vs yesterday', 'Back online', 'Offline', 'RAM', 'Bot task failed', 'waiting for input', 'running'],
  'zh-CN': ['今日', '本月', '预估费用', '较昨日', '恢复在线', '已离线', '内存', 'Bot 任务失败', '等待处理', '运行中'],
  'zh-TW': ['今日', '本月', '預估費用', '較昨日', '已重新連線', '已離線', '記憶體', 'Bot 任務失敗', '等待處理', '執行中'],
  ja: ['本日', '今月', '推定費用', '前日比', '再接続', 'オフライン', 'メモリ', 'Bot タスク失敗', '入力待ち', '実行中'],
  ko: ['오늘', '이번 달', '예상 비용', '전일 대비', '다시 온라인', '오프라인', '메모리', 'Bot 작업 실패', '입력 대기', '실행 중'],
  de: ['Heute', 'Diesen Monat', 'geschätzte Kosten', 'ggü. gestern', 'Wieder online', 'Offline', 'RAM', 'Bot-Aufgabe fehlgeschlagen', 'wartend', 'aktiv'],
  fr: ['Aujourd’hui', 'Ce mois-ci', 'coût estimé', 'depuis hier', 'De nouveau en ligne', 'Hors ligne', 'RAM', 'Échec de tâche du bot', 'en attente', 'en cours'],
  es: ['Hoy', 'Este mes', 'coste estimado', 'desde ayer', 'En línea de nuevo', 'Sin conexión', 'RAM', 'Tarea del bot fallida', 'en espera', 'en curso']
}

function alertLabels(language: UiLanguage): string[] {
  const locale = language === 'auto' ? Intl.DateTimeFormat().resolvedOptions().locale : language
  if (locale.startsWith('zh')) return /TW|HK|MO|Hant/i.test(locale) ? labels['zh-TW'] : labels['zh-CN']
  return labels[locale.split('-')[0] as keyof typeof labels] || labels.en
}

function positive(value: unknown, fallback = 0): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

function rules(s: Record<string, unknown>) {
  return {
    botFailureAlerts: s.botFailureAlerts === true,
    botWaiting: positive(s.botWaitingMinutes) * 60_000,
    dailyCost: positive(s.dailyCostLimitUsd),
    monthlyCost: positive(s.monthlyCostLimitUsd),
    dailyTokens: positive(s.dailyTokenLimit),
    monthlyTokens: positive(s.monthlyTokenLimit),
    spike: positive(s.botSpikePercent),
    cpu: positive(s.cpuAlertPercent),
    memory: positive(s.memoryAlertPercent),
    status: s.machineStatusAlerts === true,
    duration: positive(s.resourceAlertDurationSec, 60) * 1000,
    cooldown: positive(s.alertCooldownMin, 30) * 60_000,
    maxGap: Math.max(45, positive(s.refreshIntervalSec, 2) * 3) * 1000
  }
}

export class AlertMonitor {
  private limits = rules({})
  private labels = labels.en
  private online = new Map<string, boolean>()
  private highSince = new Map<string, number>()
  private lastSample = new Map<string, number>()
  private sent = new Map<string, number>()
  private nextUsageCheck = 0
  private lastHistory: BotHistory | null = null
  private lastHistoryAt = 0
  private failures = new Set<string>()
  private reminded = new Map<string,number>()

  configure(settings: Record<string, unknown>, language: UiLanguage): void {
    this.labels = alertLabels(language)
    const next = rules(settings)
    if (next.cpu !== this.limits.cpu || next.memory !== this.limits.memory) this.highSince.clear()
    if (next.status !== this.limits.status) this.online.clear()
    if (next.botWaiting !== this.limits.botWaiting) this.reminded.clear()
    if (next.botFailureAlerts !== this.limits.botFailureAlerts) {
      this.lastHistory = null
      this.failures.clear()
    }
    this.limits = next
    this.nextUsageCheck = 0
  }

  /** Seed silently at startup. Only notify on a new failure, never replay
   * every historical failure after a worker restart or a locked database. */
  botFailures(history: BotHistory, now = Date.now()): string[] {
    if (!this.limits.botFailureAlerts || !history.available || history === this.lastHistory) return []
    const label = this.labels[7]
    const names: string[] = []
    for (const run of history.runs) {
      if (run.state !== 'failed' || this.failures.has(run.id)) continue
      this.failures.add(run.id)
      const task = history.tasks.get(run.taskId)
      if (!task || !this.lastHistory) continue
      // A new task can be created and fail between two samples. Ignore only
      // older failures imported with a task that has just become visible.
      if (!this.lastHistory.tasks.has(task.id) && run.time < this.lastHistoryAt) continue
      const key = 'automation:' + task.id
      const last = this.sent.get(key)
      if (last !== undefined && now - last < this.limits.cooldown) continue
      this.sent.set(key, now)
      names.push(task.name.slice(0, 75))
    }
    this.lastHistory = history
    this.lastHistoryAt = now
    return names.length ? [`${label} · ${names.slice(0, 3).join(' · ')}${names.length > 3 ? ' +' + (names.length - 3) : ''}`] : []
  }

  botStatus(running:number, waiting:number):string {
    return `Bot · ${running} ${this.labels[9]} · ${waiting} ${this.labels[8]}`
  }

  /** Silence one continuous wait after its first reminder. A second wait
   * must cross both its own threshold and the per-Bot cooldown. */
  waitingBots(rows: ReturnType<TokenCollector['getBotPulse']>['waiting'], now = Date.now()): string[] {
    if (!this.limits.botWaiting) return []
    const current = new Set(rows.map(row=>row.id))
    for (const id of this.reminded.keys()) if (!current.has(id)) this.reminded.delete(id)
    const names: string[] = []
    for (const {id,name,since} of rows) {
      if (now-since < this.limits.botWaiting || this.reminded.get(id) === since) continue
      const key = 'waiting:' + id
      const last = this.sent.get(key)
      if (last !== undefined && now-last < this.limits.cooldown) continue
      this.sent.set(key,now)
      this.reminded.set(id,since)
      names.push(name.slice(0,75))
    }
    return names.length ? [`Bot ${this.labels[8]} · ${names.slice(0,3).join(' · ')}${names.length > 3 ? ' +' + (names.length-3) : ''}`] : []
  }

  budgets(getUsage: () => Usage): BudgetSnapshot | null {
    const cfg = this.limits
    if (!cfg.dailyCost && !cfg.monthlyCost && !cfg.dailyTokens && !cfg.monthlyTokens) return null
    const { dailyCostUsd, monthlyCostUsd, dailyTokens, monthlyTokens } = getUsage()
    return {
      dailyCostUsd, monthlyCostUsd, dailyTokens, monthlyTokens,
      dailyCostLimitUsd: cfg.dailyCost,
      monthlyCostLimitUsd: cfg.monthlyCost,
      dailyTokenLimit: cfg.dailyTokens,
      monthlyTokenLimit: cfg.monthlyTokens
    }
  }

  evaluate(machines: MachineMetrics[], getUsage: (() => Usage) | null, now = Date.now()): string[] {
    const cfg = this.limits
    const messages: string[] = []
    const [todayLabel, monthLabel, costLabel, comparison, restored, offline, memoryLabel] = this.labels
    const notify = (id: string, body: string, once = false) => {
      const last = this.sent.get(id)
      if (last !== undefined && (once || now - last < cfg.cooldown)) return
      this.sent.set(id, now)
      messages.push(body)
    }

    if (getUsage && (cfg.dailyCost || cfg.monthlyCost || cfg.dailyTokens || cfg.monthlyTokens || cfg.spike) && now >= this.nextUsageCheck) {
      this.nextUsageCheck = now + 15_000
      const u = getUsage()
      const date = new Date(now)
      const month = `${date.getFullYear()}-${date.getMonth() + 1}`
      const day = `${month}-${date.getDate()}`
      const budget = (scope: string, period: string, value: number, limit: number, usd: boolean) => {
        if (!limit || value < limit) return
        const label = usd ? costLabel : 'Tokens'
        const fmt = (n: number) => usd ? '$' + n.toFixed(2) : n.toLocaleString()
        notify(`budget:${period}:${usd ? 'usd' : 'tokens'}:${limit}`, `${scope} ${label} · ${fmt(value)} / ${fmt(limit)}`, true)
      }
      budget(todayLabel, day, u.dailyCostUsd, cfg.dailyCost, true)
      budget(monthLabel, month, u.monthlyCostUsd, cfg.monthlyCost, true)
      budget(todayLabel, day, u.dailyTokens, cfg.dailyTokens, false)
      budget(monthLabel, month, u.monthlyTokens, cfg.monthlyTokens, false)
      if (cfg.spike) {
        for (const bot of u.bots) {
          if (bot.yesterday <= 0 || bot.today <= bot.yesterday) continue
          const growth = 100 * (bot.today - bot.yesterday) / bot.yesterday
          if (growth < cfg.spike) continue
          notify(`spike:${day}:${bot.id}`, `${bot.name} · Tokens ${comparison} +${Math.round(growth)}%`, true)
        }
      }
    }

    if (cfg.status || cfg.cpu || cfg.memory) {
      for (const m of machines) {
        if (m.status === 'paired-only') continue
        const online = m.status !== 'offline'
        const prior = this.online.get(m.id)
        if (cfg.status && prior !== undefined && prior !== online) {
          const state = online ? restored : offline
          notify(`state:${m.id}:${online}`, `${m.name} · ${state}`)
        }
        this.online.set(m.id, online)
        const sample = m.collectedAt
        const previous = this.lastSample.get(m.id)
        this.lastSample.set(m.id, sample)
        for (const [metric, name, limit, value] of [
          ['cpu', 'CPU', cfg.cpu, m.cpu.usagePercent],
          ['ram', memoryLabel, cfg.memory, m.memory.usagePercent]
        ] as const) {
          const key = `${m.id}:${metric}`
          if (!limit || m.status !== 'online' || !Number.isFinite(value) || value < limit || now - sample > cfg.maxGap) {
            this.highSince.delete(key)
            continue
          }
          if (previous === sample) continue
          if (!previous || sample - previous > cfg.maxGap || sample < previous) this.highSince.delete(key)
          const since = this.highSince.get(key) ?? sample
          this.highSince.set(key, since)
          if (sample - since >= cfg.duration) {
            notify(key, `${m.name} · ${name} ${value.toFixed(1)}% (≥${limit}% · ${Math.floor((sample - since) / 1000)}s)`)
          }
        }
      }
    }
    for (const [key, time] of this.sent) {
      if (now - time > Math.max(32 * 86_400_000, cfg.cooldown)) this.sent.delete(key)
    }
    return messages
  }
}
