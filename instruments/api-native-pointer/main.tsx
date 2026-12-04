// One retained form, two differently positioned scene presenters, and real browser input.
import { createRoot } from 'react-dom/client'
import { useRef, useState } from 'react'
import { useThree, type RootState } from '@react-three/fiber'
import { SphereGeometry, type Mesh } from 'three'
import { Surface, SceneSurface, SurfaceCanvas, useSurfaceHandle, useSurfaceStatus } from '@petepetrash/munari'
import { Surface as GpuSurface, SurfaceCanvas as GpuSurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'
import { PaintedFields } from './PaintedFieldsFixture'
import { CanvasPointerFixture } from './CanvasPointerFixture'

const events: { target: string; trusted: boolean; x: number; y: number }[] = []
function Form({swapped}:{swapped:boolean}) {
  const [count, setCount] = useState(0)
  return <form data-form data-swapped={swapped} style={{boxSizing:'border-box',width:320,height:200,padding:20,background:'#dceafb'}} onSubmit={event=>event.preventDefault()}>
    <button data-click="left" style={{width:130,height:48}} onClick={event=>{setCount(value=>value+1);events.push({target:'left',trusted:event.nativeEvent.isTrusted,x:event.clientX,y:event.clientY})}}>Count {count}</button>
    <button data-click="right" style={{width:130,height:48}} onClick={event=>events.push({target:'right',trusted:event.nativeEvent.isTrusted,x:event.clientX,y:event.clientY})}>Right</button>
    <input data-field defaultValue="Retained" style={{display:'block',marginTop:24,width:260,height:32}}/>
  </form>
}
function Presenters({second,disabled}:{second:boolean;disabled:boolean}) {
  const first = useRef<Mesh>(null), other = useRef<Mesh>(null)
  const renderer = useThree()
  Object.assign(window,{__pointerMeshes:{first,other,renderer}})
  return <>
    <Surface.Mesh ref={first} placement="manual" rotation={[0,0.5,0.35]} position={[-200,0,0]} scale={[320,200,1]} pointerRoute="auto" pointerEvents={disabled?'none':'geometry'}/>
    {second&&<Surface.Mesh ref={other} placement="manual" position={[200,40,0]} scale={[320,200,1]} pointerRoute="relay"/>}
  </>
}
function App() {
  const handle=useSurfaceHandle('shared-pointer-source')
  const [inScene,setInScene]=useState(false),[second,setSecond]=useState(false),[disabled,setDisabled]=useState(false),[swapped,setSwapped]=useState(false)
  const status=useSurfaceStatus(handle)
  Object.assign(window,{__pointerProof:{status,events,setInScene,setSecond,setDisabled,setSwapped,replaceGeometry:()=>{
    const mesh=window.__pointerMeshes?.first.current
    if(mesh) { mesh.geometry=new SphereGeometry(0.5); window.__pointerMeshes?.renderer.invalidate() }
  }}})
  return <main style={{padding:30,fontFamily:'system-ui'}}>
    <h1>Shared-source pointer ownership</h1>
    <SurfaceCanvas id="pointer" orthographic softwareRendering="allow" camera={{position:[0,0,1000],zoom:1,near:0.1,far:2000}} frameloop="demand" pointerMode="surfaces" style={{position:'fixed',inset:0,zIndex:4}}>
      <group name="scene-label-aspect" position={[280,250,0]} scale={80}>
        <SceneSurface size={[240,80]}><div data-scene-label style={{width:240,height:80,background:'#cf5f22'}}>Scene label</div></SceneSurface>
      </group>
    </SurfaceCanvas>
    <Surface.Root surface={handle} canvasId="pointer" inScene={inScene}>
      <Surface.HTML key={swapped?'replacement':'original'}><Form swapped={swapped}/></Surface.HTML>
      <Surface.Scene><Presenters second={second} disabled={disabled}/></Surface.Scene>
    </Surface.Root>
  </main>
}
function GpuApp() {
  const [inScene, setInScene] = useState(false)
  const [presentation, setPresentation] = useState<SurfacePresentation>('page')
  const [clicks, setClicks] = useState(0)
  return (
    <main style={{ minHeight: 1300, paddingTop: 420 }}>
      <button type="button" data-gpu-lift onClick={() => setInScene(true)} style={{ position: 'fixed', top: 16, left: 16 }}>
        Lift note
      </button>
      <div data-gpu-pointer-box data-presentation={presentation} style={{ marginLeft: 560, width: 320, height: 240 }}>
        <GpuSurfaceCanvas lighting="none" softwareRendering="allow" style={{ width: '100%', height: '100%' }}>
          <GpuSurface size={[180, 100]} placement="manual" pointerRoute="auto" inScene={inScene} onPresentationChange={setPresentation}>
            <div style={{ position: 'relative', width: 180, height: 100, background: '#dceafb' }}>
              <button
                type="button"
                data-gpu-pointer-button
                style={{ position: 'absolute', top: 46, width: 180, height: 30 }}
                onClick={event => {
                  const { clientX: x, clientY: y, isTrusted: trusted } = event.nativeEvent
                  events.push({ target: 'gpu', trusted, x, y })
                  setClicks(count => count + 1)
                }}
              >Count {clicks}</button>
              <label htmlFor="inset-note" style={{ display: 'block', paddingLeft: 8, lineHeight: '16px' }}>Inset note</label>
              <input
                id="inset-note"
                type="text"
                defaultValue="North bay"
                style={{ display: 'block', marginLeft: 8, width: 156, minHeight: 24, font: '14px monospace' }}
                onKeyDown={event => { if (event.key === 'Escape') setInScene(false) }}
              />
            </div>
          </GpuSurface>
        </GpuSurfaceCanvas>
      </div>
    </main>
  )
}

declare global { interface Window {
  __pointerMeshes?: {first:React.RefObject<Mesh|null>;other:React.RefObject<Mesh|null>;renderer:RootState}
}}
const mount = document.getElementById('root')
if (!mount) throw new Error('Missing pointer fixture root')
const params = new URLSearchParams(location.search)
const gpu = params.has('gpu')
const overlay = params.get('overlay')
if (gpu) Object.assign(window, { __gpuPointerEvents: events })
const app = params.has('painted') ? <PaintedFields params={params} /> : gpu ? <GpuApp /> : <App />
createRoot(mount).render(overlay === null ? app : <CanvasPointerFixture variant={overlay} />)
