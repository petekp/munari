// Light display — soft page shadows and crisp paper edges in one multiplier.
// The broad field stays at CSS-pixel density. Paper draws over it at native
// density with multisample coverage, fixing the coarse overlay edge (#51).
//
// The display redraws only when a value it reads has changed. Chrome over
// Metal does not repeat the multisampled paper pass bit for bit (platform.md
// #49): redrawn from identical values every frame, the canvas changed by one
// level on 1 to 43 px for a single frame, 18 to 30 times in each postcard
// load (2026-12-10). A page whose light stood still flickered, and the postcard
// handoff gate failed on it.
import * as THREE from 'three'
import {MeshBasicNodeMaterial,type DirectRenderPipeline,type Node,type TextureNode,type WebGPURenderer} from 'three/webgpu'
import {positionGeometry,texture,vec4} from 'three/tsl'
import {encodedOutput} from '@petepetrash/munari'
import type {DrawPipelineWait} from '@petepetrash/munari/advanced'
import type {LightShadowMaterial,LightShadowValues} from './lightShadowMaterial'
import type {createPaperLighting} from './lightPaperLighting'
import type {LightFlyer} from './lightFlyer'

const scalar=(node:{readonly value:number},into:number[])=>{into.push(node.value)}
const vector=(node:{readonly value:{toArray(array:number[],offset:number):number[]}},into:number[])=>{node.value.toArray(into,into.length)}
// A texture's pixels change under the same object only by a new upload, which bumps its version.
const sampled=(node:TextureNode,into:number[])=>{into.push(node.value.id,node.value.version)}

export function createLightDisplay(renderer:WebGPURenderer,pipeline:DirectRenderPipeline,light:LightShadowMaterial){
  const page=new THREE.RenderTarget(1,1,{depthBuffer:false,minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter})
  const material=new MeshBasicNodeMaterial({depthTest:false,depthWrite:false})
  // Depth 0.5 sits inside both backends' clip range; the copy ignores the camera.
  material.vertexNode=vec4(positionGeometry.xy,.5,1)
  // The light pass drew with clip y negated, so uv() reads it upright. Alpha
  // is 1, so decoding the raw multiplier lands it on the canvas unchanged.
  // SAFETY: a texture sample is a vec4; Three's types return a bare Node.
  material.outputNode=encodedOutput(texture(page.texture) as Node<'vec4'>)
  const geometry=new THREE.PlaneGeometry(2,2),mesh=new THREE.Mesh(geometry,material)
  mesh.frustumCulled=false
  const scene=new THREE.Scene();scene.add(mesh)
  // The copy ignores the camera, but Three updates its projection before drawing.
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1)
  const v=light.values,current:number[]=[]
  // version counts completed draws; copied is the one a copy target last took.
  let shown:number[]=[],redrawn=false,version=0,copied=0
  // One reader per light value: a value added to LightShadowValues without one fails to compile.
  const readers={
    resolution:()=>vector(v.resolution,current),light:()=>vector(v.light,current),lightHeight:()=>scalar(v.lightHeight,current),
    lightRadius:()=>scalar(v.lightRadius,current),inkRect:()=>vector(v.inkRect,current),ink:()=>sampled(v.ink,current),
    inkReady:()=>scalar(v.inkReady,current),glyphScale:()=>scalar(v.glyphScale,current),reliefRect:()=>vector(v.reliefRect,current),
    relief:()=>sampled(v.relief,current),reliefReady:()=>scalar(v.reliefReady,current),flyer:()=>v.flyer.forEach(corner=>vector(corner,current)),
    flyerReady:()=>scalar(v.flyerReady,current),paperShadow:()=>sampled(v.paperShadow,current),paperShadowMatrix:()=>vector(v.paperShadowMatrix,current),
    paperShadowRange:()=>vector(v.paperShadowRange,current),paperReady:()=>scalar(v.paperReady,current),frameOrigin:()=>vector(v.frameOrigin,current),
    selection:()=>v.selection.forEach(rect=>current.push(rect.x,rect.y,rect.z,rect.w)),
    // The same Vector4s as `selection`.
    selectionNode:()=>{},
    selectionCount:()=>scalar(v.selectionCount,current),selectionLift:()=>scalar(v.selectionLift,current),
  } satisfies {readonly [K in keyof LightShadowValues]:()=>void}
  const reads=Object.values(readers)
  return {
    /**
     * One frame: updates the paper pass, then draws through `wait` if a value
     * changed since the last completed draw. True when the canvas holds a
     * completed frame of the current values.
     */
    draw(wait:DrawPipelineWait,source:THREE.Scene,sourceCamera:THREE.Camera,paper:ReturnType<typeof createPaperLighting>,flyer:LightFlyer|null){
      const stale=this.stale(paper?.update(flyer)??false)
      const drew=!stale||wait.draw(()=>this.render(source,sourceCamera,paper))
      if(stale&&drew){shown=current.slice();redrawn=true;version++}
      return drew
    },
    /**
     * Hands `target` the canvas if this frame redrew it and the target `takes`
     * a copy now, else null, so it keeps its last copy. A WebGPU canvas reads
     * back only in the frame that drew it, so a target that lacks the current
     * draw makes the next draw redraw for it. Call it once after each frame's
     * draws, with null when nothing copies. Returns whether the target lacks
     * the current draw; nothing draws again until the caller asks.
     */
    copyInto(target:{update(lamp:HTMLCanvasElement|null):boolean}|null|undefined,takes=true){
      // A target that declines the copy, as the glass does while its page
      // capture is resizing, still lacks this draw.
      if(target&&takes&&target.update(redrawn?renderer.domElement:null)&&redrawn)copied=version
      redrawn=false
      const lacks=Boolean(target)&&copied!==version
      if(lacks)shown=[]
      return lacks
    },
    /** Whether the canvas differs from what these values draw. `paperChanged`: the paper pass rebuilt its sheet or shadow map. */
    stale(paperChanged:boolean){
      current.length=0
      for(const read of reads)read()
      current.push(renderer.getPixelRatio())
      return paperChanged||current.length!==shown.length||current.some((value,index)=>value!==shown[index])
    },
    render(source:THREE.Scene,sourceCamera:THREE.Camera,paper:ReturnType<typeof createPaperLighting>){
      const size=v.resolution.value,target=renderer.getRenderTarget()
      page.setSize(Math.max(1,Math.ceil(size.x)),Math.max(1,Math.ceil(size.y)))
      try{
        renderer.setRenderTarget(page);renderer.render(source,sourceCamera)
        renderer.setRenderTarget(target);pipeline.render(scene,camera)
        paper?.render()
      }finally{renderer.setRenderTarget(target)}
    },
    dispose(){page.dispose();material.dispose();geometry.dispose()},
  }
}
