import { setChromeViewport } from '../chromeViewport.mjs'
// Measure real copy functions in the served module without adding profiling hooks to the package.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'vite'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
const root=path.resolve(import.meta.dirname,'../..')
const output=path.resolve(process.env.API_PROOF_OUTPUT??path.join(tmpdir(),'munari-api/capture-cost'))
await mkdir(output,{recursive:true})
const patches=sourcePatchPlugin('capture-cost-observer',sourcePatches.filter(patch=>patch.probe==='capture-cost'))
// An element copy builds in slices across frames; what blocks a frame is one slice, so each slice is a measured copy.
const measuredCopies={'/elementCopy.ts':'buildElementCopy','/surfacePageSnapshot.ts':'snapshotPageContent','/copyCounterBalance.ts':'copyCounterSteps'}
const instrumentation={...patches,transform(source,id){
 const patched=patches.transform(source,id)
 const suffix=Object.keys(measuredCopies).find(file=>id.split('?')[0].endsWith(file))
 if(patched===null||suffix===undefined)return patched
 const name=measuredCopies[suffix],renamed=`${name}Measured`
 // The counter read follows each copy the capture root holds, in the same task, so it adds to that copy's block.
 if(name==='copyCounterSteps')return patched+`
 export function ${name}(...args: Parameters<typeof ${renamed}>) {
   const started=performance.now();
   try{return ${renamed}(...args)} finally {
     (window.__captureCost ??= []).push({kind:'counters',ms:performance.now()-started,nodes:args[0].querySelectorAll('*').length+1});
   }
 }
 `
 if(name==='snapshotPageContent')return patched+`
 export function ${name}(...args: Parameters<typeof ${renamed}>) {
   const started=performance.now();
   try{return ${renamed}(...args)} finally {
     (window.__captureCost ??= []).push({kind:'snapshot',ms:performance.now()-started,nodes:args[0].querySelectorAll('*').length+1});
   }
 }
 `
 return patched+`
 export async function ${name}(...args: Parameters<typeof ${renamed}>) {
   const slices=(window.__captureSlices=[]);
   try{return await ${renamed}(...args)} finally {
     (window.__captureCost ??= []).push({kind:'copy',ms:Math.max(0,...slices),slices:slices.length,nodes:args[0].querySelectorAll('*').length+1});
   }
 }
 `
}}
const lab=await createServer({root:path.join(root,'apps/lab'),cacheDir:path.join(output,'.vite-lab'),server:{host:'127.0.0.1',port:0},plugins:[instrumentation],logLevel:'warn'})
const whole=await createServer({configFile:false,root:path.join(root,'instruments/api-composition'),cacheDir:path.join(output,'.vite-whole'),server:{host:'127.0.0.1',port:0},esbuild:{jsx:'automatic'},plugins:[instrumentation],logLevel:'warn'})
await lab.listen();await whole.listen()
const browser=await launchChrome({defaultViewport:null,executablePath:requireChrome(),headless:process.env.HEADED!=='1',args:[...WEBGPU_CHROME_ARGS,'--enable-features=CanvasDrawElement','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']})
const rows=[]
try {
 for(const scenario of ['controls','html','body']){
  const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(String(error)));await setChromeViewport(page,{width:1280,height:900})
  const base=`http://127.0.0.1:${(scenario==='controls'?lab:whole).httpServer.address().port}`
  await page.goto(base+(scenario==='controls'?'/?scene=controls&framed&delayScene':'/whole-page.html'),{waitUntil:'load'})
  await page.waitForFunction(()=>window.__captureCost?.length>0)
  if(scenario==='body'){const htmlSource=await page.evaluate(()=>window.__wholeCapture.record.sample?.sourceId);await page.click('#target-kind');await page.waitForFunction(htmlSource=>window.__wholeCapture.record.kind==='body'&&window.__wholeCapture.record.sample&&window.__wholeCapture.record.sample.sourceId!==htmlSource,{},htmlSource)}
  await page.evaluate(()=>document.fonts.ready)
  if(scenario==='html'||scenario==='body')await page.waitForFunction(()=>window.__wholeCapture.record.sample)
  if(scenario!=='controls')assert.ok(await page.evaluate(()=>window.__captureConsumerRenders>0),'The capture-frame consumer must render before its update cost can be measured')
  await page.evaluate(()=>{window.__captureCost=[];window.consumerRendersBefore=window.__captureConsumerRenders??0;window.costGaps=[];let last=0;const sample=t=>{if(last)window.costGaps.push(t-last);last=t;window.costFrame=requestAnimationFrame(sample)};window.costFrame=requestAnimationFrame(sample)})
  if(scenario==='controls'){
   await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,250)))
   assert.equal(await page.evaluate(()=>window.__captureCost.length),0,'A resting page must take no copies')
   await page.focus('[data-api-live] input')
   await page.evaluate(()=>window.__apiControls.request(true))
   await page.keyboard.type(' preparation input',{delay:8})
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
   const copies=window.__captureCost.filter(copy=>copy.kind!=='counters'),sorted=copies.map(copy=>copy.ms).sort((a,b)=>a-b),gaps=window.costGaps
   const counted=window.__captureCost.filter(copy=>copy.kind==='counters').map(copy=>copy.ms).sort((a,b)=>a-b)
   return {scenario,consumerRenders:(window.__captureConsumerRenders??0)-window.consumerRendersBefore,copies:copies.length,nodes:Math.max(...copies.map(copy=>copy.nodes)),p50:sorted[Math.floor(sorted.length*.5)]??0,p95:sorted[Math.floor(sorted.length*.95)]??0,max:sorted.at(-1)??0,counterReads:counted.length,counterP50:counted[Math.floor(counted.length*.5)]??0,counterMax:counted.at(-1)??0,maxFrameGap:Math.max(...gaps)}
  },scenario)
  assert.ok(row.copies>0,JSON.stringify(row))
  // The preparation starts a moment after the typing ends and then waits 1.5 s for the delayed scene; that wait is the idle window.
  if(scenario==='controls'){await page.waitForFunction(()=>window.__apiControls.status.isTransitioning);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))}
  const idleBefore=await page.evaluate(()=>window.__captureCost.filter(copy=>copy.kind!=='counters').length)
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,250)))
  row.idleCopies=await page.evaluate(before=>window.__captureCost.filter(copy=>copy.kind!=='counters').length-before,idleBefore)
  if(scenario==='controls')assert.equal(await page.evaluate(()=>window.__apiControls.sceneResolved),false,'The idle window must end before the delayed scene resolves')
  // Decision #42: bounded copies on these measured fixtures, no consumer render per paint.
  assert.ok(row.p95<=5&&row.max<=12,JSON.stringify(row))
  assert.equal(row.idleCopies,0)
  if(scenario!=='controls')assert.equal(row.consumerRenders,0)
  if(scenario!=='controls')assert.ok(row.copies<=26)
  assert.deepEqual(errors,[])
  rows.push(row);console.log(JSON.stringify(row));await page.close()
 }
 await writeFile(path.join(output,'results.json'),JSON.stringify({rows,browser:await browser.version()},null,2))
}finally{await browser.close();await lab.close();await whole.close()}
