// Postcard paper probe — the lab postcard's paper mesh, outline, corner
// response, stamp impulse and native field input across one peel, curl, type,
// stamp and landing sequence, with that sequence encoded as postcard.mp4 on request.
//
// The law: the sequence records on the platform recorder (BeginFrame control on
// Linux, a screencast with a page clock strip on macOS) and counts a page frame
// only when the clock strip names it. A recording that skips a page frame from
// the click to the landing is refused and made again, up to RECORD_ATTEMPTS
// times, and then the probe fails (instruments/recordPageFrames.mjs). Each video
// frame lasts as long as the page clock says before the next page frame, never
// the difference of two screencast timestamps: hosted Linux image timestamps ran
// 80+ ms ahead of their page frames (2026-12-01), and a skipped page frame went
// unseen.
//
// The checks read the page's own canvases and geometry, so no region of a
// recorded image is measured. The clock strip draws in the top left corner of
// every recorded image, the video's too. A flat control (PAPER_FLAT=1) must stay
// planar, with the straight-edged outline.
//
// recordPageFrames.mjs owns the recording and its coverage; this probe owns the
// sequence, its assertions and the encoding. The recorder always launches
// headless; TEST_DPR sets the density (chromeViewport.mjs).
//
//   PAPER_RECORD=1  records the sequence and encodes it with ffmpeg; the lighting draw timing is skipped
//   PAPER_OUTPUT  evidence folder
//   PAPER_FLAT=1  the flat-geometry control
//   PAPER_VIEWPORT_WIDTH  viewport width in CSS px (1200)
//   MUNARI_BACKEND=webgl2  runs the lighting on WebGL2 instead of WebGPU
//   POSTCARD_PAPER_FAULT=drop-frame  with PAPER_RECORD=1, records no image of one page frame, which must fail the probe
import assert from 'node:assert/strict'
import {applySourcePatches} from '../sourcePatches.mjs'
import {paperRunPatches} from './sourcePatches.mjs'
import {mkdir,writeFile} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'vite'
import {setChromeViewport} from '../chromeViewport.mjs'
import {observeLightingDraw,measureLightingDraw} from '../light/gpu.mjs'
import {installPaperReader,installPostcardCapture,observePostcardRenderer,paperMetrics,controlPoint,silhouetteMetrics} from './metrics.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { recordPageFrames, recordWithRetries } from '../recordPageFrames.mjs'

const output=path.resolve(process.env.PAPER_OUTPUT??path.join(tmpdir(),'munari-paper'))
await mkdir(output,{recursive:true})
const flat=process.env.PAPER_FLAT==='1',record=process.env.PAPER_RECORD==='1'
const dropFrame=process.env.POSTCARD_PAPER_FAULT==='drop-frame'
if(dropFrame&&!record)throw new Error('POSTCARD_PAPER_FAULT=drop-frame needs PAPER_RECORD=1: nothing is recorded without it')
// Page frames recorded after the landing check.
const FRAMES_AFTER=4
// The video's last frame has no page frame after it.
const LAST_FRAME_SECONDS=1/60
const MIN_FRAME_SECONDS=1/240
const observer={name:'paper-observer',enforce:'pre',transform(code,id){
  code=observeLightingDraw(code,id)
  code=observePostcardRenderer(code,id)
  return applySourcePatches(paperRunPatches,id,code,{flat})??code
}}
const server=await createServer({root:path.resolve(import.meta.dirname,'../../apps/lab'),plugins:[observer],cacheDir:path.join(output,'.vite'),logLevel:'warn',server:{host:'127.0.0.1',port:0}})
await server.listen()
const recorder=platformRecorder()
const browser=await recorder.launch([...WEBGPU_CHROME_ARGS,'--enable-features=CanvasDrawElement','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding'])

// Runs in the page: serialized, so it reads no module scope. Names the page
// time of the frame each image shows.
function createClockScorer(){
  return {
    inspect(_image,frame){return frame.pageFrame===null?null:{time:window.__screencastClock.timeOf(frame.pageFrame)}},
    summarize(){return null},
  }
}

let errors=[],results={flat}
async function openSequence(page){
  page.on('pageerror',error=>errors.push(String(error)))
  await setChromeViewport(page,{width:Number(process.env.PAPER_VIEWPORT_WIDTH??1200),height:900})
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'no-preference'}])
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?scene=postcard&framed`,{waitUntil:'load'})
  await page.waitForSelector('.postcard-hero-holder [data-api-live] input')
  await page.waitForFunction(()=>document.querySelector('.light-page')?.dataset.pageReady==='true')
  await page.evaluate(()=>document.fonts.ready)
  await installPaperReader(page)
  await installPostcardCapture(page)
  results.backend=await page.evaluate(()=>window.__lightRenderer.backend.isWebGPUBackend===true?'webgpu':'webgl2')
  assert.equal(results.backend,process.env.MUNARI_BACKEND==='webgl2'?'webgl2':'webgpu','The lighting must run on the requested backend')
  await page.waitForFunction(()=>window.__paperLight?.values.paperReady.value===1)
  await page.evaluate(()=>{
    const holder=document.querySelector('.postcard-hero-holder')
    document.querySelector('.light-page').scrollTop+=holder.getBoundingClientRect().top-220
    window.__originalPaperInput=holder.querySelector('[data-api-live] input')
  })
  await page.screenshot({path:path.join(output,'native.png')})
}
async function runSequence(page){
  await page.click('.postcard-hero-row button')
  await page.waitForFunction(()=>window.__readPaper()?.kind==='scene'&&window.__readPaper().paper.height>18&&window.__readPaper().paper.height<48)
  await page.screenshot({path:path.join(output,'peel.png')})
  await page.waitForFunction(()=>window.__readPaper()?.kind==='scene'&&window.__readPaper().paper.height===52)
  if(!record)results.performance=await measureLightingDraw(page)
  results.geometry=await paperMetrics(page)
  results.silhouette=await silhouetteMetrics(page)
  await page.screenshot({path:path.join(output,'floating.png')})
  assert.equal(results.geometry.mapsReady,1)
  if(flat){assert.ok(results.geometry.maxBend<.1);assert.ok(results.silhouette.nonQuadArea<100)}
  else{assert.ok(results.geometry.maxBend>25,'The paper must visibly bend beyond a rigid plane');assert.ok(results.silhouette.nonQuadArea>100,'The rendered outline must depart from a transformed quad');assert.ok(results.geometry.backArea>100,'The rolled corner must reveal its reverse side');assert.ok(results.silhouette.backStockArea/results.silhouette.opaqueArea>.003,'The visible reverse must show unprinted stock')}
  const corner=await page.evaluate(()=>window.__paperPoint(window.__readPaper().paper,.98,.02))
  await page.mouse.move(corner.x,corner.y,{steps:12})
  await page.waitForFunction(()=>window.__paperContact.quiet<.1&&window.__paperContact.edgeA>.45&&window.__paperShape.curlA>2.45)
  await page.screenshot({path:path.join(output,'curl.png')})
  results.curled=await paperMetrics(page)
  const input=await controlPoint(page,'input')
  await page.mouse.click(input.x,input.y)
  await page.waitForFunction(()=>document.activeElement===window.__originalPaperInput)
  await page.keyboard.type('Paper still works')
  await page.mouse.move(1100,800)
  await page.waitForFunction(()=>window.__paperShape.curlA<.5&&window.__paperShape.curlB<.5)
  await page.screenshot({path:path.join(output,'typing.png')})
  const stamp=await controlPoint(page,'button')
  // Observe the short pulse in the frame callback, even if CDP resumes after its peak.
  await page.evaluate(()=>{window.__paperRipplePeak=0})
  await page.mouse.click(stamp.x,stamp.y)
  await page.waitForFunction(()=>document.querySelectorAll('[data-api-live] .postcard-postmark').length===1)
  await page.waitForFunction(()=>window.__paperRipplePeak>.2)
  results.stampRipple=await page.evaluate(()=>window.__paperRipplePeak)
  await page.screenshot({path:path.join(output,'stamp.png')})
  await page.click('.postcard-hero-row button')
  await page.waitForFunction(()=>document.querySelector('.postcard-hero-row .postcard-status').dataset.gl==='false')
  await page.screenshot({path:path.join(output,'landed.png')})
  assert.equal(await page.evaluate(()=>document.querySelector('.postcard-hero-holder [data-api-live] input')===window.__originalPaperInput&&window.__originalPaperInput.value==='Paper still works'),true)
}
async function sequenceOnce(){
  errors=[];results={flat}
  const opened=await recorder.openPage(browser)
  try{
    await openSequence(opened.page)
    if(!record){await runSequence(opened.page);return null}
    return await recordPageFrames(opened,{framesAfter:FRAMES_AFTER,dropMiddlePageFrame:dropFrame,pageErrors:errors,drive:()=>runSequence(opened.page),scorerFor:()=>({context:{},createScorer:createClockScorer})})
  }finally{await opened.close()}
}

// One image of each page frame the sequence covers, with the page time it shows.
function videoFrames(recording){
  const shown=[]
  for(const row of recording.rows){
    if(row.pageFrame===shown.at(-1)?.pageFrame)continue
    assert.ok(shown.length===0||row.pageFrame>shown.at(-1).pageFrame,'The recorded page frames must advance')
    assert.ok(Number.isFinite(row.value?.time),`Page frame ${row.pageFrame} has no page time`)
    shown.push({index:row.index,pageFrame:row.pageFrame,time:row.value.time})
  }
  assert.ok(shown.length>1,'A recording needs a sequence of advancing page frames')
  return shown
}

try{
  const {value:recording,refusals}=await recordWithRetries('postcard-paper',sequenceOnce)
  if(recording){
    const shown=videoFrames(recording)
    const lines=['ffconcat version 1.0']
    for(let i=0;i<shown.length;i++){
      const name=`frame-${String(i).padStart(4,'0')}.png`
      await writeFile(path.join(output,name),Buffer.from(recording.capture.frames.find(frame=>frame.index===shown[i].index).data,'base64'))
      const seconds=i+1<shown.length?(shown[i+1].time-shown[i].time)/1000:LAST_FRAME_SECONDS
      lines.push(`file '${name}'`,'option framerate 1000',`duration ${Math.max(MIN_FRAME_SECONDS,seconds)}`)
    }
    await writeFile(path.join(output,'frames.ffconcat'),lines.join('\n'))
    const movie=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i',path.join(output,'frames.ffconcat'),'-vf','fps=60,scale=1200:-2','-c:v','libx264','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart',path.join(output,'postcard.mp4')],{encoding:'utf8'})
    if(movie.status!==0)throw new Error(`Video encoding failed: ${movie.stderr}`)
    results.frames=shown.length
    results.pageFrames=[recording.startFrame,recording.endFrame]
    results.refusedRecordings=refusals
  }
  results.errors=errors
  assert.deepEqual(errors,[])
  await writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2))
  console.log(JSON.stringify(results))
}catch(error){await writeFile(path.join(output,'failure.json'),JSON.stringify({results,errors,error:String(error)},null,2));throw error}
finally{await browser.close();await server.close()}
