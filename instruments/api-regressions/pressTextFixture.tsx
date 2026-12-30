// Text of each kind a press can select, in one fixed-pitch font, so a character's
// place follows from its index.
import {useEffect,useMemo,useState} from 'react'
import {Surface,SurfaceCanvas,useSurfaceHandle,useSurfaceStatus,type SurfaceStatus} from '@petepetrash/munari'

export interface PressTextProbe {
  status:SurfaceStatus|null
  request:(value:boolean)=>void
}

// Boxes over the text take the press, and the text under them does not.
const BOXES='#boxed::before,#after::after,#half::before{content:"";position:absolute;inset:-3px 0}#half::before{right:auto;width:90px}#covered>i,#picture>img,#drawing>svg{position:absolute;inset:0;width:100%;height:100%}'

const PIXEL='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

const at=(top:number,height:number)=>({position:'absolute',left:10,top,width:300,height,margin:0,boxSizing:'border-box',padding:4,border:'1px solid #888',font:'16px/20px monospace',resize:'none'} as const)

export function PressText({probe}:{probe:PressTextProbe}){
  const surface=useSurfaceHandle('press-text'),[inScene,setInScene]=useState(false)
  probe.status=useSurfaceStatus(surface);probe.request=setInScene
  useEffect(()=>{
    const prevents=new AbortController()
    document.getElementById('prevents')?.addEventListener('mousedown',event=>event.preventDefault(),{signal:prevents.signal})
    return()=>prevents.abort()
  },[])
  const content=useMemo(()=><div id="card" style={{position:'relative',width:320,height:620,background:'white'}}>
    <input id="input" defaultValue="hello wide, world" style={at(10,30)}/>
    <textarea id="area" defaultValue={'alpha beta gamma\ndelta epsilon'} style={at(50,60)}/>
    <p id="text" style={at(120,50)}>plain text <b>that is</b> bold and wraps on here</p>
    <div id="editable" contentEditable suppressContentEditableWarning style={at(180,30)}>editable words here</div>
    <div id="unselectable" style={{...at(220,30),userSelect:'none'}}>not to be selected</div>
    <div id="prevents" style={at(260,30)}>prevents its press</div>
    <div id="away" style={at(300,30)}/>
    <style>{BOXES}</style>
    <label id="boxed" style={at(340,30)}>label under its box</label>
    <div id="after" style={at(380,30)}>words under a last box</div>
    <div id="half" style={at(420,30)}>words half under a box</div>
    <div id="covered" style={at(460,30)}>words under an element<i/></div>
    <button id="button" type="button" style={{...at(500,30),textAlign:'left'}}>words of a button</button>
    <div id="picture" style={at(540,30)}>words under a picture<img alt="" draggable={false} src={PIXEL}/></div>
    <div id="drawing" style={at(580,30)}>words under a drawing<svg><title>a drawing</title><rect width="100%" height="100%" fill="#0002"/></svg></div>
    <span id="ruler" style={{position:'absolute',visibility:'hidden',font:'16px/20px monospace'}}>0123456789</span>
  </div>,[])
  return <><SurfaceCanvas id="press-text" camera={{fov:75}} pointerMode="surfaces" frameloop="demand" softwareRendering="allow" style={{position:'fixed',inset:0}}/><div style={{margin:40,width:320}}><Surface.Root surface={surface} canvasId="press-text" inScene={inScene}><Surface.HTML>{content}</Surface.HTML><Surface.Mesh pointerRoute="relay"/></Surface.Root></div></>
}
