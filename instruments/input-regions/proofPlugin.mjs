// Input-region proof plugin — the Vite plugin the probe serves the lab
// through: the source patches, each switched by its REGION_* fault flag, and
// the source appended to two modules so the page can mount the Controls board
// alone and take a fresh full capture to compare against.
//
// Ownership: run.mjs owns the page and the checks; sourcePatches.mjs owns the
// markers.
import {sourcePatchPlugin} from '../sourcePatches.mjs'
import {sourcePatches} from './sourcePatches.mjs'

export function proofPlugin(env){
 const patches=sourcePatchPlugin('region-quality',sourcePatches,()=>({
  gpuCarry:env.REGION_GPU_CARRY==='1',
  storage:env.REGION_STORAGE,
  freezeStyles:env.REGION_FREEZE_STYLES==='1',
  ignoreInputVersion:env.REGION_IGNORE_INPUT_VERSION==='1',
  reuseFailedCache:env.REGION_REUSE_FAILED_CACHE==='1',
  localOrigin:env.REGION_LOCAL_ORIGIN==='1',
  shiftPatch:env.REGION_SHIFT_PATCH==='1',
  freezeBackground:env.REGION_FREEZE_BACKGROUND==='1',
  autoKerning:env.REGION_AUTO_KERNING==='1',
  legacyViewport:env.REGION_LEGACY_VIEWPORT==='1',
  keepCaret:env.REGION_KEEP_CARET==='1',
  keepSelection:env.REGION_KEEP_SELECTION==='1',
 }))
 const appendedSource=[
  ['/apps/lab/src/scenes/controls/Controls.tsx','\nexport function ControlsApp(){return <div className="controls-page"><ControlBoard /></div>}\n'],
  ['/packages/react/src/snapdom.ts','\nimport{openCaptureWrites as regionProofCaptureWrites}from"@munari/core"\nwindow.regionProofFull=async(root,sx,sy)=>{window.regionProofReference=true;const endWrites=regionProofCaptureWrites(root);try{return await rasterize(root,sx,sy,{invalidate:true})}finally{endWrites();window.regionProofReference=false}}\n'],
 ]
 return {
  ...patches,
  transform(source,id){
   const patched=patches.transform(source,id)
   if(patched===null)return null
   const file=id.split('?')[0]
   const appended=appendedSource.find(([suffix])=>file.endsWith(suffix))
   return appended?patched+appended[1]:patched
  },
 }
}
