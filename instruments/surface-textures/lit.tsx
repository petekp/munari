// Lit alpha proof — equal lighting must preserve the source's coverage.
// The lit swatches wear a finish with no body color, so the capture itself
// is lit, under the scene's own ambient light (lighting="none").
import {createRoot} from 'react-dom/client'
import {useEffect,useMemo,useState} from 'react'
import {useThree} from '@react-three/fiber'
import {MeshBasicNodeMaterial} from 'three/webgpu'
import {Discard,Fn,diffuseColor,float} from 'three/tsl'
import {gpuErrors,snapshotCanvas} from '../canvasPixels'
import {SceneSurface,SurfaceCanvas,applyCornerMask,encodedOutput,useSurfaceHandle,useSurfaceNodes,useSurfaceStatus} from '@petepetrash/munari'
import '@petepetrash/munari/style.css'

const statuses:Record<string,string|null>={}
interface LitPixels {
  rows:{id:string;opaque:number[];half:number[];quarter:number[]}[]
  edges:{id:string;solid:number[];edge:number[]}[]
  corner:number[]
  sharedLit:number[]
  sharedUnlit:number[]
  unlitHalf:number[]
  unlitOverlap:number[]
  error:number
}
const cases=[{id:'white',rgb:'255,255,255',emissive:0},{id:'color',rgb:'100,150,220',emissive:0},{id:'glow',rgb:'100,150,220',emissive:0.4}]
// Half-density edge sources force interpolation between opaque and clear texels.
// A 1:1 aligned source can make the same sample fully clear, testing no blend.
// The default material's graph, for the one unlit mesh of a Surface whose
// other meshes wear its finish (surfaceMeshMaterial.ts, useDefaultSurfaceMaterial).
function Unlit() {
  const {map,radiusMask}=useSurfaceNodes()
  const material=useMemo(()=>{
    const created=new MeshBasicNodeMaterial({premultipliedAlpha:true})
    const covered=applyCornerMask(diffuseColor,radiusMask())
    created.colorNode=map
    created.opacityNode=Fn(()=>{Discard(covered.a.lessThan(0.004));return float(1)})()
    created.outputNode=encodedOutput(covered)
    return created
  },[map,radiusMask])
  useEffect(()=>()=>material.dispose(),[material])
  return <primitive object={material} attach="material"/>
}
function Swatch({id,x,y,alpha,rgb,emissive=0,edge=false,changed=false}:{id:string;x:number;y:number;alpha:number;rgb:string;emissive?:number;edge?:boolean;changed?:boolean}) {
  const surface=useSurfaceHandle(id)
  statuses[id]=useSurfaceStatus(surface).presentation
  const shared=id==='white-1'
  const width=shared&&changed?176:128
  const finish=useMemo(()=>({color:null,emissiveIntensity:emissive}),[emissive])
  return <SceneSurface.Root surface={surface} finish={finish}>
    <SceneSurface.HTML size={[width,64]} resolution={edge?0.5:undefined}><div style={{width,height:64,borderRadius:16,background:edge?`linear-gradient(to right,rgba(${rgb},${alpha}) 50%,transparent 50%)`:`rgba(${rgb},${alpha})`}}/></SceneSurface.HTML>
    <SceneSurface.Mesh name={id} placement="manual" position={[x,y,0]} alpha="source" geometry={<planeGeometry args={[128,64]}/>}/>
    {shared&&<>
      <SceneSurface.Mesh placement="manual" position={[-150,170,0]} renderOrder={changed?4:-4} alpha="source" geometry={<planeGeometry args={[128,64]}/>} material={<Unlit/>}/>
      <SceneSurface.Mesh placement="manual" position={[150,170,0]} alpha="source" geometry={<planeGeometry args={[128,64]}/>}/>
    </>}
  </SceneSurface.Root>
}
// The default material at half alpha. Every sample above it is lit or opaque,
// so a default material that premultiplied the capture twice passed them all.
// The red plane overlaps the blue one. Two layers of one color composite the
// same in any space, so the overlap needs two colors to tell the page's
// blending of encoded values from a linear frame target's.
function UnlitHalf({id,rgb,x,z}:{id:string;rgb:string;x:number;z:number}) {
  const surface=useSurfaceHandle(id)
  statuses[id]=useSurfaceStatus(surface).presentation
  return <SceneSurface.Root surface={surface}>
    <SceneSurface.HTML size={[128,64]}><div style={{width:128,height:64,background:`rgba(${rgb},0.5)`}}/></SceneSurface.HTML>
    <SceneSurface.Mesh placement="manual" position={[x,170,z]} alpha="source" geometry={<planeGeometry args={[128,64]}/>}/>
  </SceneSurface.Root>
}
function Observe({update}:{update:()=>void}) {
  const state=useThree()
  const [errors]=useState(()=>gpuErrors(state.gl))
  window.__litProof={statuses,update,read:()=>{
    state.gl.render(state.scene,state.camera)
    const canvas=state.gl.domElement,dpr=state.gl.getPixelRatio(),snapshot=snapshotCanvas(canvas)
    const pixel=(x:number,y=0)=>snapshot(Math.round(canvas.width/2+x*dpr),Math.round(canvas.height/2+y*dpr))
    return {rows:cases.map((entry,index)=>({id:entry.id,opaque:pixel(-150,90-index*90),half:pixel(0,90-index*90),quarter:pixel(150,90-index*90)})),edges:cases.map((entry,index)=>({id:entry.id,solid:pixel(-150+index*150-20,-180),edge:pixel(-150+index*150,-180)})),corner:pixel(-63,121),sharedLit:pixel(150,170),sharedUnlit:pixel(-150,170),unlitHalf:pixel(-48,170),unlitOverlap:pixel(48,170),error:errors()}
  }}
  return null
}
declare global {interface Window {__litProof:{statuses:typeof statuses;update:()=>void;read:()=>LitPixels}}}
function Fixture() {
  const [changed,setChanged]=useState(false)
  const palette=cases.map(entry=>({...entry,rgb:changed?'80,190,120':entry.rgb}))
  return <SurfaceCanvas orthographic frameloop="always" softwareRendering="allow" lighting="none" camera={{position:[0,0,1000],zoom:1}} style={{width:500,height:440}}>
    <ambientLight intensity={Math.PI/4}/>{palette.map((entry,row)=>[1,0.5,0.25].map((alpha,col)=><Swatch key={`${entry.id}-${alpha}`} {...entry} id={`${entry.id}-${alpha}`} x={-150+150*col} y={90-90*row} alpha={alpha} changed={changed}/>))}{palette.map((entry,col)=><Swatch key={`${entry.id}-edge`} {...entry} id={`${entry.id}-edge`} x={-150+150*col} y={-180} alpha={1} edge/>)}<UnlitHalf id="unlit-blue" rgb="0,0,255" x={0} z={0}/><UnlitHalf id="unlit-red" rgb="255,0,0" x={32} z={1}/><Observe update={()=>setChanged(true)}/>
  </SurfaceCanvas>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
