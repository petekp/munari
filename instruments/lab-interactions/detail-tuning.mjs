// Live tuning regressions — mounted fields, debug controls and held keys.
// The gallery is the one scene that still mounts the GPU ink field. Its page clock
// re-captures every 100 ms and the field follows each capture, so the probe stops
// that interval: a sample then changes only when a knob changes it.
// The observer is injected only into the served test copy; production has no
// new globals. It reads the actual render targets and CPU routing callback.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'vite'
import puppeteer from 'puppeteer-core'
import {setChromeViewport} from '../chromeViewport.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { requireChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { afterRootFrame, installCanvasDrawClock } from '../canvasDraw.mjs'

const root=path.resolve(import.meta.dirname,'../..')
const output=process.env.API_PROOF_OUTPUT??path.join(tmpdir(),'munari-api/detail-tuning')
await mkdir(output,{recursive:true})
const observer=sourcePatchPlugin('observe-ink-field',sourcePatches)
let server,browser
const results=[]
const frames=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
const read=page=>page.evaluate(()=>{
  const {rig,config,stage}=window.__inkFieldProof
  const materials=[]
  window.__r3f.scene.traverse(object=>{
    const values=object.material?.userData.refractionValues
    if(values)materials.push({gamma:values.apertureGamma.value,rounding:values.rounding.value,floor:values.apertureFloor.value,ceil:values.apertureCeil.value})
  })
  const samples=[]
  for(let y=1;y<=8;y++)for(let x=1;x<=8;x++)samples.push(rig.apertureAt(x/9,y/9))
  return {identity:rig.target.texture.uuid,size:[rig.target.width,rig.target.height],spread:[rig.spreadPair[0].width,rig.spreadPair[0].height],stage:stage(),config:{...config.current},detail:rig.fieldPass.detail.value,decay:rig.spreadPass.decay.value,samples,materials}
})
async function setRange(page,selector,value) {
  await page.$eval(selector,(node,value)=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,String(value))
    node.dispatchEvent(new Event('input',{bubbles:true}))
  },value)
  await afterRootFrame(page)
}
const deadline=setTimeout(()=>{console.error('Detail tuning exceeded 180 seconds');process.exit(1)},180000)
try {
  server=await createServer({root:path.join(root,'apps/lab'),configFile:path.join(root,'apps/lab/vite.config.ts'),plugins:[observer],cacheDir:path.join(output,'.vite'),server:{host:'127.0.0.1',port:0},logLevel:'warn'})
  await server.listen()
  browser=await puppeteer.launch({executablePath:requireChrome(),headless:process.env.HEADED!=='1',defaultViewport:null,args:[...WEBGPU_CHROME_ARGS,'--enable-features=CanvasDrawElement','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding',...(process.env.CI?['--no-sandbox']:[])]})
  for(const scene of ['gallery','glass','crystal']) {
    const page=await browser.newPage(),errors=[]
    page.on('pageerror',error=>errors.push(String(error)))
    await page.evaluateOnNewDocument(installCanvasDrawClock)
    page.on('response', response => { if (response.status() >= 400 && new URL(response.url()).pathname !== '/favicon.ico') errors.push(`HTTP ${response.status()} ${response.url()}`) })
    page.on('requestfailed', request => { if (new URL(request.url()).pathname !== '/favicon.ico') errors.push(`${request.failure()?.errorText} ${request.url()}`) })
    page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) errors.push(message.text()) })
    await page.evaluateOnNewDocument(()=>{const real=window.setInterval;window.setInterval=(callback,delay,...rest)=>delay===100?0:real(callback,delay,...rest)})
    await setChromeViewport(page,{width:1200,height:900})
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?scene=${scene}&framed`,{waitUntil:'load'})
      assert.equal(await page.evaluate(()=>'drawElementImage' in CanvasRenderingContext2D.prototype),true)
      let result
      if(scene==='glass') {
        await page.waitForFunction(()=>window.__glass?.blobs().length>0)
        const before=await page.evaluate(()=>window.__glass.blobs().length)
        const set=await page.evaluate(()=>window.__glass.setBlobs(0))
        await frames(page);await frames(page)
        assert.equal(await page.evaluate(()=>window.__glass.blobs().length),0)
        await page.evaluate(n=>window.__glass.setBlobs(n),before);await frames(page)
        assert.equal(await page.evaluate(()=>window.__glass.blobs().length),before)
        await page.evaluate(()=>window.__glass.setBlobs(NaN));await frames(page)
        assert.equal(await page.evaluate(()=>window.__glass.blobs().length),before)
        result={before,set,restored:before}
      } else if(scene==='crystal') {
        await page.waitForSelector('.crystal-page')
        const parked=()=>page.$eval('.crystal-page',el=>el.getAttribute('data-parked'))
        const states=[await parked()]
        for(let i=0;i<3;i++){await page.keyboard.down('p');await frames(page);states.push(await parked())}
        await page.keyboard.up('p');await page.keyboard.press('p');await frames(page);states.push(await parked())
        assert.deepEqual(states,[null,'true','true','true',null])
        result={states}
      } else {
        await page.waitForSelector('input[aria-label="crossing position"]')
        await setRange(page,'input[aria-label="crossing position"]',.5)
        await page.waitForFunction(()=>{const rig=window.__inkFieldProof?.rig;return rig&&rig.fieldPass.source.value!==rig.target.texture})
        await page.evaluate(()=>document.fonts.ready)
        await afterRootFrame(page)
        const quiet=[]
        for(let i=0;i<6;i++){await afterRootFrame(page);await afterRootFrame(page);quiet.push((await read(page)).samples)}
        for(const samples of quiet.slice(2))assert.deepEqual(samples,quiet[2],'The field must hold still before a knob can be said to change it')
        const before=await read(page)
        // Open the actual native tweak controls; each input must reach the
        // existing mounted field, without changing source or target identity.
        await page.evaluate(()=>{
          const opener=[...document.querySelectorAll('button')].find(el=>el.textContent.trim().toLowerCase()==='tweaks')
          if(!opener)throw new Error('The scene has no tweak-panel opener')
          opener.click()
        })
        await page.evaluate(()=>document.querySelectorAll('button[aria-expanded="false"]').forEach(el=>el.click()))
        const definitions=await page.evaluate(async scene=>{
          const module=await import(`/src/scenes/${scene}/${scene}Tuning.ts`)
          return module[`${scene.toUpperCase()}_GROUPS`].flatMap(group=>group.knobs)
        },scene)
        const rows=[]
        for(const key of ['fieldPx','spreadPx','spreadReachPx','apertureDetail','apertureFloor','apertureCeil','apertureGamma','frontRounding']) {
          const knob=definitions.find(knob=>knob.key===key)
          assert.ok(knob,key)
          const baseline=await read(page)
          const old=baseline.config[key]
          const proposed=key==='apertureFloor'?Math.min(knob.max,(old+baseline.config.apertureCeil)/2):old===knob.max?knob.min:knob.max
          const next=Math.min(knob.max,Math.max(knob.min,knob.min+Math.round((proposed-knob.min)/knob.step)*knob.step))
          assert.notEqual(next,old,`${key}: the control must request a different value`)
          await page.evaluate(label=>{
            const row=[...document.querySelectorAll('label.m-slider')].find(el=>el.querySelector('.m-small')?.textContent.toLowerCase()===label.toLowerCase())
            if(!row)throw new Error(`Missing tuning control: ${label}`)
            row.querySelector('input').id='detail-tuning-input'
          },knob.label)
          await setRange(page,'#detail-tuning-input',next)
          await page.waitForFunction(({key,next})=>Math.abs(window.__inkFieldProof.config.current[key]-next)<1e-8,{timeout:5000}, {key,next})
          await afterRootFrame(page)
          const after=await read(page)
          assert.equal(after.identity,before.identity)
          assert.deepEqual(after.size,after.stage.map(n=>Math.max(4,Math.round(n/after.config.fieldPx))))
          assert.deepEqual(after.spread,after.stage.map(n=>Math.max(4,Math.round(n/after.config.spreadPx))))
          assert.equal(after.detail,after.config.apertureDetail)
          assert.ok(after.materials.length>0,'The rendered crossing material must be observed')
          for(const material of after.materials)assert.deepEqual(material,{gamma:after.config.apertureGamma,rounding:after.config.frontRounding,floor:after.config.apertureFloor,ceil:after.config.apertureCeil})
          assert.ok(after.samples.length===64&&after.samples.every(value=>Number.isFinite(value)&&value>=0&&value<=1),'The GPU-backed pointer field must produce finite samples')
          if(key==='fieldPx')assert.notDeepEqual(after.size,baseline.size,'Field density must resize the mounted target')
          else if(key==='spreadPx')assert.notDeepEqual(after.spread,baseline.spread,'Spread density must resize the mounted targets')
          else assert.notDeepEqual(after.samples,baseline.samples,`${key}: the pointer field must change, not only the stored setting`)
          rows.push({key,old,next,size:after.size,spread:after.spread,detail:after.detail,beforeSamples:baseline.samples,afterSamples:after.samples,materials:after.materials})
          await setRange(page,'#detail-tuning-input',old)
          await page.$eval('#detail-tuning-input',el=>el.removeAttribute('id'))
        }
        // Gamma must change the CPU pointer field by the same power law as
        // the fragment shader while the underlying targets stay mounted.
        const gammaBefore=await read(page)
        await page.evaluate(()=>{window.__inkFieldProof.config.current.apertureGamma*=1.5})
        await frames(page)
        const gammaAfter=await read(page)
        assert.ok(gammaBefore.samples.some(value=>value>.05&&value<.95))
        for(let i=0;i<gammaBefore.samples.length;i++)assert.ok(Math.abs(gammaAfter.samples[i]-gammaBefore.samples[i]**1.5)<1e-4)
        await page.evaluate(gamma=>{window.__inkFieldProof.config.current.apertureGamma=gamma},gammaBefore.config.apertureGamma)
        result={before,rows,gammaBefore:gammaBefore.samples,gammaAfter:gammaAfter.samples}
      }
      assert.deepEqual(errors,[])
      await page.screenshot({path:path.join(output,`${scene}.png`)})
      results.push({scene,...result});console.log(JSON.stringify(results.at(-1)))
      await writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2))
    } catch(error) {
      await page.screenshot({path:path.join(output,`${scene}-failure.png`)})
      await writeFile(path.join(output,'failure.json'),JSON.stringify({scene,error:String(error),errors},null,2))
      throw error
    } finally {await page.close()}
  }
} finally {clearTimeout(deadline);await browser?.close();await server?.close()}
