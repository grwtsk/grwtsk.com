import './instrument.css'
import {midi} from './score.js'
import {player} from './player.js'

const app=document.querySelector('spec-z-app')
app.innerHTML=`
<header><h1>Spec ℤ</h1><span id="link"></span><button id="connect">Connect MIDI</button><select hidden aria-label="MIDI output"></select></header>
<section><label>Zeta zero heights · one chord per line
<textarea spellcheck="false" rows="5">14.13472514173469 21.02203963877155
21.02203963877155 25.01085758014569
25.01085758014569 30.42487612585951
30.42487612585951 14.13472514173469</textarea></label>
<div class="settings">${[['precision','Digits',24],['limit','Prime limit',300],['count','Set size',8],['bpm','BPM',72]].map(([id,label,n])=>'<label>'+label+'<input type="number" id="'+id+'" value="'+n+'"></label>').join('')}</div></section>
<nav><button id="play">Play</button><label><input type="checkbox" id="loop"> Loop</label><button id="save">Save MIDI</button></nav>
<output role="alert"></output>
<div id="steps"></div><div id="set"></div><div id="keys"></div><small></small>`
const $=s=>app.querySelector(s)
let song,access,port,active=false
function show(i){
  active=i>=0
  $('#play').textContent=active?'Stop':'Play'
  if(!song)return
  const c=song.chords[Math.max(0,i)]
  for(const [j,b] of [...$('#steps').children].entries()){
    b.disabled=active
    b.classList.toggle('selected',j===Math.max(i,0))
  }
  $('#set').textContent='{ '+c.primes.join(', ')+' }'
  $('#keys').replaceChildren(...c.keys.toSorted((a,b)=>a.note-b.note).map(k=>{
    const el=document.createElement('div')
    el.className=k.primes.length>1?'shared':''
    el.innerHTML='<b>'+k.primes.join(' + ')+'</b><br>MIDI '+k.note+' · v'+k.velocity
    return el
  }))
  $('small').textContent=c.collisions+' collisions · CC11 '+c.expression+' · gate '+c.gate+'%'
}
function load(s){
  song=s
  $('output').textContent=''
  $('#steps').replaceChildren(...s.chords.map((c,i)=>{
    const b=document.createElement('button')
    b.textContent=i+1
    b.title=c.heights.join(' ')
    b.onclick=()=>show(i)
    return b
  }))
  show(-1)
}
let worker
function refresh(){
  worker?.terminate()
  transport.stop()
  song=null
  for(const id of ['#steps','#set','#keys','small'])$(id).replaceChildren()
  const options=Object.fromEntries([...app.querySelectorAll('input[type=number]')].map(x=>[x.id,x.valueAsNumber]))
  $('output').textContent='Selecting…'
  worker=new Worker(new URL('./select.worker.js',import.meta.url),{type:'module'})
  worker.onmessage=({data})=>{
    if(data.error)$('output').textContent=data.error
    else load(data.song)
  }
  worker.onerror=()=>{$('output').textContent='Selection failed'}
  worker.postMessage({...options,frames:$('textarea').value.trim().split(/\n+/).map(x=>x.trim().split(/[ ,\t]+/))})

}
const transport=player(batch=>{
  const time=performance.now()
  try{for(const msg of batch)port.send(msg,time)}
  catch(e){$('output').textContent=e.message;queueMicrotask(transport.stop)}
},show)
function start(){
  if(!song)throw Error('Check the score')
  if(!port||port.state!=='connected'||port.connection!=='open')throw Error('Connect a MIDI output first')
  $('output').textContent=''
  transport.play(song,$('#loop').checked)
  if($('output').textContent)throw Error($('output').textContent)
}
$('#play').onclick=()=>{
  try{if(active)transport.stop();else start()}catch(e){$('output').textContent=e.message}
}
$('section').oninput=refresh
$('#save').onclick=()=>{
  if(!song)return
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([midi(song)],{type:'audio/midi'}))
  a.download='Spec-Z.mid'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
const menu=$('select')
$('#connect').onclick=async()=>{
  try{
    if(!navigator.requestMIDIAccess)throw Error('Use Chrome on localhost or HTTPS for live MIDI')
    access=await navigator.requestMIDIAccess({sysex:false})
    function ports(){
      if(port?.state==='disconnected'){transport.stop();port=null;$('output').textContent='MIDI disconnected'}
      menu.replaceChildren(new Option('Choose output',''),...[...access.outputs.values()].map(p=>new Option(p.name,p.id)))
      menu.value=port?.id??''
      menu.hidden=false
    }
    access.onstatechange=ports
    ports()
    $('#connect').hidden=true
    $('output').textContent=access.outputs.size?'':'Enable an IAC bus in Audio MIDI Setup'
  }catch(e){$('output').textContent=e.message}
}
menu.onchange=async()=>{
  transport.stop()
  const next=access.outputs.get(menu.value)
  port=null
  try{if(next){await next.open();port=next;menu.value=port.id;$('output').textContent=''}}
  catch(e){$('output').textContent=e.message}
}
window.addEventListener('pagehide',transport.stop)
refresh()
if(location.origin==='http://127.0.0.1:8788'){
  const events=new EventSource('/events')
  events.onopen=()=>$('#link').textContent='MCP connected'
  events.onerror=()=>{transport.stop();$('#link').textContent='MCP offline'}
  events.onmessage=({data})=>{
    const {token,action,song:s,loop}=JSON.parse(data)
    if(!token)return
    let error
    try{
      transport.stop()
      if(action==='play'){
        worker?.terminate()
        $('textarea').value=s.chords.map(c=>c.heights.join(' ')).join('\n')
        for(const x of app.querySelectorAll('input[type=number]'))x.value=s[x.id]
        $('#loop').checked=!!loop
        load(s)
        start()
      }
    }catch(e){error=e.message;$('output').textContent=error}
    fetch('/ack',{method:'POST',body:JSON.stringify({token,error})}).catch(transport.stop)
  }
}
