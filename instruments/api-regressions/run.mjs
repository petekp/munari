// Verified PR #83 failures, exercised through the public API in serial Chrome profiles.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'vite'
import {setChromeViewport} from '../chromeViewport.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import {ANSWER_MS,frameWait,pause,read} from './pageSteps.mjs'
import {dockInSizeContainer} from './dockCase.mjs'
import {clipCase} from './clipCase.mjs'
import {handleSwitchCase} from './handleSwitchCase.mjs'
import {disabledCase} from './disabledCase.mjs'
import {pressFocusCase} from './pressFocusCase.mjs'
import {pressTextCase} from './pressTextCase.mjs'
import {pressCountCase} from './pressCountCase.mjs'
import {anchorTiltCase} from './anchorTiltCase.mjs'
import {engineRefusedContentCase,refusedContentCase} from './refusedContentCase.mjs'
import {sourcePatchPlugin} from '../sourcePatches.mjs'
import {failureOf,writeFaultReport} from '../faultReport.mjs'
import {faults,sourcePatches} from './sourcePatches.mjs'

const output=path.resolve(process.env.API_PROOF_OUTPUT??path.join(tmpdir(),'munari-api/regressions'))
await mkdir(output,{recursive:true})
const chrome=findChrome()
assert.ok(chrome,'Chrome is required')
// API_REGRESSIONS_FAULT serves the library with one part broken
// (sourcePatches.mjs); the case that guards it must then fail.
const fault=process.env.API_REGRESSIONS_FAULT
if(fault&&!Object.hasOwn(faults,fault))throw new Error(`API_REGRESSIONS_FAULT must be one of ${Object.keys(faults).join(', ')}`)
const sourceRoot=process.env.API_SOURCE_ROOT&&path.resolve(process.env.API_SOURCE_ROOT)
const alias=sourceRoot?[
  {find:/^@petepetrash\/munari$/,replacement:path.join(sourceRoot,'packages/react/src/index.ts')},
  {find:'@petepetrash/munari/advanced',replacement:path.join(sourceRoot,'packages/react/src/advanced.ts')},
  {find:'@petepetrash/munari/style.css',replacement:path.join(sourceRoot,'packages/react/src/style.css')},
  {find:'@munari/core',replacement:path.join(sourceRoot,'packages/core/src/index.ts')},
]:[]
// A file saved during a run must not reload the page under a gesture.
const server=await createServer({configFile:false,root:import.meta.dirname,cacheDir:path.join(output,'.vite'),resolve:{alias,dedupe:['react','react-dom','three','@react-three/fiber']},server:{host:'127.0.0.1',port:0,watch:null,fs:{allow:[path.resolve(import.meta.dirname,'../..'),...(sourceRoot?[sourceRoot]:[])]}},esbuild:{jsx:'automatic'},plugins:[sourcePatchPlugin('api-regressions-fault',sourcePatches,()=>({fault}))],logLevel:'warn'})
await server.listen()
const url=`http://127.0.0.1:${server.httpServer.address().port}`
const results=[]
const CASE_MODULES={'handle-switch':handleSwitchCase,'svg-onresize':refusedContentCase,'closed-shadow':refusedContentCase,'snapdom-refused-content':engineRefusedContentCase,'snapdom-refused-hidden':engineRefusedContentCase,'snapdom-refused-offclip':engineRefusedContentCase,'disabled-controls':disabledCase,'press-focus':pressFocusCase,'press-text':pressTextCase,'press-count':pressCountCase,'press-count-gpu':pressCountCase}
async function check(page,kind,engine){
  if(kind==='dock-in-size-container')return dockInSizeContainer(page,url)
  // `enhanced`: a capture engine is installed, so the Surface can reach the scene.
  const enhanced=engine!==null
  const pageErrors=[];page.on('pageerror',error=>pageErrors.push(String(error)))
  await page.goto(`${url}/?case=${kind}${engine==='snapdom'?'&engine=snapdom':''}`,{waitUntil:'load'})
  await page.waitForFunction(()=>window.__apiRegression)
  assert.equal(await page.evaluate(()=>'drawElementImage' in CanvasRenderingContext2D.prototype),engine==='html-in-canvas')
  await page.evaluate(()=>document.fonts.ready)
  let result
  if(kind==='targets'||kind==='reorder'){
    await page.waitForSelector('#target-a [data-api-live] [data-item="a"]')
    const original=await page.$('#target-a [data-api-live] [data-item="a"]')
    await original.click()
    if(kind==='targets')await page.evaluate(()=>window.__apiRegression.prepend())
    else await page.evaluate(()=>window.__apiRegression.reorder())
    await frameWait(page)
    assert.deepEqual((await read(page)).errors,[])
    assert.ok(await page.evaluate(node=>document.querySelector('#target-a [data-api-live] [data-item="a"]')===node,original))
    assert.equal(await original.evaluate(node=>node.textContent),'Count 1')
    assert.equal(await page.$$eval('#target-homes [data-item]',nodes=>nodes.length),0)
    if(kind==='targets'){await page.evaluate(()=>window.__apiRegression.reorder());await frameWait(page)}
    assert.ok(await page.evaluate(node=>document.querySelector('#target-a [data-api-live] [data-item="a"]')===node,original))
    await page.evaluate(()=>window.__apiRegression.remove());await frameWait(page)
    assert.equal(await page.$$eval('#target-a [data-item]',nodes=>nodes.length),0)
    assert.equal(await page.$$eval('#target-b [data-api-live] [data-item="b"]',nodes=>nodes.length),1)
    result={retained:true,mounts:(await read(page)).mounts};assert.deepEqual(result.mounts,{a:1,b:1})
  }else if(kind==='capture'){
    await page.waitForFunction(()=>window.__apiRegression.pixels.b[0]===230)
    await page.evaluate(()=>window.__apiRegression.remove());await pause(page,200)
    const before=await read(page)
    assert.equal(before.capture.consumers,1)
    await page.evaluate(()=>window.__apiRegression.paint())
    await page.waitForFunction(revision=>window.__apiRegression.capture().revision>revision,{},before.capture.revision)
    await page.waitForFunction(()=>window.__apiRegression.pixels.b[0]===20&&window.__apiRegression.pixels.b[2]===230,{timeout:2000})
    await page.waitForFunction(()=>window.__apiRegression.revisions.b===window.__apiRegression.capture().revision,{timeout:2000})
    const after=await read(page)
    assert.equal(after.revisions.b,after.capture.revision)
    assert.ok(after.frames.b>before.frames.b)
    await pause(page,150);const idle=await read(page);await pause(page,200)
    assert.equal((await read(page)).frames.b,idle.frames.b)
    result={before,after,idleFrames:idle.frames.b}
  }else if(kind==='resize'){
    await page.waitForFunction(()=>window.__apiRegression.status?.presentation==='scene'&&window.__apiRegression.anchorSet)
    await pause(page,150)
    result=await page.evaluate(async()=>{
      const p=window.__apiRegression
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
      const sample=()=>{
        const set=p.anchorSet
        if(!set)return {pageWidth:p.width,set:false}
        const [paintedWidth]=set.paintedSize
        return {pageWidth:p.width,set:true,paintedWidth,edgePx:set.anchors.edge.uMin*paintedWidth}
      }
      const rows=[]
      for(let width=220;width<=400;width+=20){p.setWidth(width);for(let i=0;i<2;i++){await frame();rows.push(sample())}}
      await new Promise(resolve=>setTimeout(resolve,500));await frame();await frame()
      return {rows,settled:sample()}
    })
    // The fixture's box stands 180 px from the left edge at every width.
    const EDGE_LEFT=180
    assert.ok(result.rows.every(row=>row.set),`The set must stay whole through the resize: ${JSON.stringify(result.rows)}`)
    // A sweep whose every sample showed the page's own width never had a
    // paint behind the page, which is the only time two paints can be mixed.
    assert.ok(result.rows.some(row=>row.paintedWidth!==row.pageWidth),`The sweep must sample a paint behind the page: ${JSON.stringify(result.rows)}`)
    const misplaced=result.rows.filter(row=>Math.abs(row.edgePx-EDGE_LEFT)>0.01)
    assert.deepEqual(misplaced,[],`Anchors read against another paint's width: ${misplaced.length} of ${result.rows.length} frames`)
    assert.equal(result.settled.paintedWidth,400)
    assert.ok(Math.abs(result.settled.edgePx-EDGE_LEFT)<=0.01,JSON.stringify(result.settled))
  }else if(kind==='element-source'){
    await page.waitForFunction(()=>window.__apiRegression.status?.presentation==='scene')
    const drawn=()=>{const [red,,blue]=window.__apiRegression.centerPixel;return red<60&&blue>190}
    await page.waitForFunction(drawn,{timeout:10000}).catch(()=>{})
    assert.ok(await page.evaluate(drawn),`an adopted element must reach the scene: ${JSON.stringify((await read(page)).centerPixel)}`)
    result=await page.evaluate(()=>{
      const hosts=[...document.querySelectorAll('[data-munari-surface="element-source"]')]
      return {sourceHosts:hosts.length,holdsElement:hosts.some(host=>host.contains(document.getElementById('element-source-content')))}
    })
    assert.deepEqual(result,{sourceHosts:1,holdsElement:true})
  }else if(kind==='anchor-tilt'){
    result=await anchorTiltCase(page)
  }else if(kind==='focus'){
    await page.waitForFunction(()=>window.__apiRegression.status?.presentation==='page')
    const original=await page.$('#focus-input')
    await original.focus();await original.evaluate(node=>node.setSelectionRange(2,7))
    await page.evaluate(()=>window.__apiRegression.request(true))
    await page.waitForFunction(enhanced=>window.__apiRegression.status?.presentation===(enhanced?'scene':'page')&&!window.__apiRegression.status.isTransitioning,{},enhanced)
    await page.evaluate(()=>window.__apiRegression.swap())
    await page.waitForFunction(()=>window.__apiRegression.activeHandle==='b')
    await page.waitForFunction(enhanced=>window.__apiRegression.status?.presentation===(enhanced?'scene':'page')&&!window.__apiRegression.status.isTransitioning,{},enhanced)
    assert.ok(await page.evaluate(node=>document.activeElement===node,original))
    await page.evaluate(()=>window.__apiRegression.request(false))
    await page.waitForFunction(()=>window.__apiRegression.status?.presentation==='page'&&!window.__apiRegression.status.isTransitioning)
    result=await page.evaluate(node=>({same:document.getElementById('focus-input')===node,focused:document.activeElement===node,selection:[node.selectionStart,node.selectionEnd]}),original)
    assert.deepEqual(result,{same:true,focused:true,selection:[2,7]})
  }else if(Object.hasOwn(CASE_MODULES,kind)){
    result=await CASE_MODULES[kind](page,kind,engine)
  }else if(kind==='prepare-unfocused'){
    // While the page is still the one showing, the live node is taken into the
    // capture host only for what a page-side copy cannot carry: a caret or a
    // selection (decisions.md #63). A declared part with no presenter holds preparation open
    // until the runner has checked both states.
    await page.waitForFunction(()=>window.__apiRegression.status?.supported)
    await pause(page,150)
    await page.evaluate(()=>document.activeElement instanceof HTMLElement&&document.activeElement.blur())
    await page.evaluate(()=>window.__apiRegression.request(true))
    await page.waitForFunction(()=>window.__apiRegression.status?.isTransitioning)
    await frameWait(page);await frameWait(page)
    const unfocused=await page.evaluate(()=>({presentation:window.__apiRegression.status.presentation,inHost:Boolean(document.getElementById('clipped-source').closest('canvas')),parked:Boolean(document.getElementById('clipped-source').closest('[data-munari-parked]'))}))
    assert.equal(unfocused.presentation,'page','the page must still present while the required presenter is missing')
    assert.equal(unfocused.parked,false,'an unfocused source keeps its live node on the page during preparation')
    // Give it a caret and the same preparation takes the node, because now a
    // copy would lose something.
    await page.$eval('#clip-inside',node=>node.focus())
    await frameWait(page);await frameWait(page)
    const focused=await page.evaluate(()=>({presentation:window.__apiRegression.status.presentation,parked:Boolean(document.getElementById('clipped-source').closest('[data-munari-parked]')),focused:document.activeElement?.id}))
    assert.equal(focused.presentation,'page','preparation must remain open when the caret arrives')
    assert.equal(focused.focused,'clip-inside')
    assert.equal(focused.parked,true,'a caret inside the source takes the live node into the capture host')
    result={unfocused,focused}
  }else if(kind.startsWith('clip')){
    result=await clipCase(page,kind,output)
  }else if(kind==='attribute'){
    await page.waitForFunction(enhanced=>window.__apiRegression.status?.presentation===(enhanced?'scene':'page'),{},enhanced)
    // Without an engine the platform reason outranks any content reason,
    // because fixing the content would not let the Surface reach the scene.
    const expectReason=async()=>{const {reason}=(await read(page)).status;assert.equal(reason,enhanced?null:'capture-unavailable',`reason: ${reason}`)}
    await expectReason()
    await page.evaluate(()=>window.__apiRegression.setAttribute('one'));await frameWait(page)
    await expectReason()
    // Copies drop inline handlers, so one keeps the Surface in the scene, and
    // the image's onload runs for the live image alone however often it is copied.
    await page.evaluate(()=>window.__apiRegression.setAttribute('onclick'))
    if(enhanced){
      await page.waitForFunction(()=>document.querySelector('[data-munari-snapshot] button')!==null)
      assert.equal(await page.evaluate(()=>document.querySelectorAll('[data-munari-snapshot] [onclick], [data-munari-snapshot] [onload]').length),0)
    }else await frameWait(page)
    await page.waitForFunction(()=>window.__inlineLoads>=1)
    // snapDOM clones the live image for each capture: each edit must reach
    // one, or the count below would hold with no copy made.
    await page.evaluate(()=>{window.__imageClones=0;const clone=Node.prototype.cloneNode;Node.prototype.cloneNode=function(deep){if(this instanceof HTMLImageElement&&this.hasAttribute('onload'))window.__imageClones++;return clone.call(this,deep)}})
    for(let i=0;i<3;i++){
      await page.evaluate(()=>window.__apiRegression.editText());await frameWait(page);await frameWait(page)
      if(enhanced&&engine==='snapdom')await page.waitForFunction(count=>window.__imageClones>=count,{timeout:10000},i+1)
    }
    await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,500)))
    assert.equal(await page.evaluate(()=>window.__inlineLoads),1,'a copy ran the image\'s inline onload')
    await expectReason()
    assert.equal((await read(page)).status.presentation,enhanced?'scene':'page')
    result={ordinaryAttributesAccepted:true,inlineHandlerAccepted:true,reason:(await read(page)).status.reason}
  }
  assert.deepEqual((await read(page)).errors,[])
  assert.deepEqual(pageErrors,[])
  return {case:kind,engine,dpr:await page.evaluate(()=>devicePixelRatio),...result}
}
const enhancedCases=['targets','reorder','capture','resize','anchor-tilt','element-source','focus','handle-switch','prepare-unfocused','clip','clip-nested','clip-rounded','clip-scaled','clip-dynamic','clip-border','clip-margin','clip-longhand','clip-preserve','attribute','svg-onresize','closed-shadow','dock-in-size-container','disabled-controls','press-focus','press-text','press-count','press-count-gpu']
// The dock case is HTML-in-canvas's crash. snapDOM rasterizes, so its host
// never rides the native route and never wears the tilt the anchor-tilt case needs.
// Only snapDOM clones what it captures.
const snapdomCases=[...enhancedCases.filter(name=>name!=='dock-in-size-container'&&name!=='anchor-tilt'),'snapdom-refused-content','snapdom-refused-hidden','snapdom-refused-offclip']
const nativeCases=['targets','reorder','focus','attribute']
// Each profile is one Chrome launch and the capture engine the fixture
// installs. snapDOM runs with CanvasDrawElement disabled, as in a browser
// without HTML-in-canvas, where it is the engine Munari uses. The last
// profile installs no engine, so every Surface stays on the page.
const profiles=[
  {engine:'html-in-canvas',feature:'--enable-features=CanvasDrawElement',cases:enhancedCases},
  {engine:'snapdom',feature:'--disable-features=CanvasDrawElement',cases:snapdomCases},
  {engine:null,feature:'--disable-features=CanvasDrawElement',cases:nativeCases},
]
const requestedCases=process.env.API_CASES?.split(',').map(name=>name.trim()).filter(Boolean)
const requestedEngines=process.env.API_ENGINES?.split(',').map(name=>name.trim()).filter(Boolean)
if(requestedEngines&&(!requestedEngines.length||requestedEngines.some(name=>!profiles.some(profile=>String(profile.engine)===name))))throw new Error('API_ENGINES contains no engines or an unknown engine (html-in-canvas, snapdom, null)')
if(requestedCases&&(!requestedCases.length||requestedCases.some(name=>!snapdomCases.includes(name)&&!enhancedCases.includes(name))))throw new Error('API_CASES contains no cases or an unknown case')
// A requested case that no requested profile runs would otherwise pass by running nothing.
const plan=profiles
  .filter(({engine})=>!requestedEngines||requestedEngines.includes(String(engine)))
  .map(profile=>({...profile,cases:requestedCases?profile.cases.filter(name=>requestedCases.includes(name)):profile.cases}))
  .filter(({cases})=>cases.length)
const unrun=(requestedCases??[]).filter(name=>!plan.some(({cases})=>cases.includes(name)))
if(!plan.length||unrun.length)throw new Error(`API_ENGINES ${requestedEngines?.join(',')??'(all)'} runs ${plan.length?`none of API_CASES ${unrun.join(',')}`:'no case of API_CASES'}`)
// The cases run so far, for the fault report, written once the server is closed.
const reported=[]
try{
  for(const {engine,feature,cases} of plan){
    const browser=await launchChrome({executablePath:chrome,headless:process.env.HEADED!=='1',defaultViewport:null,args:[...WEBGPU_CHROME_ARGS,feature,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding']})
    try{
      for(const kind of cases){
        const page=await browser.newPage();await setChromeViewport(page,{width:960,height:700});await page.bringToFront()
        try{const result=await check(page,kind,engine);results.push(result);reported.push({label:`${engine}:${kind}`,failure:null});console.log(JSON.stringify(result));await writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2))}
        catch(error){reported.push({label:`${engine}:${kind}`,failure:failureOf(error)});await writeFile(path.join(output,'failure.json'),JSON.stringify({case:kind,engine,error:String(error),observed:await Promise.race([read(page).catch(()=>null),new Promise(resolve=>setTimeout(()=>resolve(null),ANSWER_MS))])},null,2));throw error}
        finally{await page.close().catch(()=>{})}
      }
    }finally{await browser.close()}
  }
}finally{await server.close();writeFaultReport(fault,reported)}
