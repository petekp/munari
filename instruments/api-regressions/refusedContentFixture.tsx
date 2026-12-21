// The snapDOM engine's own capture of refused content, with no Surface to refuse it first.
import {useLayoutEffect,useRef} from 'react'

const PIXEL='data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=='
export const SHADOW_IMAGE=`<img alt="" width="8" height="8" src="${PIXEL}" onload="window.__shadowLoads=(window.__shadowLoads||0)+1">`
const SNAPDOM_PAINT_TIMEOUT_MS=10_000
export function EngineRefusedContent({probe}:{probe:{captureRefused:()=>Promise<void>}}){
  const holder=useRef<HTMLDivElement>(null)
  // Built outside React: a capture source adopts only an element it can take from its parent.
  useLayoutEffect(()=>{
    const content=document.createElement('div')
    content.style.cssText='width:240px;height:100px'
    const host=document.createElement('div')
    host.textContent='Shadow host'
    host.attachShadow({mode:'closed',clonable:true}).innerHTML=SHADOW_IMAGE
    content.append(host)
    holder.current?.append(content)
    probe.captureRefused=async()=>{
      const {snapdomCaptureEngine}=await import('@petepetrash/munari/snapdom')
      const errors:string[]=[]
      content.remove()
      const source=snapdomCaptureEngine.createSource(content,240,100,{onError:error=>errors.push(String(error))})
      try{
        await new Promise<void>((resolve,reject)=>{
          const timer=setTimeout(()=>reject(new Error(`api-regressions: the snapDOM source painted nothing in ${SNAPDOM_PAINT_TIMEOUT_MS} ms (${errors.join('; ')})`)),SNAPDOM_PAINT_TIMEOUT_MS)
          const stop=source.subscribePaint(()=>{clearTimeout(timer);stop();resolve()})
        })
      }finally{source.dispose()}
      if(errors.length)throw new Error(errors.join('; '))
    }
    return()=>content.remove()
  },[probe])
  return <div ref={holder}/>
}
