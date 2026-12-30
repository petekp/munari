// A SceneSurface source made from an element built outside React, which the
// source adopts in place of children.
import {useLayoutEffect,useState} from 'react'
import {useThree} from '@react-three/fiber'
import {Vector2} from 'three'
import {SceneSurface,SurfaceCanvas,useSurfaceHandle,useSurfaceStatus,type SurfaceStatus} from '@petepetrash/munari'
import {afterEachRender,snapshotCanvas} from '../canvasPixels'

export interface ElementSourceProbe{
  status:SurfaceStatus|null
  centerPixel:number[]
}

function CenterPixel({probe}:{probe:ElementSourceProbe}){
  const renderer=useThree(state=>state.gl),[size]=useState(()=>new Vector2())
  useLayoutEffect(()=>afterEachRender(renderer,()=>{
    renderer.getDrawingBufferSize(size)
    probe.centerPixel=snapshotCanvas(renderer.domElement)(Math.round(size.x/2),Math.round(size.y/2))
  }),[probe,renderer,size])
  return null
}

export function ElementSource({probe}:{probe:ElementSourceProbe}){
  const surface=useSurfaceHandle('element-source')
  const [element]=useState(()=>{
    const node=document.createElement('div')
    node.id='element-source-content'
    node.style.cssText='width:300px;height:150px;background:rgb(20,70,230)'
    return node
  })
  probe.status=useSurfaceStatus(surface)
  return <SurfaceCanvas softwareRendering="allow" frameloop="always" dpr={1} camera={{position:[0,0,1000]}} style={{position:'fixed',inset:0}}><CenterPixel probe={probe}/><SceneSurface.Root surface={surface}><SceneSurface.HTML element={element} size={[300,150]}/><SceneSurface.Mesh placement="manual" geometry={<planeGeometry args={[300,150]}/>}/></SceneSurface.Root></SurfaceCanvas>
}
