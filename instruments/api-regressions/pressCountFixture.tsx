// Content that hears its press counts, on either binding: plain text, two children
// of one parent, and controls that prevent or withhold a press.
import {useEffect,useMemo,useState} from 'react'
import {Surface,SurfaceCanvas,type SurfacePresentation} from '@petepetrash/munari'
import {Surface as GpuSurface,SurfaceCanvas as GpuSurfaceCanvas} from '@petepetrash/munari/gpu'

export interface PressCountProbe {
  /** `/gpu` reports only changes, so this starts at `page`. */
  presentation:SurfacePresentation|'waiting'
  request:(value:boolean)=>void
  heard:string[]
  /** Calls to the mesh's own `onDoubleClick`, which `/gpu` does not have. */
  meshDoubleClicks:number
}

const COUNTED=['mousedown','mouseup','click','dblclick'] as const
const at=(left:number,top:number)=>({position:'absolute',left,top,width:140,height:40,margin:0,boxSizing:'border-box',border:'1px solid #888'} as const)
const child={float:'left',width:69,height:38} as const

export function PressCount({probe,binding}:{probe:PressCountProbe;binding:'three'|'gpu'}){
  const [inScene,setInScene]=useState(false)
  // The Surface mounts after the canvas, whose pointer gate then listens first.
  const [hasCanvas,setHasCanvas]=useState(false)
  probe.request=setInScene
  const present=(presentation:SurfacePresentation)=>{probe.presentation=presentation??'waiting'}
  useEffect(()=>{
    const listening=new AbortController(),signal=listening.signal
    for(const type of COUNTED)document.addEventListener(type,event=>{
      const {target,detail}=event
      if(target instanceof Element&&target.closest('#card'))probe.heard.push(`${type} ${detail} ${target.id}`)
    },{capture:true,signal})
    for(const type of ['mousedown','pointerdown'])document.getElementById(`prevents-${type}`)?.addEventListener(type,event=>event.preventDefault(),{signal})
    return()=>listening.abort()
  },[probe,hasCanvas])
  const content=useMemo(()=><div id="card" style={{position:'relative',width:320,height:260,background:'white'}}>
    <div id="text" style={at(10,10)}>plain text</div>
    <button id="button" type="button" style={at(170,10)}>Button</button>
    <div id="parent" style={at(10,60)}><span id="left" style={child}>left</span><span id="right" style={child}>right</span></div>
    <button id="disabled" type="button" disabled style={at(170,60)}>Disabled</button>
    <div id="prevents-mousedown" style={at(10,110)}>mousedown</div>
    <div id="prevents-pointerdown" style={at(170,110)}>pointerdown</div>
    <div id="away" style={at(10,210)}/>
  </div>,[])
  const canvasStyle={position:'fixed',inset:0} as const
  return <>
    {binding==='gpu'
      ?<GpuSurfaceCanvas pointerMode="surfaces" softwareRendering="allow" style={canvasStyle} onReady={()=>setHasCanvas(true)}/>
      :<SurfaceCanvas camera={{ fov: 75 }} pointerMode="surfaces" frameloop="demand" softwareRendering="allow" style={canvasStyle} onCreated={()=>setHasCanvas(true)}/>}
    {hasCanvas&&<div style={{margin:40,width:320}}>
      {binding==='gpu'
        ?<GpuSurface inScene={inScene} exclusive placement="match-dom" pointerRoute="relay" onPresentationChange={present}>{content}</GpuSurface>
        :<Surface.Root inScene={inScene} onPresentationChange={present}><Surface.HTML>{content}</Surface.HTML><Surface.Mesh pointerRoute="relay" onDoubleClick={()=>{probe.meshDoubleClicks++}}/></Surface.Root>}
    </div>}
  </>
}
