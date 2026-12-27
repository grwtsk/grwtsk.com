import {messages} from './score.js'

export function player(send,display) {
  let timer,current,index=-1
  function stop(){
    clearTimeout(timer)
    if(index<0)return
    const end=current?messages(current,false):[]
    current=null
    index=-1
    display(index)
    send([...end,[176,11,127]])
  }
  function play(song,loop=false){
    stop()
    const beat=60000/song.bpm
    let next=performance.now()
    function step(){
      if(++index===song.chords.length){
        if(!loop)return stop()
        index=0
      }
      current=song.chords[index]
      send(messages(current,true))
      display(index)
      next=Math.max(next,performance.now()-10)+beat
      timer=setTimeout(()=>{
        send(messages(current,false))
        current=null
        timer=setTimeout(step,next-performance.now())
      },beat*current.gate/100)
    }
    step()
  }
  return {play,stop}
}
