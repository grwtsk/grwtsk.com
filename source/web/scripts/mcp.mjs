import {createServer} from 'node:http'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import sirv from 'sirv'
import {score,midi} from '../src/score.js'
import {selectState} from '../src/k-theory/selection.js'
import {inspectState} from '../src/k-theory/inspect.js'

const origin='http://127.0.0.1:8788'
const assets=sirv(fileURLToPath(new URL('../.monitor/',import.meta.url)))
let client,pending
const server=createServer((req,res)=>{
  if(req.headers.host!=='127.0.0.1:8788'||(req.headers.origin && req.headers.origin!==origin))
    return res.writeHead(403).end()
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'")
  if(req.url==='/events' && req.method==='GET'){
    if(client)return res.writeHead(409).end()
    client=res
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'})
    res.write('data: {}\n\n')
    res.on('close',()=>{client=null;pending?.finish('Monitor disconnected')})
  }else if(req.url==='/ack' && req.method==='POST' && req.headers.origin===origin){
    let body=''
    req.on('data',chunk=>{if(body.length<1024)body+=chunk})
    req.on('end',()=>{
      try{
        const {token,error}=JSON.parse(body)
        if(pending && token===pending.token)pending.finish(error)
      }catch{}
      res.writeHead(204).end()
    })
  }else assets(req,res)
})
server.on("error", e => console.error("Live MIDI monitor unavailable", e.message))
server.listen(8788,'127.0.0.1',()=>console.error('MIDI monitor '+origin))
function dispatch(action,song,loop){
  return new Promise((resolve,reject)=>{
    if(!client)throw Error('Open '+origin+' and connect MIDI')
    if(pending)throw Error('Another transport command is pending')
    const token=crypto.randomUUID()
    const timer=setTimeout(()=>pending?.finish('Monitor did not acknowledge transport'),3000)
    pending={token,finish(error){
      clearTimeout(timer)
      pending=null
      if(error)reject(Error(error))
      else resolve()
    }}
    client.write('data: '+JSON.stringify({action,song,loop,token})+'\n\n')
  })
}
const integer=(minimum,maximum)=>({type:'integer',minimum,maximum})
const selection={
  frames:{type:'array',minItems:1,maxItems:256,description:'One array of positive decimal zeta heights per frame. Up to 512 heights total.',
    items:{type:'array',minItems:1,items:{type:'string'}}},
  precision:integer(4,80),limit:integer(2,1000),count:integer(1,32)
}
const properties={...selection,bpm:integer(30,240)}
const tools=Object.entries({
  inspect:'Return K0 classes, decimal weights, support, complementary open and local residues without MIDI.',
  select:'Rank primes by mean negative cosine of height times log prime. Return sets and MIDI mapping.',
  export_midi:'Return a base64 standard MIDI file.',
  play:'Play through the connected local browser MIDI output.',
  stop:'Release the current chord and stop playback.'
}).map(([name,description])=>({name,description,inputSchema:{type:'object',additionalProperties:false,
  properties:name==='stop'?{}:name==='inspect'?{...selection,depth:integer(1,64)}:name==='play'?{...properties,loop:{type:'boolean'}}:properties,
  required:name==='stop'?[]:['frames']}}))

async function handle({method,params}){
  if(method==='initialize')return {
    protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(params.protocolVersion)?params.protocolVersion:'2025-06-18',
    capabilities:{tools:{}},serverInfo:{name:'spec-z',version:'1.0.0'}}
  if(method==='ping')return {}
  if(method==='tools/list')return {tools}
  const tool=tools.find(t=>t.name===params?.name)
  if(method!=='tools/call'||!tool)throw {code:method==='tools/call'?-32602:-32601,message:'Unknown tool or method'}
  const args=params.arguments??{}
  try{
    if(Object.keys(args).some(k=>!Object.hasOwn(tool.inputSchema.properties,k))||
      ('loop' in args && typeof args.loop!=='boolean'))throw Error('Invalid arguments')
    if(tool.name==='inspect'){
      const state=inspectState(selectState(args),args.depth)
      return {content:[{type:'text',text:JSON.stringify(state)}]}
    }
    const song=tool.name==='stop'?undefined:score(args)
    if(['play','stop'].includes(tool.name))await dispatch(tool.name,song,args.loop)
    const result=tool.name==='export_midi'?{base64:Buffer.from(midi(song)).toString('base64')}:song??{stopped:true}
    return {content:[{type:'text',text:JSON.stringify(result)}]}
  }catch(e){return {isError:true,content:[{type:'text',text:e.message}]}}
}
for await(const line of createInterface({input:process.stdin})){
  let id=null
  try{
    const request=JSON.parse(line)
    if(request.id===undefined)continue
    id=request.id
    console.log(JSON.stringify({jsonrpc:'2.0',id,result:await handle(request)}))
  }catch(e){console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:e.code??-32700,message:e.message}}))}
}
client?.end()
server.close()
