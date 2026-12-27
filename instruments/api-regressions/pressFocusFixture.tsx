// One control of each kind a press treats differently, on one card.
import {useEffect,useMemo,useRef,useState} from 'react'
import {Surface,SurfaceCanvas,useSurfaceHandle,useSurfaceStatus,type SurfaceStatus} from '@petepetrash/munari'

export interface PressFocusProbe {
  status:SurfaceStatus|null
  request:(value:boolean)=>void
  heard:string[]
  reset:()=>void
}

const HEARD=['pointerdown','mousedown','focus','blur','pointerup','mouseup','click','change'] as const
const at=(index:number)=>({position:'absolute',left:10+(index%2)*160,top:10+Math.floor(index/2)*40,width:140,height:30,margin:0,boxSizing:'border-box'} as const)
const named=(node:EventTarget|null)=>node instanceof Element?node.id||node.localName:'none'
const element=(id:string)=>{const node=document.getElementById(id);if(!node)throw new Error(`api-regressions: #${id} did not render`);return node}

export function PressFocus({probe}:{probe:PressFocusProbe}){
  const surface=useSurfaceHandle('press-focus'),[inScene,setInScene]=useState(false)
  probe.status=useSurfaceStatus(surface);probe.request=setInScene
  const card=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const listening=new AbortController(),signal=listening.signal
    const on=(id:string,type:string,run:(event:Event)=>void)=>element(id).addEventListener(type,run,{signal})
    for(const type of HEARD)document.addEventListener(type,event=>{
      if(!(event.target instanceof Node)||!card.current?.contains(event.target))return
      // In the scene, a trusted pointer event on the card is not the relay's.
      if(probe.status?.presentation==='scene'&&event.isTrusted&&type!=='focus'&&type!=='blur')return
      probe.heard.push(`${type} ${named(event.target)} [${named(document.activeElement)}]`)
    },{capture:true,signal})
    on('toolbar','mousedown',event=>event.preventDefault())
    on('pointer-toolbar','pointerdown',event=>event.preventDefault())
    on('moves-down','mousedown',()=>element('other').focus())
    on('moves-click','click',()=>element('other').focus())
    // After the press's own focus, and before the release.
    on('label-stops','click',event=>event.stopPropagation())
    on('readonly-select','mousedown',event=>event.preventDefault())
    on('disables','mousedown',event=>setTimeout(()=>{if(event.target instanceof HTMLButtonElement)event.target.disabled=true}))
    probe.reset=()=>{
      const prior=element('prior')
      if(!(prior instanceof HTMLInputElement))throw new Error('api-regressions: #prior is not a field')
      const disables=element('disables')
      if(disables instanceof HTMLButtonElement)disables.disabled=false
      getSelection()?.removeAllRanges()
      prior.focus();prior.setSelectionRange(0,0)
      probe.heard.length=0
    }
    return()=>listening.abort()
  },[probe])
  // One element for every render. React writes a textarea's defaultValue on
  // every render, Chrome then replaces its text node, and a press that spans
  // that gets no click.
  const content=useMemo(()=><div ref={card} id="card" style={{position:'relative',width:320,height:570,background:'white'}}>
    <input id="prior" style={at(0)}/>
    <input id="other" style={at(1)}/>
    <input id="text" defaultValue="hello" style={at(2)}/>
    <textarea id="area" defaultValue="hello" style={at(3)}/>
    <button id="button" type="button" style={at(4)}>Button</button>
    <button id="toolbar" type="button" style={at(5)}>Toolbar</button>
    <button id="pointer-toolbar" type="button" style={at(6)}>Pointer</button>
    <button id="disables" type="button" style={at(7)}>Disables</button>
    <label id="label-for" htmlFor="for-control" style={at(8)}>Label for</label>
    <input id="for-control" style={at(9)}/>
    <label id="label-around" style={at(10)}>Around <input id="around-control" style={{width:40}}/></label>
    <label id="label-disabled" htmlFor="disabled-control" style={at(11)}>Disabled</label>
    <input id="disabled-control" disabled style={at(12)}/>
    <div id="tabbox" tabIndex={0} style={at(13)}>Tab box</div>
    <div id="plain" style={at(14)}>Plain text</div>
    <div id="editable" contentEditable suppressContentEditableWarning style={at(15)}>Editable</div>
    <button id="moves-down" type="button" style={at(16)}>Moves down</button>
    <button id="moves-click" type="button" style={at(17)}>Moves click</button>
    <select id="select" style={at(18)}><option>one</option><option>two</option></select>
    <select id="readonly-select" style={at(19)}><option>one</option><option>two</option></select>
    <label id="label-stops" htmlFor="stops-control" style={at(20)}>Stops</label>
    <input id="stops-control" style={at(21)}/>
    <label id="label-holds" htmlFor="holds-control" style={at(22)}>Holds <button id="held-off" type="button" disabled>?</button></label>
    <input id="holds-control" style={at(23)}/>
    <label id="label-tab" htmlFor="tab-control" tabIndex={0} style={at(24)}>Focusable</label>
    <input id="tab-control" style={at(25)}/>
  </div>,[])
  return <><SurfaceCanvas id="press-focus" camera={{fov:75}} pointerMode="surfaces" frameloop="demand" softwareRendering="allow" style={{position:'fixed',inset:0}}/><div style={{margin:40,width:320}}><Surface.Root surface={surface} canvasId="press-focus" inScene={inScene}><Surface.HTML>{content}</Surface.HTML><Surface.Mesh pointerRoute="relay"/></Surface.Root></div></>
}
