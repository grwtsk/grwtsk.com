import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {score,midi,messages} from '../src/score.js'
import {player} from '../src/player.js'

const frames=[['14.134725'],['21.02203963877155499262847959389690277733']]
const song=score({frames,count:16,precision:40})
test('distinct closed points survive key collisions',()=>{
  const [c,d]=song.chords
  assert.equal(d.heights[0],frames[1][0])
  assert.equal(c.collisions,1)
  assert.deepEqual(c.keys.find(k=>k.note===96).primes,[163,251])
  assert.equal(c.gate,70)
  assert.equal(c.expression,97)
  assert.equal(new Set(c.primes).size,16)
  assert.throws(()=>score({frames:[[14.13]]}))
  assert.throws(()=>score({frames,limit:3,count:3}))
})
test('one tick per percent, simultaneous attacks and matched releases',()=>{
  const bytes=Buffer.from(midi(song))
  assert.equal(bytes.readUInt32BE(18),bytes.length-22)
  let offset=29,tick=0
  for(const [i,c] of song.chords.entries()){
    for(const on of [true,false])for(const msg of messages(c,on)){
      tick+=bytes[offset++]
      assert.equal(tick,100*i+(on?0:c.gate))
      assert.deepEqual([...bytes.subarray(offset,offset+3)],msg)
      offset+=3
    }
  }
  assert.equal(tick+bytes[offset],200)
})
test('live stop releases only held keys',()=>{
  const batches=[]
  const p=player(batch=>batches.push(batch),()=>{})
  p.play(song)
  p.stop()
  p.stop()
  assert.deepEqual(batches,[messages(song.chords[0],true),[...messages(song.chords[0],false),[176,11,127]]])
})
test('stdio handshake, discovery, selection, export and disconnected playback',()=>{
  const input=['initialize','tools/list','select','export_midi','play','inspect'].map((name,id)=>JSON.stringify({
    jsonrpc:'2.0',id,method:id<2?name:'tools/call',params:{protocolVersion:'2025-06-18',name,arguments:{frames,count:16,precision:40}}
  })).join('\n')+'\n'
  const r=spawnSync(process.execPath,['scripts/mcp.mjs'],{input,encoding:'utf8',timeout:15000})
  assert.equal(r.status,0,r.stderr)
  const results=r.stdout.trim().split('\n').map(line=>JSON.parse(line).result)
  assert.equal(results[0].protocolVersion,'2025-06-18')
  assert.deepEqual(results[1].tools.map(t=>t.name),['inspect','select','export_midi','play','stop'])
  assert.deepEqual(JSON.parse(results[2].content[0].text),song)
  assert.equal(JSON.parse(results[3].content[0].text).base64,Buffer.from(midi(song)).toString('base64'))
  assert.equal(results[4].isError,true)
  const state=JSON.parse(results[5].content[0].text)
  assert.deepEqual(state.frames[0].weights.map(w=>w.p),song.chords[0].primes)
  assert.equal(state.open[0],0)
  assert.deepEqual(state.closed,state.local.map(x=>x.p))
  assert.ok(!('bpm' in state))
})
