// The snapDOM engine's own capture of refused content, with no Surface to refuse it first.
import {captureEngine} from '@petepetrash/munari/advanced'
import {snapdom} from '@zumer/snapdom'
import {useLayoutEffect,useRef} from 'react'

const PIXEL='data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=='
export const SHADOW_IMAGE=`<img alt="" width="8" height="8" src="${PIXEL}" onload="window.__shadowLoads=(window.__shadowLoads||0)+1">`
const SNAPDOM_PAINT_TIMEOUT_MS=10_000

// Where the refused host sits: in the picture, hidden, or below the field a clipped capture reads.
export type RefusedPlace='shown'|'hidden'|'offclip'

export interface RefusedProbe{
  captureRefused:()=>Promise<void>
  captures:()=>{painted:number;clipped:number}
}

export function EngineRefusedContent({probe,place}:{probe:RefusedProbe;place:RefusedPlace}){
  const holder=useRef<HTMLDivElement>(null)
  // Built outside React: a capture source adopts only an element it can take from its parent.
  useLayoutEffect(()=>{
    const content=document.createElement('div')
    content.style.cssText='width:400px;height:300px;background:#fff'
    const field=document.createElement('input')
    field.id='refused-field'
    field.style.cssText='display:block;margin:20px;width:200px;height:30px;border:1px solid #888;outline:none;box-shadow:none;font:16px sans-serif'
    const host=document.createElement('div')
    host.textContent='Shadow host'
    host.style.cssText=`margin-top:120px;width:40px;height:40px;display:${place==='hidden'?'none':'block'}`
    host.attachShadow({mode:'closed',clonable:true}).innerHTML=SHADOW_IMAGE
    content.append(field,host)
    holder.current?.append(content)
    let painted=0,clipped=0
    probe.captures=()=>({painted,clipped})
    let dispose=()=>{}
    probe.captureRefused=async()=>{
      const {enableSnapdomCapture}=await import('@petepetrash/munari/snapdom')
      if(place==='offclip'){
        enableSnapdomCapture({isolatedTextInputs:'#refused-field'})
        snapdom.plugins({name:'api-regressions-clips',pure:true,afterClone(context){if(context.clip&&context.clip!=='viewport')clipped++}})
      }
      const errors:string[]=[]
      content.remove()
      const source=captureEngine().createSource(content,400,300,{scale:2,onError:error=>errors.push(String(error))})
      // A clipped capture needs the source at a whole-pixel origin.
      source.host.style.cssText+=';position:fixed;left:0;top:0'
      document.body.append(source.host)
      source.setHostPainted(true)
      const stopCounting=source.subscribePaint(()=>{painted++})
      dispose=()=>{stopCounting();source.dispose();source.host.remove()}
      await new Promise<void>((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error(`api-regressions: the snapDOM source painted nothing in ${SNAPDOM_PAINT_TIMEOUT_MS} ms (${errors.join('; ')})`)),SNAPDOM_PAINT_TIMEOUT_MS)
        const stop=source.subscribePaint(()=>{clearTimeout(timer);stop();resolve()})
      })
      if(errors.length)throw new Error(errors.join('; '))
    }
    return()=>{dispose();content.remove()}
  },[probe,place])
  return <div ref={holder}/>
}
