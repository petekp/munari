// Late hosts, GPU loss, unmount, and native fallback preserve the same editable HTML.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { launchChrome, launchPixelChrome, requireChrome } from '../findChrome.mjs'
import { installLossMotion, installDeviceLoss, loseDevice, recordLossFrames, lossFailed } from './lossFrames.mjs'
import { checkCanvasScale, reverseInFlight } from './handoffScale.mjs'
import { refreshPixels } from './refreshPixels.mjs'
import { checkControlPixels } from './controlPixels.mjs'
import { checkSearchPress } from './searchPress.mjs'
import { displayRecorder } from './lossDisplay.mjs'
const liftOnly = process.argv.includes('--lift-only')
const mixed = process.argv.includes('--mixed-scale')
const interrupt = process.argv.includes('--interrupt')
if ((mixed || interrupt) && !liftOnly) throw new Error('Scale and interruption checks require --lift-only')
const pixels = liftOnly || process.argv.includes('--pixels')
const display = process.argv.includes('--display')
if (display && !pixels) throw new Error('--display requires --pixels')
const controls = process.argv.includes('--controls')
if (controls && pixels) throw new Error('Run --controls separately from --pixels')
const comparePixels = pixels || controls
const deviceLoss = process.argv.includes('--device-loss')
if (deviceLoss && liftOnly) throw new Error('--lift-only cannot trigger a device loss')
if (deviceLoss && !pixels) throw new Error('--device-loss requires --pixels')
const reportName = liftOnly ? 'lift' : controls ? 'controls' : pixels ? (deviceLoss ? 'device-loss' : 'process-loss') : 'lifecycle'
const output=process.env.API_PROOF_OUTPUT??path.join(tmpdir(),'munari-api',display ? reportName + '-display' : reportName)
await mkdir(output,{recursive:true})
const screen = display ? displayRecorder(output) : null
const server=await createServer({configFile:false,root:import.meta.dirname,server:{host:'127.0.0.1',port:0},esbuild:{jsx:'automatic'},logLevel:'warn'})
await server.listen()
const rows=[],rendererFailure='SurfaceCanvas could not start WebGPU or its WebGL 2 fallback'
async function checkNoGpu(page) {
 const gpu = await page.evaluate(async () => ({
  adapter: Boolean(await navigator.gpu?.requestAdapter()),
  webgl2: Boolean(document.createElement('canvas').getContext('webgl2')),
 }))
 assert.deepEqual(gpu, {adapter: false, webgl2: false}, 'The failure case requires both renderers to be unavailable')
}
async function prepareDraft(page) {
 await page.evaluate(() => window.originalField.select())
 await page.keyboard.type('keep this draft')
 let unselected = null
 if (pixels) {
  const hideCaret = await page.addStyleTag({content: '#uncontrolled { caret-color: transparent }'})
  unselected = await page.screenshot({encoding: 'base64'})
  await hideCaret.evaluate(style => style.remove())
 }
 await page.evaluate(() => {
  const original = window.originalField
  original.setSelectionRange(5, 9, 'backward')
  let blurred = false
  original.addEventListener('blur', () => { blurred = true }, {once: true})
  window.readDraft = () => {
   const field = document.querySelector('[data-api-live] #uncontrolled')
   if (!(field instanceof HTMLInputElement)) throw new Error('The live form lost its uncontrolled input')
   return {
    same: field === original, focused: document.activeElement === field, blurred,
    value: field.value, selection: [field.selectionStart, field.selectionEnd, field.selectionDirection],
    onPage: !!field.closest('[data-munari-page]'), inHost: !!field.closest('[data-munari-source-host]'),
   }
  }
 })
 const before = await page.evaluate(() => window.readDraft())
 assert.deepEqual(before, {same: true, focused: true, blurred: false, value: 'keep this draft', selection: [5, 9, 'backward'], onPage: true, inHost: false})
 return {before, unselected}
}
async function replaceSelection(page) {
 await page.keyboard.type('my')
 const edited = await page.evaluate(() => window.readDraft())
 assert.equal(edited.value, 'keep my draft')
 assert.deepEqual(edited.selection.slice(0, 2), [7, 7])
 assert.equal(edited.same, true)
 assert.equal(edited.focused, true)
 assert.equal(edited.blurred, false)
 assert.equal(edited.onPage, true)
 assert.equal(edited.inHost, false)
 return edited
}
async function loseDuringLift(browser, page, engine, before, index) {
 await page.waitForFunction(() => {
  const {state, progress} = window.__stateful
  return state.presentation === 'scene' && state.sceneReady && state.isTransitioning && progress() >= 0.5
 }, {timeout: 15_000})
 const lift = await page.evaluate(() => {
  const {state, progress, renderers} = window.__stateful
  const renderer = window.__statefulRenderer.gl
  const replacement = !!window.lostRenderer && renderer !== window.lostRenderer
  if (window.lossMotion?.tracing) performance.mark('munari-request-' + (window.losses.length + 1))
  window.lostRenderer = renderer
  return {state, renderers, replacement, progress: progress(), field: window.readDraft()}
 })
 assert.equal(lift.state.engine, engine)
 assert.equal(lift.state.presentation, 'scene')
 assert.equal(lift.state.isTransitioning, true)
 assert.ok(lift.progress > 0 && lift.progress < 1, 'The GPU must be lost mid-lift')
 assert.equal(lift.replacement, index === 1, 'Only the recovered scene should have a replacement renderer')
 assert.deepEqual(lift.field, {...before, onPage: false, inHost: true}, 'The scene lost the focused draft')
 if (deviceLoss) {
  await page.evaluate(loseDevice)
 } else {
  const cdp = await browser.target().createCDPSession()
  try {
   await cdp.send('Browser.crashGpuProcess')
  } finally {
   await cdp.detach()
  }
 }
 await page.waitForFunction(count => window.losses.length >= count, {}, index + 1)
 const loss = await page.evaluate(i => window.losses[i], index)
 assert.equal(loss.presentation, 'page')
 assert.equal(loss.renderers, lift.renderers)
 assert.equal(loss.completed, false, 'The lift finished before the renderer was lost')
 assert.deepEqual(loss.field, before, 'The draft changed before onRendererLost')
 return {lift, loss}
}
async function driveLosses(browser, page, engine, before) {
 await page.evaluate(() => {
  const proof = window.__stateful
  const arrivals = proof.arrivals
  window.losses = []
  proof.onLoss = () => window.losses.push({
   presentation: proof.presentation, renderers: proof.renderers,
   pageFrame: window.__screencastClock?.current(),
   completed: proof.arrivals !== arrivals, field: window.readDraft(),
  })
  proof.request(true)
 })
 const first = await loseDuringLift(browser, page, engine, before, 0)
 const second = await loseDuringLift(browser, page, engine, before, 1)
 assert.equal(second.lift.renderers, first.lift.renderers + 1)
 await page.waitForFunction(() => window.__stateful.state.reason === 'renderer-unavailable')
 const fallback = await page.evaluate(() => ({
  status: window.__stateful.state, losses: window.losses.length, field: window.readDraft(),
 }))
 assert.equal(fallback.losses, 2)
 assert.equal(fallback.status.requestedInScene, true)
 assert.equal(fallback.status.presentation, 'page')
 assert.equal(fallback.status.supported, false)
 assert.equal(fallback.status.sceneReady, false)
 assert.equal(fallback.status.waitingFor, null)
 assert.deepEqual(fallback.field, before, 'The repeated loss changed the focused draft')
 return {first, second, fallback}
}
async function roundTrip(page, engine, before, scale) {
 const initial = await page.metrics()
 const start = await page.evaluate(() => {
  const frame = window.__screencastClock.current()
  window.__stateful.request(true)
  return frame
 })
 const turns = interrupt ? await reverseInFlight(page,before) : []
 await page.waitForFunction(() => {
  const {state} = window.__stateful
  return state.presentation === 'scene' && !state.isTransitioning
 })
 if (liftOnly) await checkCanvasScale(page,scale,mixed)
 const scene = await page.evaluate(() => ({
  frame: window.__screencastClock.current(), engine: window.__stateful.state.engine, field: window.readDraft(),
 }))
 assert.equal(scene.engine, engine)
 assert.deepEqual(scene.field, {...before, onPage: false, inHost: true})
 await page.evaluate(() => window.__stateful.request(false))
 await page.waitForFunction(() => {
  const frame = window.__screencastClock.current()
  return window.__stateful.state.presentation === 'page' && window.lossMotion.positions.get(frame)?.presentationAtFrameStart === 'page'
 })
 const landed = await page.evaluate(() => ({frame: window.__screencastClock.current(), field: window.readDraft()}))
 assert.deepEqual(landed.field, before)
 const final = await page.metrics()
 const taskMsPerFrame = (final.TaskDuration - initial.TaskDuration) * 1000 / (landed.frame - start)
 const liftMs = await page.evaluate(from => {
  const clock = window.__screencastClock
  for (const [frame, pose] of window.lossMotion.positions) {
   if (frame > from && pose.presentationAtFrameStart === 'scene') return clock.timeOf(frame) - clock.timeOf(from)
  }
  throw new Error('No frame observed the selected form in the scene')
 }, start)
 return {start, scene: scene.frame, page: landed.frame, liftMs, taskMsPerFrame, turns}
}
async function checkRecovery(browser, page, engine, scale) {
 if (screen) {
  await page.bringToFront()
  await page.evaluate(() => {
   const bottom = window.originalField.form.getBoundingClientRect().bottom
   if (bottom > innerHeight) window.scrollBy(0, Math.ceil(bottom - innerHeight) + 1)
  })
 }
 if (pixels) await page.mouse.move(0, 0)
 const {before, unselected} = await prepareDraft(page)
 const drive = () => driveLosses(browser, page, engine, before)
 const sizes = liftOnly ? await checkCanvasScale(page,scale,mixed) : undefined
 const observations = pixels ? await recordLossFrames(page, scale, unselected, async () => {
  const normal = await roundTrip(page, engine, before, scale)
  return liftOnly ? { normal } : {normal, ...await drive()}
 }, screen, engine, liftOnly) : await drive()
 if (liftOnly) {
  assert.deepEqual(await checkCanvasScale(page,scale,mixed),sizes)
  const [first,second] = observations.normal.turns
  for (const {pageFrame,value} of observations.pixels.frames) {
   const {draft,presentationAtFrameStart} = value
   assert.ok(draft.same && draft.focused && !draft.blurred)
   assert.equal(draft.value,before.value)
   assert.deepEqual(draft.selection,before.selection)
   if (first && pageFrame > first.frame && pageFrame <= second.frame) {
    assert.equal(presentationAtFrameStart,'scene')
    assert.ok(draft.inHost && !draft.onPage)
   }
  }
 }
 const edited = await replaceSelection(page)
 return {before, ...observations, edited, sizes}
}
try{
 const modes = comparePixels ? ['enhanced', 'snapdom'] : ['enhanced','snapdom','native','no-gpu']
 for(const scale of screen ? [screen.scale] : comparePixels ? [1, 2] : [1]) for(const mode of modes){
  const testLoss = mode === 'enhanced' || mode === 'snapdom'
  const captureEnabled = mode === 'enhanced' || mode === 'no-gpu'
  const noGpu = mode === 'no-gpu'
  const rendererArgs = noGpu ? ['--disable-gpu', '--disable-software-rasterizer'] : WEBGPU_CHROME_ARGS
  const captureArg = captureEnabled ? '--enable-features=CanvasDrawElement' : '--disable-features=CanvasDrawElement'
  const options = {defaultViewport:null,executablePath:requireChrome(),headless:!screen && process.env.HEADED!=='1',args:[...rendererArgs,captureArg]}
  const browser = comparePixels
    ? await launchPixelChrome(scale, {...options, args: [...options.args, '--window-size=700,700', '--hide-scrollbars', ...(screen ? ['--window-position=40,35'] : [])]})
    : await launchChrome(options)
  try{
   const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(String(error)))
   const engine = mode === 'snapdom' ? 'snapdom' : 'html-in-canvas'
   if (controls) {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`
    const results = [
     ...await checkSearchPress(page, `${origin}/searchPress.html`, engine),
     ...await checkControlPixels(page, `${origin}/surface.html?engine=${engine}`, engine, scale, prepareDraft),
    ]
    assert.deepEqual(errors, [])
    for (const row of results) {
     rows.push(row)
     console.log(JSON.stringify(row))
     if (row.failed) process.exitCode = 1
    }
    continue
   }
   let initialScene=null,refresh=null,refusal=null,startup=null,recovery=null
   if(deviceLoss)await page.evaluateOnNewDocument(installDeviceLoss)
   if(mode==='enhanced' && !pixels){
    refresh=[]
    for(const engine of ['html-in-canvas','snapdom'])refresh.push(await refreshPixels(page,`http://127.0.0.1:${server.httpServer.address().port}`,engine))
    console.log(JSON.stringify({mode,refresh}))
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/surface.html?initialScene`,{waitUntil:'load'})
    await page.waitForFunction(()=>window.__stateful.state?.presentation==='scene'&&!window.__stateful.state.isTransitioning)
    const entered=await page.evaluate(()=>{
     window.initialCounter=document.querySelector('[data-api-live] #counter')
     return {state:window.__stateful.state,mounts:window.__stateful.mounts,unmounts:window.__stateful.unmounts,renderer:!!window.__statefulRenderer?.gl,errors:window.__stateful.errors}
    })
    assert.equal(entered.state.sceneReady,true);assert.equal(entered.renderer,true)
    assert.equal(entered.mounts,1);assert.equal(entered.unmounts,0);assert.deepEqual(entered.errors,[])
    await page.evaluate(()=>window.__stateful.request(false))
    await page.waitForFunction(()=>window.__stateful.state.presentation==='page'&&!window.__stateful.state.isTransitioning)
    const returned=await page.evaluate(()=>({same:window.initialCounter===document.querySelector('[data-api-live] #counter'),count:window.initialCounter?.textContent,mounts:window.__stateful.mounts,unmounts:window.__stateful.unmounts,errors:window.__stateful.errors}))
    assert.equal(returned.same,true);assert.equal(returned.count,'Count 0')
    assert.equal(returned.mounts,1);assert.equal(returned.unmounts,0);assert.deepEqual(returned.errors,[])
    initialScene={entered,returned};console.log(JSON.stringify({mode,initialScene}))
   }
   const sizing = mixed ? `&canvasScale=${3-scale}&displayLayer` : ''
   const flight = testLoss ? `&loss&engine=${engine}${sizing}${interrupt?'&interrupt':''}` : ''
   await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/surface.html?lateHost&strict${flight}`,{waitUntil:'load'})
   await page.waitForFunction(()=>document.querySelector('[data-api-live] #counter'))
   assert.equal(await page.evaluate(()=>'drawElementImage' in CanvasRenderingContext2D.prototype),captureEnabled)
   await page.evaluate(()=>{window.originalField=document.querySelector('[data-api-live] #uncontrolled');window.__stateful.request(true)})
   await page.waitForFunction(()=>window.__stateful.state.requestedInScene)
   assert.equal(await page.evaluate(()=>window.__stateful.state.presentation),'page')
   assert.deepEqual(await page.evaluate(()=>window.__stateful.errors),[])
   await page.click('[data-api-live] #counter')
   if(noGpu)await checkNoGpu(page)
   if(pixels)await page.evaluate(installLossMotion)
   const before=noGpu?(await prepareDraft(page)).before:null
   await page.evaluate(()=>window.__stateful.host(true))
   // Content returning to the page must keep the control the user was typing in.
   // A native input is focused where the content currently lives, then the return is made.
   const focusLog=[]
   const returnKeepsFocus=async(label,leave)=>{
    const from=await page.evaluate(()=>{window.originalField.focus();return window.__stateful.state.presentation+(window.originalField.closest('[data-munari-source-host]')?' (live node in capture container)':' (live node on page)')})
    assert.equal(await page.evaluate(()=>document.activeElement===window.originalField),true,`${label}: setup could not focus the field`)
    await leave()
    const kept=await page.evaluate(()=>document.activeElement===window.originalField)
    const active=await page.evaluate(()=>document.activeElement?.id||document.activeElement?.tagName)
    focusLog.push({label,from,active,kept});console.log(JSON.stringify({mode,focus:focusLog.at(-1)}))
    assert.equal(kept,true,`${label}: focus left the field on return (active: ${active})`)
   }
   if(noGpu){
    await page.waitForFunction(()=>!window.__stateful.state.supported,{timeout:5000})
   }else await page.waitForFunction(()=>window.__statefulRenderer?.gl)
   if(testLoss){
    await page.waitForFunction(()=>window.__stateful.state.presentation==='scene')
    await returnKeepsFocus('canvas removed',async()=>{
     await page.evaluate(()=>window.__stateful.host(false))
     await page.waitForFunction(()=>window.__stateful.state.presentation==='page')
    })
    await page.click('[data-api-live] #counter')
    await page.evaluate(()=>window.__stateful.host(true))
    await page.waitForFunction(()=>window.__stateful.state.presentation==='scene')
    await returnKeepsFocus('scene released',async()=>{
     await page.evaluate(()=>window.__stateful.request(false))
     await page.waitForFunction(()=>window.__stateful.state.presentation==='page')
    })
    recovery = await checkRecovery(browser, page, engine, scale)
    await page.click('[data-api-live] #counter')
   }else{
    refusal=await page.evaluate(()=>window.__stateful.state)
    assert.equal(refusal.engine,captureEnabled?'html-in-canvas':null)
    assert.equal(refusal.supported,false)
    assert.equal(refusal.reason,noGpu?'renderer-unavailable':'capture-unavailable')
    assert.equal(refusal.requestedInScene,true)
    assert.equal(refusal.presentation,'page')
    assert.equal(refusal.sceneReady,false)
    assert.equal(refusal.waitingFor,null)
    if(noGpu){
     const after=await page.evaluate(()=>window.readDraft())
     assert.deepEqual(after,before,'Renderer startup failure changed the focused draft')
     const edited=await replaceSelection(page)
     startup={before,after,edited}
    }
    await page.click('[data-api-live] #counter')
    assert.equal(await page.evaluate(()=>window.__stateful.state.presentation),'page')
   }
   await returnKeepsFocus('final release',async()=>{
    await page.evaluate(()=>window.__stateful.request(false))
    await page.waitForFunction(()=>window.__stateful.state.presentation==='page')
   })
   const row=await page.evaluate(()=>({same:window.originalField===document.querySelector('[data-api-live] #uncontrolled'),count:document.querySelector('[data-api-live] #counter').textContent,errors:window.__stateful.errors,mounts:window.__stateful.mounts,unmounts:window.__stateful.unmounts}))
   if(recovery && !liftOnly){
    assert.equal(await page.evaluate(()=>window.__stateful.renderers),recovery.second.lift.renderers,'A repeated loss started another renderer')
   }
   assert.equal(row.same,true);assert.equal(row.count,testLoss?'Count 3':'Count 2');assert.deepEqual(row.errors,[])
   if(noGpu){
    assert.equal(errors.length,1)
    assert.ok(errors[0].includes(rendererFailure),errors[0])
   }else assert.deepEqual(errors,[])
   rows.push({mode,capable:captureEnabled,...row,initialScene,refresh,refusal,startup,recovery,focus:focusLog,rendererErrors:errors,browser:await browser.version()})
   if (pixels) {
    const result = recovery.pixels
    result.loss = liftOnly ? 'none' : deviceLoss ? 'device' : 'process'
    const { display: recorded } = result
    const comparison = recorded && { ...recorded, frames: recorded.frames.length,
      trace: { ...recorded.trace, frames: recorded.trace.frames.length } }
    console.log(JSON.stringify({engine, ...result, frames: result.frames.length, display: comparison}))
    if (lossFailed(result)) process.exitCode = 1
   } else console.log(JSON.stringify(rows.at(-1)))
  }finally{await browser.close()}
 }
 await writeFile(path.join(output,'results.json'),JSON.stringify(rows,null,2))
}finally{await server.close()}
