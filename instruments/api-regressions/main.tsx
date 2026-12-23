// PR #83 regressions — keyed targets, shared readers, resizing and page preparation.
// Each fixture uses the published API; the runner checks pixels and retained state.
import {createRoot} from 'react-dom/client'
import {memo,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {useFrame,useThree} from '@react-three/fiber'
import {Vector2,type Mesh,type Texture} from 'three'
import {MeshBasicNodeMaterial,type Node} from 'three/webgpu'
import {texture,uv} from 'three/tsl'
import {Surface,SceneSurface,useSurfaceAnchorBox,encodedOutput,SurfaceCanvas,CaptureContent,createPageTarget,useCaptureHandle,useCaptureFrame,useSurfaceHandle,useSurfaceRefresh,useSurfaceStatus,useSurfaceAnchorSet,type CaptureHandle,type PageTarget,type SurfaceAnchorSet,type SurfaceStatus} from '@petepetrash/munari'
import {inspectCapture} from '@petepetrash/munari/advanced'
import {afterEachRender,snapshotCanvas} from '../canvasPixels'
import '@petepetrash/munari/style.css'
import {EngineRefusedContent,SHADOW_IMAGE} from './refusedContentFixture'
import {DisabledControls,type DisabledProbe} from './disabledFixture'
import {DockInSizeContainer} from './dockFixture'
import {PressFocus,type PressFocusProbe} from './pressFocusFixture'
import {PressText,type PressTextProbe} from './pressTextFixture'
import {PressCount,type PressCountProbe} from './pressCountFixture'

type RowId='a'|'b'
interface RegressionProbe {
  errors:string[]
  frames:{a:number;b:number}
  revisions:{a:number|null;b:number|null}
  pixels:{a:number[];b:number[]}
  mounts:{a:number;b:number}
  status:SurfaceStatus|null
  width:number
  anchorSet:SurfaceAnchorSet<'edge'>|null
  anchorMounts:number
  anchorUnmounts:number
  centerPixel:number[]
  setTilt:(value:boolean)=>void
  setTint:(value:boolean)=>void
  setTwin:(value:boolean)=>void
  rig:()=>{transform:string;zIndex:string;visibility:string}|null
  capture:()=>{consumers:number;revision:number|null}
  prepend:()=>void
  reorder:()=>void
  remove:()=>void
  request:(value:boolean)=>void
  swap:()=>void
  setWidth:(value:number)=>void
  releaseHold:()=>void
  setClipHeight:(value:number)=>void
  setAttribute:(value:string)=>void
  editText:()=>void
  captureRefused:()=>Promise<void>
  captures:()=>{painted:number;clipped:number}
  paint:()=>void
  wake:()=>void
  insideClicks:number
  outsideClicks:number
  activeHandle:RowId
  handleStatus:{a:SurfaceStatus|null;b:SurfaceStatus|null}
  disabled:DisabledProbe
  pressFocus:PressFocusProbe
  pressText:PressTextProbe
  pressCount:PressCountProbe
}
const probe:RegressionProbe={captures:()=>({painted:0,clipped:0}),releaseHold:()=>{},errors:[],frames:{a:0,b:0},revisions:{a:null,b:null},pixels:{a:[],b:[]},mounts:{a:0,b:0},status:null,width:200,anchorSet:null,anchorMounts:0,anchorUnmounts:0,centerPixel:[],setTilt:()=>{},setTint:()=>{},setTwin:()=>{},rig:()=>null,capture:()=>({consumers:0,revision:null}),prepend:()=>{},reorder:()=>{},remove:()=>{},request:()=>{},swap:()=>{},setWidth:()=>{},setClipHeight:()=>{},setAttribute:()=>{},editText:()=>{},captureRefused:async()=>{},paint:()=>{},wake:()=>{},insideClicks:0,outsideClicks:0,activeHandle:'a',handleStatus:{a:null,b:null},disabled:{status:null,request:()=>{},heard:[]},pressFocus:{status:null,request:()=>{},heard:[],reset:()=>{}},pressText:{status:null,request:()=>{}},pressCount:{presentation:'page',request:()=>{},heard:[],meshDoubleClicks:0}}
declare global {interface Window {__apiRegression:RegressionProbe}}
window.__apiRegression=probe

const TargetRow=memo(function TargetRow({id,target}:{id:RowId;target:PageTarget}){
  const [count,setCount]=useState(0)
  useEffect(()=>{probe.mounts[id]++},[id])
  return <Surface.Root inScene={false}><Surface.HTML target={target}><button type="button" data-item={id} onClick={()=>setCount(value=>value+1)}>Count {count}</button></Surface.HTML></Surface.Root>
})
function Targets({reordered=false}:{reordered?:boolean}){
  const [targets]=useState(()=>({a:createPageTarget(),b:createPageTarget()}))
  const [items,setItems]=useState<RowId[]>(reordered?['a','b']:['a'])
  probe.prepend=()=>setItems(['b','a']);probe.reorder=()=>setItems(reordered?['b','a']:['a','b']);probe.remove=()=>setItems(['b'])
  return <main><section id="target-a" ref={targets.a.ref}/><section id="target-b" ref={targets.b.ref}/><div id="target-homes">{items.map(id=><TargetRow key={id} id={id} target={targets[id]}/>)}</div></main>
}

function captureMaterial(first:Texture){
  const node=texture(first),material=new MeshBasicNodeMaterial({premultipliedAlpha:true})
  // SAFETY: a texture sample is a vec4; Three's types return a bare Node.
  material.outputNode=encodedOutput(node.sample(uv()) as Node<'vec4'>)
  return {node,material}
}
function CaptureReader({capture,id}:{capture:CaptureHandle;id:RowId}){
  const read=useCaptureFrame(capture),renderer=useThree(state=>state.gl),invalidate=useThree(state=>state.invalidate)
  const mesh=useRef<Mesh>(null),kit=useRef<{node:ReturnType<typeof texture>;material:MeshBasicNodeMaterial}|null>(null),[size]=useState(()=>new Vector2())
  probe.wake=invalidate
  // Read once render() returns: WebGPU cannot read the canvas mid-draw.
  useLayoutEffect(()=>afterEachRender(renderer,()=>{
    renderer.getDrawingBufferSize(size)
    const x=size.x/2+(id==='a'?-110:110)*renderer.getPixelRatio()
    probe.pixels[id]=snapshotCanvas(renderer.domElement)(Math.round(x),Math.round(size.y/2))
  }),[renderer,size,id])
  useFrame(()=>{
    probe.frames[id]++;const frame=read.get();probe.revisions[id]=frame?.revision??null
    if(frame&&mesh.current){
      if(!kit.current){kit.current=captureMaterial(frame.texture);mesh.current.material=kit.current.material;mesh.current.visible=true}
      else if(kit.current.node.value!==frame.texture)kit.current.node.value=frame.texture
    }
  })
  useEffect(()=>()=>{kit.current?.material.dispose();kit.current=null},[])
  return <mesh ref={mesh} visible={false} position={[id==='a'?-110:110,0,0]}><planeGeometry args={[200,100]}/></mesh>
}
function Capture(){
  const capture=useCaptureHandle(),[first,setFirst]=useState(true)
  probe.remove=()=>setFirst(false)
  probe.capture=()=>{const value=inspectCapture(capture);return {consumers:value.consumers,revision:value.frame?.revision??null}}
  // `live` on the CaptureContent below: this case provokes its change from a
  // probe rather than from the user, and a change nobody asked for is followed
  // only when the content is declared live, on every engine (decisions.md #64).
  probe.paint=()=>{const element=document.getElementById('reader-source')!;element.style.background='rgb(20,70,230)';element.textContent='Updated capture'}
  return <><CaptureContent capture={capture} size={[200,100]} live><div id="reader-source" style={{width:200,height:100,background:'rgb(230,20,20)'}}>Shared capture</div></CaptureContent><SurfaceCanvas orthographic softwareRendering="allow" camera={{position:[0,0,1000],zoom:1}} frameloop="demand" style={{height:400}}>{first&&<CaptureReader id="a" capture={capture}/>}<CaptureReader id="b" capture={capture}/></SurfaceCanvas></>
}

const ANCHORS=['edge'] as const
function AnchorRead(){
  const set=useSurfaceAnchorSet(ANCHORS)
  useLayoutEffect(()=>{probe.anchorSet=set},[set])
  return null
}
// A box at a fixed distance from the left edge: a set that pairs its uv with
// another paint's width reads it as moved by that distance times the ratio of
// the two widths, so one 20 px sweep step at 400 px misplaces it by 9 px.
const RESIZE_EDGE_LEFT=180
function Resize(){
  const surface=useSurfaceHandle('resize-regression'),[width,setWidth]=useState(200)
  probe.status=useSurfaceStatus(surface);probe.width=width;probe.setWidth=setWidth
  return <SurfaceCanvas orthographic softwareRendering="allow" camera={{position:[0,0,1000],zoom:1}} frameloop="always" style={{height:400}}><SceneSurface.Root surface={surface}><SceneSurface.HTML size={[width,100]}><div id="resize-source" style={{width,height:100,position:'relative',background:'white'}}><div data-munari-anchor="edge" style={{position:'absolute',left:RESIZE_EDGE_LEFT,top:20,width:10,height:10,background:'red'}}/></div></SceneSurface.HTML><SceneSurface.Mesh placement="manual" geometry={<planeGeometry args={[width,100]}/>}><AnchorRead/></SceneSurface.Mesh></SceneSurface.Root></SurfaceCanvas>
}

// A tilted Surface riding the native route: its host wears the presented pose
// as a matrix3d, so a paint read then reads `unmeasured` (decisions.md #136)
// and the anchored objects must hold still on the last set read flat. A key
// named twice under the tilt reads `invalid` and must clear them.
const TILT_SIZE=[300,100] as const
// ~30°/12°, the pose native-pointer's tilt uses. Manual placement while
// tilted, because match-dom drives the quaternion every frame.
const TILT_ROTATION:[number,number,number]=[-0.21,0.52,0]
const FLAT_ROTATION:[number,number,number]=[0,0,0]
function TiltAnchored(){
  const box=useSurfaceAnchorBox()
  useEffect(()=>{probe.anchorMounts++;return()=>{probe.anchorUnmounts++}},[])
  return <mesh><boxGeometry args={[box?.cssWidth??10,box?.cssHeight??10,4]}/><meshBasicMaterial color="black"/></mesh>
}
function TiltPixels(){
  const renderer=useThree(state=>state.gl),[size]=useState(()=>new Vector2())
  useLayoutEffect(()=>afterEachRender(renderer,()=>{
    renderer.getDrawingBufferSize(size)
    probe.centerPixel=snapshotCanvas(renderer.domElement)(Math.round(size.x/2),Math.round(size.y/2))
  }),[renderer,size])
  return null
}
function AnchorTilt(){
  const surface=useSurfaceHandle('anchor-tilt'),[width,setWidth]=useState<number>(TILT_SIZE[0]),[tilt,setTilt]=useState(false),[tint,setTint]=useState(false),[twin,setTwin]=useState(false)
  probe.status=useSurfaceStatus(surface);probe.width=width;probe.setWidth=setWidth;probe.setTilt=setTilt;probe.setTint=setTint;probe.setTwin=setTwin
  // The twin is a prop change from outside the content, which a Surface that
  // is not `live` follows only on request; a parked host takes no other paint.
  const refresh=useSurfaceRefresh(surface),twinChanged=useRef(false)
  useEffect(()=>{if(twinChanged.current)refresh();twinChanged.current=true},[twin,refresh])
  probe.rig=()=>{const host=document.getElementById('tilt-source')?.closest('canvas');return host?{transform:host.style.transform,zIndex:host.style.zIndex,visibility:host.style.visibility}:null}
  return <><div style={{position:'fixed',left:`calc(50% - ${width/2}px)`,top:`calc(50% - ${TILT_SIZE[1]/2}px)`,width,height:TILT_SIZE[1]}}><Surface.Root surface={surface} inScene><Surface.HTML size={[width,TILT_SIZE[1]]}><div id="tilt-source" style={{width,height:TILT_SIZE[1],position:'relative',background:tint?'rgb(20,70,230)':'white'}}><div data-munari-anchor="edge" style={{position:'absolute',left:RESIZE_EDGE_LEFT,top:20,width:10,height:10,background:'red'}}/>{twin&&<div data-munari-anchor="edge" style={{position:'absolute',left:RESIZE_EDGE_LEFT,top:60,width:10,height:10,background:'red'}}/>}</div></Surface.HTML></Surface.Root></div><SurfaceCanvas pointerMode="surfaces" softwareRendering="allow" frameloop="always" dpr={1} camera={{fov:42,position:[0,0,1000]}} style={{position:'fixed',inset:0}}><TiltPixels/><Surface.Mesh surface={surface} pointerRoute="auto" placement={tilt?'manual':'match-dom'} rotation={tilt?TILT_ROTATION:FLAT_ROTATION} position={[0,0,0]}><Surface.Anchor name="edge"><TiltAnchored/></Surface.Anchor><AnchorRead/></Surface.Mesh></SurfaceCanvas></>
}

function Focus(){
  const a=useSurfaceHandle('focus-a'),b=useSurfaceHandle('focus-b'),[changed,setChanged]=useState(false),[inScene,setInScene]=useState(false),surface=changed?b:a
  probe.status=useSurfaceStatus(surface);probe.request=setInScene;probe.swap=()=>setChanged(true);probe.activeHandle=changed?'b':'a'
  return <><SurfaceCanvas id="focus" pointerMode="surfaces" frameloop="demand" softwareRendering="allow" style={{position:'fixed',inset:0}}/><Surface.Root surface={surface} canvasId="focus" inScene={inScene}><Surface.HTML><form style={{margin:40,width:300,height:150,background:'white'}}><label>Retained field <input id="focus-input" defaultValue="preserved focus"/></label></form></Surface.HTML><Surface.Mesh/></Surface.Root></>
}

// The page holder wears an outline that no capture carries, so any image that
// shows magenta shows the holder: the scene draws only the content inside it.
const HOLDER_MARK={outline:'8px solid rgb(255,0,255)',outlineOffset:6}
function HandleSwitch(){
  const a=useSurfaceHandle('switch-a'),b=useSurfaceHandle('switch-b'),[active,setActive]=useState<RowId>('a'),[inScene,setInScene]=useState(false)
  const surface=active==='a'?a:b
  probe.status=useSurfaceStatus(surface);probe.handleStatus={a:useSurfaceStatus(a),b:useSurfaceStatus(b)};probe.request=setInScene;probe.swap=()=>setActive(value=>value==='a'?'b':'a');probe.activeHandle=active
  return <><SurfaceCanvas id="switch" pointerMode="surfaces" frameloop="demand" softwareRendering="allow" style={{position:'fixed',inset:0}}/><div style={{position:'absolute',left:200,top:120}}><Surface.Root surface={surface} canvasId="switch" inScene={inScene}><Surface.HTML pageClassName="switch-holder" pageStyle={HOLDER_MARK}><div id="switch-content" style={{width:300,height:150,background:'white'}}>Handle switch</div></Surface.HTML><Surface.Mesh/></Surface.Root></div></>
}

function Clipping({nested,rounded,scaled,margin,border,longhand,preserve}:{nested?:boolean;rounded?:boolean;scaled?:boolean;margin?:boolean;border?:boolean;longhand?:boolean;preserve?:boolean}){
  const surface=useSurfaceHandle('clipping-regression'),[inScene,setInScene]=useState(false),[height,setHeight]=useState(180),[held,setHeld]=useState(true)
  probe.status=useSurfaceStatus(surface);probe.request=setInScene;probe.setClipHeight=setHeight;probe.releaseHold=()=>setHeld(false)
  return <><SurfaceCanvas id="clip-canvas" frameloop="demand" pointerMode="surfaces" softwareRendering="allow" style={{position:'fixed',inset:0}}/><div id="clip-outer" style={{position:'relative',overflow:margin?'clip':'hidden',overflowClipMargin:margin?'20px':undefined,margin:40,width:320,height,background:'white',border:border?'8px solid black':undefined,padding:border?8:0,borderRadius:rounded?28:0,transform:scaled?'scale(1.2,0.85)':undefined,scale:longhand?'1.2 0.85':undefined,transformStyle:preserve?'preserve-3d':undefined,transformOrigin:'top left'}}><div id="clip-inner" style={{position:'relative',marginLeft:nested?30:0,width:nested?210:320,height:300,overflow:nested?'hidden':'visible',borderRadius:rounded&&nested?18:0}}><div style={{height:110}}/><Surface.Root surface={surface} canvasId="clip-canvas" inScene={inScene}><Surface.HTML><div id="clipped-source" style={{position:'relative',width:300,height:160,background:'rgb(230,20,20)'}}><button id="clip-inside" type="button" style={{position:'absolute',left:40,top:12}} onClick={()=>probe.insideClicks++}>Inside</button><button id="clip-outside" type="button" style={{position:'absolute',left:30,top:120}} onClick={()=>probe.outsideClicks++}>Outside</button></div></Surface.HTML><Surface.Mesh pointerRoute="auto"/><Surface.HTML part="hold" size={[1,1]}><div style={{width:1,height:1}}/></Surface.HTML>{held?null:<Surface.Mesh part="hold"/>}</Surface.Root></div></div></>
}

function Attribute(){
  const surface=useSurfaceHandle(),[name,setName]=useState('onboarding'),[edits,setEdits]=useState(0)
  probe.status=useSurfaceStatus(surface);probe.setAttribute=setName;probe.editText=()=>setEdits(count=>count+1)
  // A text edit fires no input event, so the probe asks for each capture.
  const refresh=useSurfaceRefresh(surface)
  useEffect(()=>{if(edits)refresh()},[edits,refresh])
  const shadowHost=useRef<HTMLDivElement>(null)
  // A closed shadow tree cannot be written in markup set through innerHTML.
  useLayoutEffect(()=>{
    if(name!=='closed-shadow')return
    const host=shadowHost.current?.querySelector('[data-shadow-host]')
    if(!host)throw new Error('api-regressions: the shadow host did not render')
    host.attachShadow({mode:'closed',clonable:true}).innerHTML=SHADOW_IMAGE
  },[name])
  const html=name==='svg-onresize'?'<svg width="8" height="8" onresize="void 0"></svg>':name==='closed-shadow'?'<div data-shadow-host>Shadow host</div>':name==='onclick'?'<style>.pseudo-image::before{content:"";display:inline-block;width:4px;height:4px;background-image:url(data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==)}</style><span class="pseudo-image"></span><button onclick="void 0">Inline handler</button><img alt="" width="8" height="8" src="data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==" onload="window.__inlineLoads=(window.__inlineLoads||0)+1">':`<div ${name}="hello">Ordinary attribute</div>`
  const markup=useMemo(()=>({__html:html}),[html])
  return <><SurfaceCanvas id="attributes" pointerMode="surfaces" frameloop="demand" softwareRendering="allow" style={{position:'fixed',inset:0}}/><Surface.Root surface={surface} canvasId="attributes" inScene={true}><Surface.HTML><div style={{width:240,height:100}}><div ref={shadowHost} dangerouslySetInnerHTML={markup}/><span>{edits}</span></div></Surface.HTML><Surface.Mesh/></Surface.Root></>
}
// Chrome 153–157's renderer crashes when moveBefore docks two or more capture
// canvases inside an absolutely positioned size container and a font face is
// added in the same task (platform.md #35). On the site, the font faces came
// from the stylesheet the wordmark loads. The library docks with insertBefore,
// and this case fails if a dock goes back to moveBefore.
// These cases change the attribute fixture's markup from the runner.
const ATTRIBUTE_CASES=['attribute','svg-onresize','closed-shadow']
const requestedCase=new URLSearchParams(location.search).get('case')
const scenario=requestedCase!==null&&ATTRIBUTE_CASES.includes(requestedCase)?'attribute':requestedCase
const FIXTURES={
  'targets':()=><Targets/>,
  'reorder':()=><Targets reordered/>,
  'capture':()=><Capture/>,
  'resize':()=><Resize/>,
  'anchor-tilt':()=><AnchorTilt/>,
  'focus':()=><Focus/>,
  'handle-switch':()=><HandleSwitch/>,
  'clip':()=><Clipping/>,
  'clip-dynamic':()=><Clipping/>,
  'prepare-unfocused':()=><Clipping/>,
  'clip-nested':()=><Clipping nested/>,
  'clip-rounded':()=><Clipping rounded/>,
  'clip-scaled':()=><Clipping nested rounded scaled/>,
  'clip-border':()=><Clipping rounded border/>,
  'clip-margin':()=><Clipping margin/>,
  'clip-longhand':()=><Clipping nested rounded longhand/>,
  'clip-preserve':()=><Clipping rounded preserve/>,
  'attribute':()=><Attribute/>,
  'dock-in-size-container':()=><DockInSizeContainer/>,
  'snapdom-refused-content':()=><EngineRefusedContent probe={probe} place="shown"/>,
  'snapdom-refused-hidden':()=><EngineRefusedContent probe={probe} place="hidden"/>,
  'snapdom-refused-offclip':()=><EngineRefusedContent probe={probe} place="offclip"/>,
  'disabled-controls':()=><DisabledControls probe={probe.disabled}/>,
  'press-focus':()=><PressFocus probe={probe.pressFocus}/>,
  'press-text':()=><PressText probe={probe.pressText}/>,
  'press-count':()=><PressCount probe={probe.pressCount} binding="three"/>,
  'press-count-gpu':()=><PressCount probe={probe.pressCount} binding="gpu"/>,
} satisfies Record<string,()=>React.JSX.Element>
const isFixtureName=(name:string|null):name is keyof typeof FIXTURES=>name!==null&&Object.hasOwn(FIXTURES,name)
function Fixture(){
  const fixture=isFixtureName(scenario)?FIXTURES[scenario]:undefined
  if(!fixture)throw new Error('Unknown API regression case')
  return fixture()
}
async function start(){
  if(new URLSearchParams(location.search).get('engine')==='snapdom'){
    const {enableSnapdomCapture}=await import('@petepetrash/munari/snapdom')
    enableSnapdomCapture()
  }
  const root=document.getElementById('root')
  if(!root)throw new Error('api-regressions: the page has no #root')
  createRoot(root,{onUncaughtError:error=>probe.errors.push(String(error))}).render(<Fixture/>)
}
void start()
