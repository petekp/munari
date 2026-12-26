// A render correction sharpens the image without changing a scene's trajectory.
import { expect, it } from 'vitest'
import { Group, Mesh, OrthographicCamera, PlaneGeometry, Scene, Vector3 } from 'three'
import { createSurfaceRasterAlignment, storeFitsDensity } from './surfaceRasterAlignment'
function fixture(){
 const scene=new Scene(),mesh=new Mesh(new PlaneGeometry(100,50)),child=new Group()
 child.position.x=10;mesh.add(child);mesh.position.set(200.25,300.25,0);scene.add(mesh);scene.updateMatrixWorld()
 const camera=new OrthographicCamera(0,1000,1000,0,0.1,100);camera.position.z=10;camera.updateMatrixWorld()
 const input={mesh,camera,target:null,viewportWidth:1000,viewportHeight:1000,viewportLeft:0,viewportTop:0,sourceWidth:100,sourceHeight:50,textureWidth:100,textureHeight:50,requestDensity:()=>{},requestSettledDraw:()=>{}}
 return {scene,mesh,child,input}
}
it('corrects only the drawn matrix, keeps children aligned, and restores normal updates',()=>{
 const {scene,mesh,child,input}=fixture(),raster=createSurfaceRasterAlignment()
 const restore=raster.prepare(input)
 expect(restore).not.toBeNull()
 expect(mesh.position.x).toBe(200.25)
 expect(mesh.matrixWorld.elements[12]).toBeCloseTo(200)
 expect(child.matrixWorld.elements[12]).toBeCloseTo(210)
 scene.updateMatrixWorld()
 expect(mesh.matrixWorld.elements[12]).toBeCloseTo(200)
 restore?.();scene.updateMatrixWorld()
 expect(mesh.matrixWorld.elements[12]).toBe(200.25)
})
it('does not quantize a moving pose or stretch an oversupplied image to fake 1:1',()=>{
 const {scene,mesh,input}=fixture(),raster=createSurfaceRasterAlignment()
 raster.prepare(input)?.()
 mesh.position.x+=0.1;scene.updateMatrixWorld()
 expect(raster.prepare(input)).toBeNull()
 expect(mesh.matrixWorld.elements[12]).toBeCloseTo(200.35)
 expect(raster.prepare({...input,textureWidth:200,textureHeight:100})).toBeNull()
})
it('aligns a store of the nearest whole row, and asks for no other',()=>{
 const {scene,mesh,input}=fixture()
 mesh.scale.set(3,642.55/50,1);scene.updateMatrixWorld()
 expect(createSurfaceRasterAlignment().prepare({...input,sourceHeight:214.17,textureWidth:300,textureHeight:643})).not.toBeNull()
 expect(storeFitsDensity([3,3],[3,642.55/214.17],[100,214.17])).toBe(true)
 expect(storeFitsDensity([1,1],[3,3],[100,214.17])).toBe(false)
})
it('keeps a store cut from a box rounded to a whole CSS pixel at device scale 3',()=>{
 const {scene,mesh,input}=fixture()
 mesh.scale.set(3,640.98/50,1);scene.updateMatrixWorld()
 expect(createSurfaceRasterAlignment().prepare({...input,sourceHeight:214,textureWidth:300,textureHeight:642})).not.toBeNull()
 expect(storeFitsDensity([3,3],[3,640.98/214],[100,214])).toBe(true)
 expect(storeFitsDensity([1,1],[3,3],[100,214])).toBe(false)
})
it('asks for another draw after a move, and for none once the Surface is still',()=>{
 const {scene,mesh,input}=fixture(),raster=createSurfaceRasterAlignment()
 let asked=0
 const draw=()=>{raster.prepare({...input,requestSettledDraw:()=>{asked++}})?.();scene.updateMatrixWorld()}
 draw();draw()
 expect(asked).toBe(0)
 mesh.position.x+=0.02;scene.updateMatrixWorld()
 draw()
 expect(asked).toBe(1)
 draw();draw()
 expect(asked).toBe(1)
})
it('declines a planar geometry whose UV mapping was warped',()=>{
 const {mesh,input}=fixture(),uv=mesh.geometry.getAttribute('uv')
 uv.setX(0,0.25);uv.needsUpdate=true
 expect(createSurfaceRasterAlignment().prepare(input)).toBeNull()
})

it('rechecks replaced attributes whose version restarts at zero',()=>{
 const {scene,mesh,input}=fixture(),raster=createSurfaceRasterAlignment()
 raster.prepare(input)?.();scene.updateMatrixWorld()
 const uv=mesh.geometry.getAttribute('uv').clone()
 uv.setX(0,.25);mesh.geometry.setAttribute('uv',uv)
 expect(raster.prepare(input)).toBeNull()
})

it('matches both axes when a source is stretched non-uniformly',()=>{
 const {scene,mesh,input}=fixture()
 mesh.scale.set(1.2,.85,1);scene.updateMatrixWorld()
 const restore=createSurfaceRasterAlignment().prepare({...input,textureWidth:120,textureHeight:43})
 expect(restore).not.toBeNull()
 expect(mesh.scale.toArray()).toEqual([1.2,.85,1])
 const corners=[[-50,-25],[50,25]].map(([x,y])=>new Vector3(x,y,0).applyMatrix4(mesh.matrixWorld).project(input.camera))
 const left=(corners[0]!.x+1)*500,right=(corners[1]!.x+1)*500
 const top=(1-corners[1]!.y)*500,bottom=(1-corners[0]!.y)*500
 expect(left).toBeCloseTo(Math.round(left),8)
 expect(top).toBeCloseTo(Math.round(top),8)
 expect(right-left).toBeCloseTo(120,8)
 expect(bottom-top).toBeCloseTo(43,8)
 restore?.()
})
