import { setChromeViewport } from '../chromeViewport.mjs'
// Native and relayed clicks must agree on the target of one retained source.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {tmpdir} from 'node:os'
import puppeteer from 'puppeteer-core'
import {createServer} from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { requireChrome } from '../findChrome.mjs'
import { checkPaintedFields } from './paintedFields.mjs'
import { checkCanvasOverlay } from './canvasPointer.mjs'
const repo=process.env.API_SOURCE_ROOT??path.resolve(import.meta.dirname,'../..')
const output=process.env.API_PROOF_OUTPUT??path.join(tmpdir(),'munari-api/native-pointer')
await mkdir(output,{recursive:true})
const aliases={'@petepetrash/munari/style.css':path.join(repo,'packages/react/src/style.css'),'@munari/core':path.join(repo,'packages/core/src/index.ts')}
aliases['@petepetrash/munari/gpu']=path.join(repo,'packages/react/src/gpu.ts')
aliases['@petepetrash/munari']=path.join(repo,'packages/react/src/index.ts')
const server=await createServer({configFile:false,cacheDir:path.join(output,'.vite'),root:import.meta.dirname,esbuild:{jsx:'automatic'},server:{host:'127.0.0.1',port:0,fs:{allow:[repo,path.resolve(import.meta.dirname,'../..')]}},resolve:{alias:aliases},logLevel:'warn'})
await server.listen()
const browser=await puppeteer.launch({defaultViewport:null,executablePath:requireChrome(),headless:process.env.HEADED!=='1',args:[...WEBGPU_CHROME_ARGS,'--enable-features=CanvasDrawElement','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']})
const errors=[],rows=[]

async function readInsetTextbox(session, boundary) {
 const { nodes } = await session.send('Accessibility.getFullAXTree')
 const textboxes = nodes.filter(node => !node.ignored && node.role?.value === 'textbox' && node.name?.value === 'Inset note')
 assert.equal(textboxes.length, 1, `${boundary}: Chrome must expose one named inset textbox`)
 const [textbox] = textboxes
 const focused = textbox.properties?.find(property => property.name === 'focused')?.value.value ?? null
 return { which: boundary, name: textbox.name.value, role: textbox.role.value, focused }
}

async function selectInsetWord(page, note, point, boundary) {
 const observer = await note.evaluateHandle(input => {
   let click = null
   input.addEventListener('dblclick', event => {
     click = { detail: event.detail, trusted: event.isTrusted, original: event.target === input }
   }, { once: true })
   return () => ({
     focused: document.activeElement === input,
     text: input.value.slice(input.selectionStart, input.selectionEnd),
     click,
   })
 })
 try {
   await page.mouse.click(point.x, point.y, { count: 2 })
   const selection = await observer.evaluate(read => read())
   rows.push({ which: boundary, point, selection })
   assert.deepEqual(selection, {
     focused: true,
     text: 'North',
     click: { detail: 2, trusted: true, original: true },
   }, `${boundary}: a trusted double-click must select the word in the original textbox`)
 } finally {
   await observer.dispose()
 }
}

let page
try {
 page=await browser.newPage();page.setDefaultTimeout(8000);page.on('pageerror',error=>errors.push(String(error)))
 await setChromeViewport(page,{width:1100,height:760})
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`,{waitUntil:'load'})
 await page.waitForFunction(()=>window.__pointerProof?.status?.supported)
 assert.equal(await page.evaluate(()=>Object.hasOwn(window.__pointerProof.status,'sceneReady')),true,'The fixture requires the current public Surface contract')
 assert.equal(await page.evaluate(()=>'drawElementImage' in CanvasRenderingContext2D.prototype),true)
 await page.evaluate(()=>{window.original=document.querySelector('[data-api-live] [data-click="left"]');window.__pointerProof.setInScene(true)})
 await page.waitForFunction(()=>window.__pointerProof.status.presentation==='scene')
 const point=async(which,localX=85,localY=44)=>page.evaluate(({which,localX,localY})=>{
   const {renderer,...refs}=window.__pointerMeshes,mesh=refs[which].current,canvas=renderer.gl.domElement.getBoundingClientRect()
   mesh.updateWorldMatrix(true,false)
   const p=mesh.position.clone().set(localX/320-0.5,0.5-localY/200,0)
   mesh.localToWorld(p).project(renderer.camera)
   return {x:canvas.left+(p.x+1)*canvas.width/2,y:canvas.top+(1-p.y)*canvas.height/2}
 },{which,localX,localY})
 const click=async(which,expectedTrusted)=>{
   const before=await page.evaluate(()=>window.__pointerProof.events.length),p=await point(which)
   if(expectedTrusted)await page.waitForFunction(({x,y})=>document.elementFromPoint(x,y)?.closest('[data-api-live]'),{},p)
   await page.mouse.click(p.x,p.y)
   await page.waitForFunction(count=>window.__pointerProof.events.length>count,{},before)
   assert.equal(await page.evaluate(()=>window.__pointerProof.events.length),before+1,'A click must be delivered exactly once')
   const event=await page.evaluate(()=>window.__pointerProof.events.at(-1))
   rows.push({which,event,point:p})
   assert.equal(event.target,'left');assert.equal(event.trusted,expectedTrusted)
   if(!expectedTrusted){assert.ok(Math.abs(event.x-85)<2);assert.ok(Math.abs(event.y-44)<2)}
 }
 await click('first',true)
 const aspect=await page.evaluate(()=>{
   const group=window.__pointerMeshes.renderer.scene.getObjectByName('scene-label-aspect')
   let mesh;group.traverse(object=>{if(object.isMesh)mesh=object})
   const scale=mesh.scale
   return scale.x/scale.y
 })
 assert.equal(aspect,3)
 await page.evaluate(()=>window.__pointerProof.setSecond(true))
 await page.waitForFunction(()=>window.__pointerMeshes.other.current)
 await click('other',false)
 await click('first',false)
 await page.screenshot({path:path.join(output,'shared-source.png')})
 await page.evaluate(()=>window.__pointerProof.setSecond(false))
 await page.waitForFunction(()=>!window.__pointerMeshes.other.current)
 await click('first',true)
 await page.evaluate(()=>window.__pointerProof.setSwapped(true))
 await page.waitForFunction(()=>document.querySelector('[data-api-live] [data-swapped="true"]'))
 await click('first',true)
 // Input policy must remove the transformed native hit target as well as relay input.
 await page.evaluate(()=>window.__pointerProof.setDisabled(true))
 await page.waitForFunction(()=>{
   const canvas=document.querySelector('[data-api-live]')?.closest('canvas')
   return canvas&&!canvas.style.transform
 })
 const beforeDisabled=await page.evaluate(()=>window.__pointerProof.events.length),p=await point('first')
 await page.mouse.click(p.x,p.y)
 assert.equal(await page.evaluate(()=>window.__pointerProof.events.length),beforeDisabled)
 await page.evaluate(()=>window.__pointerProof.setDisabled(false))
 await click('first',true)
 await page.evaluate(()=>{document.querySelector('[data-api-live]').parentElement.inert=true;window.__pointerMeshes.renderer.invalidate()})
 await page.waitForFunction(()=>!document.querySelector('[data-api-live]').closest('canvas').style.transform)
 await page.evaluate(()=>{document.querySelector('[data-api-live]').parentElement.inert=false;window.__pointerMeshes.renderer.invalidate()})
 await click('first',true)
 await page.evaluate(()=>window.__pointerProof.replaceGeometry())
 await page.waitForFunction(()=>!document.querySelector('[data-api-live]').closest('canvas').style.transform)
 await page.evaluate(()=>window.__pointerProof.setInScene(false))
 await page.waitForFunction(()=>window.__pointerProof.status.presentation==='page')

 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?gpu`, { waitUntil: 'load' })
 const insetNote = await page.waitForSelector('#inset-note')
 await page.evaluate(() => window.scrollTo(0, 240))
 await page.waitForFunction(() => window.scrollY === 240)
 const wordPoint = await insetNote.evaluate(input => {
   const field = input.getBoundingClientRect()
   const card = input.parentElement.getBoundingClientRect()
   const x = field.left + 24
   const y = field.top + field.height / 2
   return { x, y, offsetX: x - card.left - card.width / 2, offsetY: y - card.top - card.height / 2 }
 })
 await selectInsetWord(page, insetNote, wordPoint, 'page word selection')
 const ax = await page.createCDPSession()
 const beforeLift = await readInsetTextbox(ax, 'page textbox before lift')
 rows.push(beforeLift)
 await page.click('[data-gpu-lift]')
 await page.waitForFunction(() => document.querySelector('[data-gpu-pointer-box]')?.dataset.presentation === 'scene')
 rows.push(await readInsetTextbox(ax, 'scene textbox before pointer focus'))
 const gpuPoint = await page.$eval('[data-gpu-pointer-box]', box => {
   const { left, top, width, height } = box.getBoundingClientRect()
   return { x: left + width / 2, y: top + height / 2, left, width, viewportWidth: window.innerWidth }
 })
 assert.ok(gpuPoint.left > gpuPoint.width && gpuPoint.left + gpuPoint.width < gpuPoint.viewportWidth,
   'The inset canvas must fit on screen beyond the old zero-origin bounds')
 await page.mouse.click(gpuPoint.x, gpuPoint.y)
 await page.waitForFunction(() => window.__gpuPointerEvents?.length > 0)
 const gpuEvents = await page.evaluate(() => window.__gpuPointerEvents)
 rows.push({ which: 'scrolled inset gpu', point: gpuPoint, events: gpuEvents })
 assert.deepEqual(gpuEvents.map(({ target, trusted }) => ({ target, trusted })), [{ target: 'gpu', trusted: true }],
   'The inset WebGPU Surface must receive exactly one trusted click')
 assert.equal(await page.$eval('[data-gpu-pointer-button]', button => button.textContent), 'Count 1')

 const sceneWord = { x: gpuPoint.x + wordPoint.offsetX, y: gpuPoint.y + wordPoint.offsetY }
 await selectInsetWord(page, insetNote, sceneWord, 'scene word selection')
 const inScene = await readInsetTextbox(ax, 'focused scene textbox')
 rows.push(inScene)
 if (beforeLift.focused === true) assert.equal(inScene.focused, true, 'The scene textbox must have accessibility focus')

 const firstEdit = await insetNote.evaluateHandle(input => {
   let observed = null
   input.addEventListener('input', event => { observed = { trusted: event.isTrusted, inputType: event.inputType } }, { once: true })
   return () => observed
 })
 await page.keyboard.type('East')
 const edit = await firstEdit.evaluate(read => read())
 rows.push({ which: 'first keyboard edit in scene', edit })
 assert.equal(edit?.trusted, true, 'The original scene textbox must receive a trusted input event')
 await firstEdit.dispose()
 assert.equal(await insetNote.evaluate(input => input.value), 'East bay', 'Typing must replace only the selected word')
 await page.keyboard.press('Escape')
 await page.waitForFunction(() => document.querySelector('[data-gpu-pointer-box]')?.dataset.presentation === 'page')
 const returned = await insetNote.evaluate(input => ({
   same: document.querySelector('[data-gpu-pointer-box] #inset-note') === input,
   focused: document.activeElement === input,
   value: input.value,
 }))
 assert.deepEqual(returned, { same: true, focused: true, value: 'East bay' }, 'Returning to the page must preserve node identity, focus and value')
 const afterReturn = await readInsetTextbox(ax, 'page textbox after return')
 rows.push({ ...afterReturn, returned })
 if (beforeLift.focused === true) assert.equal(afterReturn.focused, true, 'The returned textbox must have accessibility focus')
 await ax.detach()

 await checkCanvasOverlay({ page, url: `http://127.0.0.1:${server.httpServer.address().port}/`, rows })

 await checkPaintedFields(browser, `http://127.0.0.1:${server.httpServer.address().port}/`, rows)
 assert.deepEqual(errors,[])
 await writeFile(path.join(output,'results.json'),JSON.stringify({rows,errors,browser:await browser.version()},null,2))
 console.log(JSON.stringify({checks:rows.length,rows,errors}))
}catch(error){
 const state=await page?.evaluate(()=>({status:window.__pointerProof?.status,live:[...document.querySelectorAll('[data-api-live]')].map(el=>({tag:el.outerHTML,parent:el.parentElement?.outerHTML.slice(0,800)})),canvases:[...document.querySelectorAll('canvas')].map(el=>({style:el.style.cssText,width:el.width,height:el.height,html:el.innerHTML.slice(0,500)}))}));
 await page?.screenshot({path:path.join(output,'failure.png')});
 await writeFile(path.join(output,'failure.json'),JSON.stringify({message:String(error),rows,errors,state},null,2));throw error}
finally{await browser.close();await server.close()}
