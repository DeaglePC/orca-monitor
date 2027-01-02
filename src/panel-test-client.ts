import type { TestWorker } from 'orca/testing'
import type { PluginRequestInput, PluginRequestOutput } from 'orca'
import type { PanelPart } from './panel-transfer'

type DataRequest = 'monitor.getSnapshot' | 'monitor.getTick' | 'monitor.exportCsv'
const isPart = (v: unknown): v is PanelPart => !!v && typeof v === 'object' && 'transfer' in v

// Exercise the actual worker RPC contract including multi-part responses.
export async function panelRequest<K extends DataRequest>(
  worker: TestWorker, name: K, input: PluginRequestInput<K>, caller?: { panel?: string }
): Promise<Exclude<PluginRequestOutput<K>,PanelPart>> {
  const reply = await worker.request(name,input,caller)
  if (!isPart(reply)) return reply as Exclude<PluginRequestOutput<K>,PanelPart>
  let json = reply.text
  while (json.length < reply.total) {
    const part = await worker.request('monitor.readPart',{transfer:reply.transfer,offset:json.length},caller)
    if (!part.text || part.offset !== json.length || part.total !== reply.total) throw new Error('Invalid panel transfer')
    json += part.text
  }
  return JSON.parse(json)
}
