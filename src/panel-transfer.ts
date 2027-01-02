import { randomUUID } from 'node:crypto'

// Orca limits a reply to 1 MiB and an event to 256 KiB. Both also have a
// separate 10,000-object budget, including arrays. Leave room for framing.
const REPLY_BYTES = 1000 * 1024
const EVENT_BYTES = 248 * 1024
const OBJECT_LIMIT = 9800
const PART_SIZE = 256 * 1024 // UTF-16 units, at most 3 UTF-8 bytes each in JSON text
type Caller = { id: string; contributionId: string }
export type PanelPart = { transfer: string; offset: number; text: string; total: number }
type Pending = { owner: Caller; json: string; offset: number; timer: ReturnType<typeof setTimeout> }

function measure(value: unknown, limit: number) {
  let objects = 0
  const json = JSON.stringify(value, (_key, v) => {
    if (v !== null && typeof v === 'object') objects++
    return v
  })
  return { json, fits: objects < OBJECT_LIMIT && json.length < limit && Buffer.from(json).length < limit }
}

export function fitsPanelEvent(value: unknown) {
  return measure(value,EVENT_BYTES).fits
}

/** One immutable snapshot per transfer, scoped to the requesting panel.
 * Never resample between parts. Unread transfers expire on their own. */
export class PanelTransfers {
  private pending = new Map<string,Pending>()

  reply<T>(panel: Caller, value: T): T | PanelPart {
    const { json, fits } = measure(value,REPLY_BYTES)
    if (fits) return JSON.parse(json) as T
    const transfer = randomUUID()
    if (this.pending.size >= 8) this.remove(this.pending.keys().next().value!)
    const timer = setTimeout(() => this.remove(transfer), 60_000)
    this.pending.set(transfer,{ owner:panel, json, offset:0, timer })
    return this.next(panel,transfer,0)
  }

  next(panel: Caller, transfer: string, offset: number): PanelPart {
    const item = this.pending.get(transfer)
    if (!item || item.owner.id !== panel.id || item.owner.contributionId !== panel.contributionId || item.offset !== offset) {
      throw new Error('Panel transfer unavailable')
    }
    const text = item.json.slice(offset,offset+PART_SIZE)
    item.offset += text.length
    if (item.offset === item.json.length) this.remove(transfer)
    return { transfer, offset, text, total:item.json.length }
  }

  private remove(transfer: string) {
    const item = this.pending.get(transfer)
    if (item) clearTimeout(item.timer)
    this.pending.delete(transfer)
  }

  close() {
    for (const transfer of this.pending.keys()) this.remove(transfer)
  }
}
