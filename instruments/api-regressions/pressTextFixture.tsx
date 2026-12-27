// Text of each kind a press can select, in one fixed-pitch font, so a character's
// place follows from its index.
import {useEffect,useMemo,useState} from 'react'
import {Surface,SurfaceCanvas,useSurfaceHandle,useSurfaceStatus,type SurfaceStatus} from '@petepetrash/munari'

export interface PressTextProbe {
  status:SurfaceStatus|null
  request:(value:boolean)=>void
}

const at=(top:number,height:number)=>({position:'absolute',left:10,top,width:300,height,margin:0,boxSizing:'border-box',padding:4,border:'1px solid #888',font:'16px/20px monospace',resize:'none'} as const)

export function PressText({probe}:{probe:PressTextProbe}){
  const surface=useSurfaceHandle('press-text'),[inScene,setInScene]=useState(false)
  probe.status=useSurfaceStatus(surface);probe.request=setInScene
  useEffect(()=>{
    const prevents=new AbortController()
    document.getElementById('prevents')?.addEventListener('mousedown',event=>event.preventDefault(),{signal:prevents.signal})
    return()=>prevents.abort()
  },[])
  const content=useMemo(()=><div id="card" style={{position:'relative',width:320,height:370,background:'white'}}>
    <input id="input" defaultValue="hello wide, world" style={at(10,30)}/>
    <textarea id="area" defaultValue={'alpha beta gamma\ndelta epsilon'} style={at(50,60)}/>
    <p id="text" style={at(120,50)}>plain text <b>that is</b> bold and wraps on here</p>
    <div id="editable" contentEditable suppressContentEditableWarning style={at(180,30)}>editable words here</div>
    <div id="unselectable" style={{...at(220,30),userSelect:'none'}}>not to be selected</div>
    <div id="prevents" style={at(260,30)}>prevents its press</div>
    <div id="away" style={at(300,30)}/>
    <span id="ruler" style={{position:'absolute',visibility:'hidden',font:'16px/20px monospace'}}>0123456789</span>
  </div>,[])
  return <><SurfaceCanvas id="press-text" camera={{fov:75}} pointerMode="surfaces" frameloop="demand" softwareRendering="allow" style={{position:'fixed',inset:0}}/><div style={{margin:40,width:320}}><Surface.Root surface={surface} canvasId="press-text" inScene={inScene}><Surface.HTML>{content}</Surface.HTML><Surface.Mesh pointerRoute="relay"/></Surface.Root></div></>
}
