import {score} from './score.js'

self.onmessage=({data})=>{
  try { self.postMessage({song:score(data)}) }
  catch(e) { self.postMessage({error:e.message}) }
}
