// Capture copy cost — how long one copy of a page holds the main thread, and how
// many copies a page takes.
//
// The form's copy is built in one go, so its cost is the whole copy. An element
// copy is built in slices of `SLICE_MS` (elementCopy.ts), and each slice counts
// by itself. The slice limit is one 120 Hz frame and not the slice's own 4 ms: a
// slice ends after the element that passes 4 ms. With a limit of 5 ms the check
// failed 1 run in 4 on the M2, at 5.1 ms, with nothing slow (2026-12-29). The
// `long` page is too large for one slice, so it fails when slicing stops.
//
//   CAPTURE_COST_ONE_SLICE=1  build every element copy in one slice; must fail
import { setChromeViewport } from '../chromeViewport.mjs'
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from '../checkServer.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
const root=path.resolve(import.meta.dirname,'../..')
const output=path.resolve(process.env.API_PROOF_OUTPUT??path.join(tmpdir(),'munari-api/capture-cost'))
await mkdir(output,{recursive:true})
const instrumentation=sourcePatchPlugin('capture-cost-observer',sourcePatches.filter(patch=>patch.probe==='capture-cost'),()=>({oneSlice:process.env.CAPTURE_COST_ONE_SLICE==='1'}))
// One frame at 120 Hz.
const SLICE_LIMIT_MS=8.3
const LONG_PAGE_ELEMENTS=400
const LONG_PAGE_EDITS=8
const formPage=await createServer({root:path.join(root,'instruments/form-page'),cacheDir:path.join(output,'.vite-form'),server:{host:'127.0.0.1',port:0},plugins:[instrumentation],logLevel:'warn'})
const whole=await createServer({configFile:false,root:path.join(root,'instruments/api-composition'),cacheDir:path.join(output,'.vite-whole'),server:{host:'127.0.0.1',port:0},esbuild:{jsx:'automatic'},plugins:[instrumentation],logLevel:'warn'})
await formPage.listen();await whole.listen()
const browser=await launchChrome({defaultViewport:null,executablePath:requireChrome(),headless:process.env.HEADED!=='1',args:CAPTURE_CHROME_ARGS})
const rows=[]
try {
 for(const scenario of ['form','html','body','long']){
  const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(String(error)));await setChromeViewport(page,{width:1280,height:900})
  const base=`http://127.0.0.1:${(scenario==='form'?formPage:whole).httpServer.address().port}`
  await page.goto(base+(scenario==='form'?'/?delayScene':'/whole-page.html'),{waitUntil:'load'})
  await page.waitForFunction(()=>window.__captureCost?.length>0)
  if(scenario==='body'){const htmlSource=await page.evaluate(()=>window.__wholeCapture.record.sample?.sourceId);await page.click('#target-kind');await page.waitForFunction(htmlSource=>window.__wholeCapture.record.kind==='body'&&window.__wholeCapture.record.sample&&window.__wholeCapture.record.sample.sourceId!==htmlSource,{},htmlSource)}
  await page.evaluate(()=>document.fonts.ready)
  if(scenario!=='form')await page.waitForFunction(()=>window.__wholeCapture.record.sample)
  if(scenario==='long'){
   await page.evaluate(count=>{
    const section=document.querySelector('#native-note')?.parentElement
    if(!section)throw new Error('No section to lengthen')
    section.append(...Array.from({length:count},(_,index)=>{const line=document.createElement('p');line.textContent=`Line ${index}`;return line}))
    // A page's own change makes no copy; the user's pointer does.
    section.dispatchEvent(new PointerEvent('pointerover',{bubbles:true}))
   },LONG_PAGE_ELEMENTS)
   await page.waitForFunction(count=>window.__captureCost.some(copy=>copy.kind==='copy'&&copy.nodes>count),{},LONG_PAGE_ELEMENTS)
  }
  if(scenario!=='form')assert.ok(await page.evaluate(()=>window.__captureConsumerRenders>0),'The capture-frame consumer must render before its update cost can be measured')
  await page.evaluate(()=>{window.__captureCost=[];window.consumerRendersBefore=window.__captureConsumerRenders??0;window.costGaps=[];let last=0;const sample=t=>{if(last)window.costGaps.push(t-last);last=t;window.costFrame=requestAnimationFrame(sample)};window.costFrame=requestAnimationFrame(sample)})
  if(scenario==='form'){
   await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,250)))
   assert.equal(await page.evaluate(()=>window.__captureCost.length),0,'A resting page must take no copies')
   await page.focus('[data-api-live] input')
   await page.evaluate(()=>window.__formPage.request(true))
   await page.keyboard.type(' preparation input',{delay:8})
  }else if(scenario==='long'){
   for(let edit=0;edit<LONG_PAGE_EDITS;edit++){
    await page.evaluate(edit=>{window.costCopiesBefore=window.__captureCost.filter(copy=>copy.kind==='copy').length;const section=document.querySelector('#native-note').parentElement;section.dataset.cost=String(edit);section.dispatchEvent(new PointerEvent('pointerover',{bubbles:true}))},edit)
    await page.waitForFunction(()=>window.__captureCost.filter(copy=>copy.kind==='copy').length>window.costCopiesBefore)
   }
  }else{
   await page.evaluate(async()=>{
    const root=document.querySelector('#native-note')?.parentElement??document.querySelector('article')
    if(!root)throw new Error('No representative native source')
    for(let burst=0;burst<24;burst++){
     for(let event=0;event<12;event++){
      root.dataset.cost=String(burst*12+event)
      root.dispatchEvent(new PointerEvent(event%2?'pointerout':'pointerover',{bubbles:true}))
     }
     await new Promise(requestAnimationFrame)
    }
   })
  }
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const row=await page.evaluate(scenario=>{
   cancelAnimationFrame(window.costFrame)
   const copies=window.__captureCost.filter(copy=>copy.kind!=='counters'),sorted=copies.flatMap(copy=>copy.blocks).sort((a,b)=>a-b),gaps=window.costGaps
   const counted=window.__captureCost.filter(copy=>copy.kind==='counters').flatMap(copy=>copy.blocks).sort((a,b)=>a-b)
   return {scenario,consumerRenders:(window.__captureConsumerRenders??0)-window.consumerRendersBefore,copies:copies.length,slices:Math.max(...copies.map(copy=>copy.blocks.length)),nodes:Math.max(...copies.map(copy=>copy.nodes)),p50:sorted[Math.floor(sorted.length*.5)]??0,p95:sorted[Math.floor(sorted.length*.95)]??0,max:sorted.at(-1)??0,counterReads:counted.length,counterP50:counted[Math.floor(counted.length*.5)]??0,counterMax:counted.at(-1)??0,maxFrameGap:Math.max(...gaps)}
  },scenario)
  assert.ok(row.copies>0,JSON.stringify(row))
  // The preparation starts a moment after the typing ends and then waits 1.5 s for the delayed scene; that wait is the idle window.
  if(scenario==='form'){await page.waitForFunction(()=>window.__formPage.status.isTransitioning);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))}
  const idleBefore=await page.evaluate(()=>window.__captureCost.filter(copy=>copy.kind!=='counters').length)
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,250)))
  row.idleCopies=await page.evaluate(before=>window.__captureCost.filter(copy=>copy.kind!=='counters').length-before,idleBefore)
  if(scenario==='form')assert.equal(await page.evaluate(()=>window.__formPage.sceneResolved),false,'The idle window must end before the delayed scene resolves')
  // Decision #42: bounded copies on these measured fixtures, no consumer render per paint.
  assert.ok(row.p95<=(scenario==='form'?5:SLICE_LIMIT_MS)&&row.max<=12,JSON.stringify(row))
  if(scenario==='long')assert.ok(row.slices>1,`The long page must need more than one slice: ${JSON.stringify(row)}`)
  assert.equal(row.idleCopies,0)
  if(scenario!=='form')assert.equal(row.consumerRenders,0)
  if(scenario!=='form')assert.ok(row.copies<=26)
  assert.deepEqual(errors,[])
  rows.push(row);console.log(JSON.stringify(row));await page.close()
 }
 await writeFile(path.join(output,'results.json'),JSON.stringify({rows,browser:await browser.version()},null,2))
}finally{await browser.close();await formPage.close();await whole.close()}
