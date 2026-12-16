// Check the actual postcard at rest, with the browser's natural display density.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {textureClarity} from '../textureClarity.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { createServer } from 'vite'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { lampStillPatches, postcardStillPatches } from '../api-all-demos/sourcePatches.mjs'
// The served patches hold the lifted card flat where the page lays it out, and the lamp still:
// sharpness is a law of a stationary card under one light.
if(process.env.API_PROOF_URL)throw new Error('postcard-sharpness serves its own patched lab: unset API_PROOF_URL')
const server=await createServer({root:path.resolve(import.meta.dirname,'../../apps/lab'),plugins:[sourcePatchPlugin('postcard-still',[...postcardStillPatches,...lampStillPatches])],logLevel:'warn',server:{host:'127.0.0.1',port:0}})
await server.listen()
const origin=`http://127.0.0.1:${server.httpServer.address().port}`
const output=process.env.API_PROOF_OUTPUT??path.join(tmpdir(),'munari-api/postcard-sharpness')
await mkdir(output,{recursive:true})
const browser=await launchChrome({executablePath:requireChrome(),headless:false,defaultViewport:null,args:[...WEBGPU_CHROME_ARGS,'--enable-features=CanvasDrawElement','--window-size=1280,980','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding']})
try{
 const page=await browser.newPage();await page.bringToFront()
 await page.goto(`${origin}/?scene=postcard&framed`,{waitUntil:'load'})
 await page.waitForSelector('.postcard-hero-holder [data-api-live]');await page.waitForSelector('[data-page-ready]');await page.evaluate(()=>document.fonts.ready)
 await page.evaluate(()=>{const holder=document.querySelector('.postcard-hero-holder');document.querySelector('.light-page').scrollTop+=holder.getBoundingClientRect().top-180})
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
 const clip=await page.$eval('.postcard-hero-holder',element=>{const r=element.getBoundingClientRect();return{x:r.x+20,y:r.y+20,width:r.width-40,height:r.height-40}})
 const appearance=()=>page.evaluate(()=>({width:innerWidth,height:innerHeight,light:document.querySelector('.light-handle').style.transform}))
 const reference=await appearance()
 assert.ok(clip.x>=0&&clip.y>=0&&clip.x+clip.width<=reference.width&&clip.y+clip.height<=reference.height,'The full comparison crop must fit in the viewport')
 // Beyond-viewport capture briefly resized Chrome to 1×1 and clamped the
 // movable light into the corner. Keep the crop inside the unchanged viewport.
 const capture=()=>page.screenshot({clip,encoding:'base64',captureBeyondViewport:false})
 const before=await capture();await writeFile(path.join(output,'native.png'),Buffer.from(before,'base64'))
 await page.click('.postcard-hero-row button')
 await page.waitForFunction(()=>document.querySelector('.postcard-hero-row .postcard-status').dataset.gl==='true')
 const after=await capture();await writeFile(path.join(output,'mesh.png'),Buffer.from(after,'base64'))
 assert.deepEqual(await appearance(),reference,'Native and scene captures must use the same viewport and light position')
 const pixels=await textureClarity(page,before,after)
 const source=await page.evaluate(()=>{const source=document.querySelector('.postcard-hero-holder [data-api-live]').closest('canvas'),canvas=document.querySelector('.postcard-canvas canvas'),r=canvas.getBoundingClientRect();return {dpr:devicePixelRatio,captureDensity:[source.width/parseFloat(source.style.width),source.height/parseFloat(source.style.height)],canvasDensity:[canvas.width/r.width,canvas.height/r.height],captureVisible:source.style.visibility}})
 assert.equal(source.captureVisible,'hidden')
 await page.$eval('.postcard-canvas canvas',canvas=>{canvas.style.visibility='hidden'})
 const hidden=await capture(),negative=await textureClarity(page,before,hidden)
 await page.$eval('.postcard-canvas canvas',canvas=>{canvas.style.visibility=''})
 const result={...source,...pixels,hiddenMeshEnergy:negative.edgeEnergyRatio,browser:await browser.version()}
 await writeFile(path.join(output,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result))
 assert.ok(pixels.edgeEnergyRatio>=.95&&pixels.edgeEnergyRatio<=1.05)
 assert.ok(negative.edgeEnergyRatio<.2,'The native page must not conceal a missing mesh')
}finally{await browser.close();await server.close()}
