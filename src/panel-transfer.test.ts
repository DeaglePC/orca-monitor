import { assert, test } from 'orca/testing'
import { PanelTransfers, fitsPanelEvent, type PanelPart } from './panel-transfer'

const page = {id:'one',contributionId:'monitor-page'}

test('small payloads stay direct, events and replies enforce separate object and byte budgets', () => {
  const replies = new PanelTransfers()
  const direct = {name:'Reporter',value:undefined}
  assert.deepEqual(replies.reply(page,direct),{name:'Reporter'})
  assert.equal(fitsPanelEvent(direct),true)
  const dense = Array.from({length:10001},()=>({}))
  assert.equal(fitsPanelEvent(dense),false)
  const encoded = replies.reply(page,dense)
  assert.ok('transfer' in encoded)
  assert.deepEqual(JSON.parse((encoded as PanelPart).text),dense)
  assert.equal(fitsPanelEvent('测试'.repeat(65536)),false)
  replies.close()
})

test('oversized replies are immutable, ordered, panel-bound and removed when fully read', () => {
  const replies = new PanelTransfers()
  try {
    for (const payload of [
      {csv:('任务🌕"\\\n').repeat(170000)},
      {tasks:Array.from({length:1100},(_,i)=>({id:i,counts:{},attributed:{},
        recent:Array.from({length:6},(_,n)=>({trigger:'manual',time:i+n,state:'completed'}))}))}
    ]) {
      const part = replies.reply(page,payload)
      if (!('transfer' in part)) throw new Error('Large reply must page')
      const {transfer,total} = part
      let json = part.text
      assert.ok(json.length > 0 && json.length < total)
      assert.ok(Buffer.from(JSON.stringify(part)).length < 1024*1024)
      assert.throws(()=>replies.next({...page,id:'two'},transfer,json.length))
      assert.throws(()=>replies.next(page,transfer,0))
      while (json.length < total) {
        const next = replies.next(page,transfer,json.length)
        assert.ok(Buffer.from(JSON.stringify(next)).length < 1024*1024)
        assert.equal(next.offset,json.length)
        json += JSON.parse(JSON.stringify(next)).text
      }
      assert.deepEqual(JSON.parse(json),payload)
      assert.throws(()=>replies.next(page,transfer,total))
    }
  } finally { replies.close() }
})
