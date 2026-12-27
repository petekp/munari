// Disabled controls on one card, with a listener on the card and on each control.
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {Surface,SurfaceCanvas,useSurfaceHandle,useSurfaceStatus,type SurfaceStatus} from '@petepetrash/munari'

export interface DisabledProbe {
  status:SurfaceStatus|null
  request:(value:boolean)=>void
  heard:string[]
}

const HEARD=['pointerdown','mousedown','pointerup','mouseup','click'] as const
const at=(left:number,top:number)=>({position:'absolute',left,top,width:120,height:32} as const)

export function DisabledControls({probe}:{probe:DisabledProbe}){
  const surface=useSurfaceHandle('disabled-controls'),[inScene,setInScene]=useState(false)
  probe.status=useSurfaceStatus(surface);probe.request=setInScene
  const card=useRef<HTMLDivElement>(null),domDisabled=useRef<HTMLButtonElement>(null)
  useLayoutEffect(()=>{if(domDisabled.current)domDisabled.current.disabled=true},[])
  useEffect(()=>{
    const root=card.current
    if(!root)throw new Error('api-regressions: the disabled card did not render')
    const listening=new AbortController()
    for(const node of [root,...root.querySelectorAll('button,input')])for(const type of HEARD){
      const name=node===root?'card':node.id
      node.addEventListener(type,()=>probe.heard.push(`${type} ${name}`),{signal:listening.signal})
      if(node===root)node.addEventListener(type,()=>probe.heard.push(`capture ${type} card`),{capture:true,signal:listening.signal})
    }
    return()=>listening.abort()
  },[probe])
  const react=(name:string)=>()=>{probe.heard.push(`React click ${name}`)}
  return <><SurfaceCanvas id="disabled" camera={{fov:75}} pointerMode="surfaces" frameloop="demand" softwareRendering="allow" style={{position:'fixed',inset:0}}/><div style={{margin:40,width:320}}><Surface.Root surface={surface} canvasId="disabled" inScene={inScene}><Surface.HTML><div ref={card} onClick={react('card')} style={{position:'relative',width:320,height:260,background:'white'}}>
    <button id="enabled" type="button" style={at(10,10)} onClick={react('enabled')}>Enabled</button>
    <button id="aria" type="button" aria-disabled="true" style={at(160,10)} onClick={react('aria')}>Aria</button>
    <button id="react-disabled" type="button" disabled style={at(10,60)} onClick={react('react-disabled')}><span id="icon">Icon</span></button>
    <button id="dom-disabled" ref={domDisabled} type="button" style={at(160,60)} onClick={react('dom-disabled')}>DOM</button>
    <input id="checkbox" type="checkbox" disabled style={{position:'absolute',left:10,top:110,width:24,height:24,margin:0}}/>
    <fieldset disabled style={{position:'absolute',left:10,top:150,width:300,height:100,margin:0,padding:0,border:0}}><legend style={{padding:0}}><button id="legend" type="button" style={{width:120,height:32}} onClick={react('legend')}>Legend</button></legend><button id="fieldset" type="button" style={at(0,50)} onClick={react('fieldset')}>Fieldset</button></fieldset>
  </div></Surface.HTML><Surface.Mesh/></Surface.Root></div></>
}
