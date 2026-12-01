// Handle switch — a Surface switched back to a handle that is already in the
// scene must show its card, and never its page holder, in every frame.
//
// The hazard: disposing the old part's source returns the live node to the
// page holder first (decisions.md #61), and that return clears the holder's
// `visibility`, `inert` and `aria-hidden`. Only the new part's PageBinding
// hides the holder again, from a passive effect. If a frame were composited
// between the two, the holder would show over the scene.
//
// The new source cannot paint before the next frame, so that frame samples the
// picture the disposed source left (decisions.md #28). Without it the card was
// blank for one page frame: 6 of 6 recordings, both engines, 2026-12-01.
//
// The fixture's holder wears a magenta outline that no capture carries, so a
// recorded image shows the holder exactly when it shows magenta. Each run first
// shows the holder for one page frame and requires the recording to catch it,
// which proves the recording can see the shortest fault it judges.
//
// Limits: one switch per attempt, on an idle page, at the probe's viewport. A
// recording that skips a page frame is retried, never judged.
import {createScreencastRecorder,scoreScreencast} from '../screencastRecording.ts'
import {IncompleteScreencastError,requirePageFrameSpan} from '../screencastCoverage.ts'
import {pause} from './pageSteps.mjs'

// Page frames judged after a switch: a passive effect deferred by a scheduler
// task lands within one or two frames, and a lift takes about ten.
const OBSERVED_FRAMES=30
const ATTEMPTS=3
const captureOptions={format:'jpeg',quality:100,everyNthFrame:1,maxWidth:960,maxHeight:700}
// The outline ring is about 7,800 px. A shown holder paints all of it, and a
// hidden one none; JPEG noise on the grey page and white card reads as zero.
const HOLDER_SHOWN_PX=500
// The white card fills 98.6% of the slot in the scene and on the page.
const CARD_SHOWN_SHARE=0.5

// Runs in the page, so it reads nothing from module scope.
export function createHolderScorer(_reference,{ring,slot}){
  return {
    inspect(image){
      const sx=image.width/innerWidth,sy=image.height/innerHeight
      const box=r=>({x:Math.round(r.x*sx),y:Math.round(r.y*sy),w:Math.round(r.width*sx),h:Math.round(r.height*sy)})
      const outer=box(ring.outer),inner=box(ring.inner)
      const ringPixels=image.ctx.getImageData(outer.x,outer.y,outer.w,outer.h).data
      let magenta=0
      for(let y=0;y<outer.h;y++)for(let x=0;x<outer.w;x++){
        const gx=outer.x+x,gy=outer.y+y
        if(gx>=inner.x&&gx<inner.x+inner.w&&gy>=inner.y&&gy<inner.y+inner.h)continue
        const k=(y*outer.w+x)*4
        if(ringPixels[k]>200&&ringPixels[k+1]<90&&ringPixels[k+2]>200)magenta++
      }
      const card=box(slot),cardPixels=image.ctx.getImageData(card.x,card.y,card.w,card.h).data
      let white=0
      for(let k=0;k<cardPixels.length;k+=4)if(cardPixels[k]>240&&cardPixels[k+1]>240&&cardPixels[k+2]>240)white++
      return {magenta,card:Math.round(1000*white/(cardPixels.length/4))/1000}
    },
    summarize:()=>null,
  }
}

const settled=(page,presentation)=>page.waitForFunction(want=>{const status=window.__apiRegression.status;return status?.presentation===want&&!status.isTransitioning},{},presentation)
const activate=async(page,handle)=>{
  if(await page.evaluate(()=>window.__apiRegression.activeHandle)!==handle)await page.evaluate(()=>window.__apiRegression.swap())
  await page.waitForFunction(want=>window.__apiRegression.activeHandle===want,{},handle)
  await settled(page,'scene')
  await pause(page,300)
}

// Records from before `act` until OBSERVED_FRAMES page frames after it.
async function record(page,recorder,geometry,act){
  await recorder.start()
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const startFrame=await act()
  const endFrame=startFrame+OBSERVED_FRAMES
  const capture=await recorder.stop({throughPageFrame:endFrame,timeoutMs:5000})
  const scored=await scoreScreencast(page,capture,{context:geometry,createScorer:createHolderScorer})
  const rows=scored.rows.map(row=>({pageFrame:row.pageFrame,...row.value}))
  try{requirePageFrameSpan(rows.map(row=>row.pageFrame),startFrame,endFrame)}
  catch(error){if(error instanceof IncompleteScreencastError)return {unverified:error.message};throw error}
  const judged=rows.filter(row=>row.pageFrame>=startFrame&&row.pageFrame<=endFrame)
  return {
    images:judged.length,
    holderImages:judged.filter(row=>row.magenta>HOLDER_SHOWN_PX).length,
    maxMagenta:Math.max(...judged.map(row=>row.magenta)),
    minCard:Math.min(...judged.map(row=>row.card)),
    blankCardImages:judged.filter(row=>row.card<CARD_SHOWN_SHARE).map(row=>row.pageFrame-startFrame),
    rows:judged,
  }
}

async function verified(label,attempt){
  for(let tries=1;tries<=ATTEMPTS;tries++){
    const result=await attempt()
    if(!result.unverified)return {...result,tries}
    console.warn(`handle-switch: ${label} recording ${tries}/${ATTEMPTS} unverified: ${result.unverified}`)
  }
  throw new Error(`handle-switch: no ${label} recording showed every page frame in ${ATTEMPTS} attempts`)
}

export async function handleSwitchCase(page){
  await page.waitForFunction(()=>window.__apiRegression.status?.presentation==='page')
  await page.evaluate(()=>window.__apiRegression.request(true))
  await settled(page,'scene')
  await activate(page,'b')
  const geometry=await page.evaluate(()=>{
    const r=document.querySelector('.switch-holder').getBoundingClientRect()
    const grow=d=>({x:r.x-d,y:r.y-d,width:r.width+2*d,height:r.height+2*d})
    return {slot:grow(-4),ring:{outer:grow(14),inner:grow(6)}}
  })
  const recorder=await createScreencastRecorder(page,captureOptions)
  try{
    const control=await verified('control',async()=>{
      await activate(page,'b')
      return record(page,recorder,geometry,()=>page.evaluate(()=>{
        const holder=document.querySelector('.switch-holder')
        // Shown in the frame of the first callback, hidden in the next one.
        requestAnimationFrame(()=>{holder.style.visibility='';requestAnimationFrame(()=>{holder.style.visibility='hidden'})})
        return window.__screencastClock.current()
      }))
    })
    if(control.holderImages===0)throw new Error(`handle-switch: a recording of every page frame missed the one-frame holder control: ${JSON.stringify(control.rows)}`)
    const switched=await verified('switch',async()=>{
      await activate(page,'b')
      const result=await record(page,recorder,geometry,()=>page.evaluate(()=>{
        window.__apiRegression.swap()
        return window.__screencastClock.current()
      }))
      if(!result.unverified){
        const status=await page.evaluate(()=>({active:window.__apiRegression.activeHandle,...window.__apiRegression.status}))
        if(status.active!=='a'||status.presentation!=='scene'||status.isTransitioning)throw new Error(`handle-switch: the switch back did not stay in the scene: ${JSON.stringify(status)}`)
      }
      return result
    })
    if(switched.holderImages>0)throw new Error(`handle-switch: the page holder showed in ${switched.holderImages} image(s) after switching to a handle in the scene: ${JSON.stringify(switched.rows)}`)
    if(switched.blankCardImages.length>0)throw new Error(`handle-switch: the card was blank ${switched.blankCardImages.join(', ')} page frame(s) after switching to a handle in the scene: ${JSON.stringify(switched.rows)}`)
    return {control:{images:control.images,holderImages:control.holderImages,maxMagenta:control.maxMagenta,tries:control.tries},switch:{images:switched.images,holderImages:0,maxMagenta:switched.maxMagenta,minCard:switched.minCard,tries:switched.tries}}
  }finally{await recorder.dispose()}
}
