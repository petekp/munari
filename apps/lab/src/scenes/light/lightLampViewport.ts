// Lamp viewport — the visible part of this window, in its own CSS pixels.
// An iframe reports visualViewport.scale=1 while its parent is pinch-zoomed,
// so the crop reads the outermost readable viewport and maps it down through
// each enclosing frame (#52). A frame scaled by a CSS transform, as the
// overview's stage is, maps through that scale too: reading the parent's
// pixels as the frame's own cropped the 720px phone stage, scaled to 390px,
// to its left 390px, cutting "Shaders" to "Shad" (measured 2026-12-15).
import type * as THREE from 'three'
import type {WebGPURenderer} from 'three/webgpu'
import {fitBulbCamera} from './lightBulb'

export interface VisibleViewport {left:number,top:number,right:number,bottom:number,pixelRatio:number}

// A frame element belongs to its parent's realm, so `instanceof HTMLElement`
// from this window rejects it; a structural check accepts it from any realm.
function isFrameBox(element:Element|null):element is HTMLElement{return element!=null&&'offsetWidth' in element}

function enclosingFrames(){
  const frames:HTMLElement[]=[]
  let owner:Window=window
  try{
    for(let frame=owner.frameElement;owner.parent!==owner&&isFrameBox(frame);frame=owner.frameElement){frames.push(frame);owner=owner.parent}
  }catch{
    // Cross-origin hosts do not expose their viewport; use the accessible one.
  }
  return {frames,owner}
}

export function readVisibleViewport():VisibleViewport{
  const {frames,owner}=enclosingFrames(),outer=owner.visualViewport
  let left=outer?.offsetLeft??0,top=outer?.offsetTop??0,scale=outer?.scale??1
  let right=left+(outer?.width??owner.innerWidth),bottom=top+(outer?.height??owner.innerHeight)
  for(const frame of [...frames].reverse()){
    const box=frame.getBoundingClientRect(),frameScale=frame.offsetWidth>0?box.width/frame.offsetWidth:1
    const x=box.left+frame.clientLeft*frameScale,y=box.top+frame.clientTop*frameScale
    left=Math.max(0,(left-x)/frameScale);top=Math.max(0,(top-y)/frameScale)
    right=Math.min(frame.clientWidth,(right-x)/frameScale);bottom=Math.min(frame.clientHeight,(bottom-y)/frameScale)
    scale*=frameScale
  }
  return {left,top,right,bottom,pixelRatio:window.devicePixelRatio*scale}
}

export function lampPixelRatio(){return readVisibleViewport().pixelRatio}

// Visual viewports report pinch zoom and its panning. An enclosing page that
// scrolls an element, as the overview does, moves the frame without either;
// a capturing scroll listener on each enclosing document hears that.
export function watchLampViewport(changed:()=>void){
  const {frames}=enclosingFrames()
  const viewports=[window.visualViewport,...frames.map(frame=>frame.ownerDocument.defaultView?.visualViewport)].filter(viewport=>viewport!=null)
  const documents=frames.map(frame=>frame.ownerDocument)
  const windows=documents.map(document=>document.defaultView).filter(view=>view!=null)
  for(const viewport of viewports){viewport.addEventListener('resize',changed);viewport.addEventListener('scroll',changed)}
  for(const document of documents)document.addEventListener('scroll',changed,{capture:true,passive:true})
  for(const view of windows)view.addEventListener('resize',changed)
  const stop=()=>{
    window.removeEventListener('pagehide',stop)
    for(const viewport of viewports){viewport.removeEventListener('resize',changed);viewport.removeEventListener('scroll',changed)}
    for(const document of documents)document.removeEventListener('scroll',changed,{capture:true})
    for(const view of windows)view.removeEventListener('resize',changed)
  }
  // A removed frame runs no React cleanup, and a listener left on the
  // enclosing page would keep this frame's renderers alive.
  window.addEventListener('pagehide',stop)
  return stop
}

export function createLampViewportUpdater(renderer:WebGPURenderer,camera:THREE.PerspectiveCamera,page:HTMLElement){
  let previous=''
  return()=>{
    const box=page.getBoundingClientRect()
    const width=page.clientWidth,height=page.clientHeight,visible=readVisibleViewport()
    const x=Math.max(0,visible.left-box.left),y=Math.max(0,visible.top-box.top)
    const right=Math.min(width,visible.right-box.left),bottom=Math.min(height,visible.bottom-box.top)
    // Less than a device pixel would size the canvas to 0, which WebGPU rejects.
    const shown=(right-x)*visible.pixelRatio>=1&&(bottom-y)*visible.pixelRatio>=1
    renderer.domElement.style.visibility=shown?'visible':'hidden'
    if(!shown)return
    const key=`${width},${height},${x},${y},${right},${bottom},${visible.pixelRatio}`
    if(key===previous)return
    previous=key
    const viewWidth=right-x,viewHeight=bottom-y
    renderer.setPixelRatio(visible.pixelRatio);renderer.setSize(viewWidth,viewHeight,false)
    Object.assign(renderer.domElement.style,{position:'absolute',left:`${x}px`,top:`${y}px`,width:`${viewWidth}px`,height:`${viewHeight}px`})
    fitBulbCamera(camera,width,height)
    camera.setViewOffset(width,height,x,y,viewWidth,viewHeight)
  }
}
