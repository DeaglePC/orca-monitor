import type { TokenEventRecord } from './token-collector'
import type { CostChange, CostComparison } from './types'

// Bot / project is a partition of usage. Models are a second lens on the
// same spend. Keep the three lists separate and calculate the total only once.
export function compareCosts(current: TokenEventRecord[], previous: TokenEventRecord[]): CostComparison {
  const groups = { bots: new Map<string, CostChange>(), projects: new Map<string, CostChange>(), models: new Map<string, CostChange>() }
  function sum(rows: TokenEventRecord[], side: 'current' | 'previous') {
    let total = 0
    function add(map: Map<string, CostChange>, id: string, name: string, cost: number) {
      const row = map.get(id) ?? { id, name, current: 0, previous: 0 }
      row[side] += cost
      map.set(id, row)
    }
    for (const ev of rows) {
      total += ev.costUsd
      add(ev.entityKind === 'bot' ? groups.bots : groups.projects, ev.entityId, ev.entityName, ev.costUsd)
      add(groups.models, ev.provider + '::' + ev.model, ev.model, ev.costUsd)
    }
    return total
  }
  const currentCostUsd = sum(current, 'current')
  const previousCostUsd = sum(previous, 'previous')
  const delta = (c: CostChange) => c.current - c.previous
  function drivers(group: Map<string, CostChange>) {
    const changed = Array.from(group.values()).filter(c => Math.abs(delta(c)) >= 0.00005)
      .sort((a, b) => delta(b) - delta(a) || a.name.localeCompare(b.name))
    return [...changed.filter(c => delta(c) > 0).slice(0, 5), ...changed.filter(c => delta(c) < 0).reverse().slice(0, 5)]
  }
  return { currentCostUsd, previousCostUsd, bots: drivers(groups.bots), projects: drivers(groups.projects), models: drivers(groups.models) }
}
