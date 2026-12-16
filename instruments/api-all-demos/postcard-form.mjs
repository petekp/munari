import { setChromeViewport } from '../chromeViewport.mjs'
import { tmpdir } from 'node:os'
// The postcard's input and button work through a section-positioned canvas,
// with the lifted card held flat by a served patch.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createServer } from 'vite'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { postcardStillPatches } from './sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'

const output = process.env.API_PROOF_OUTPUT ?? path.join(tmpdir(),'munari-api/evidence')
if (process.env.API_LAB_URL) throw new Error('postcard-form serves its own patched lab: unset API_LAB_URL')
const server = await createServer({root:path.resolve(import.meta.dirname,'../../apps/lab'),plugins:[sourcePatchPlugin('postcard-still',postcardStillPatches)],logLevel:'warn',server:{host:'127.0.0.1',port:0}})
await server.listen()
const browser = await launchChrome({defaultViewport:null,executablePath:requireChrome(),headless:process.env.HEADED!=='1',args:[...WEBGPU_CHROME_ARGS,'--enable-features=CanvasDrawElement']})
try {
  const results = []
  await mkdir(output,{recursive:true})
  for (const width of [1200,390]) {
    const page = await browser.newPage()
    await setChromeViewport(page,{width,height:900})
    const errors = []
    page.on('pageerror',error => errors.push(String(error)))
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?scene=postcard&framed`,{waitUntil:'load'})
    await page.waitForSelector('.postcard-hero-holder [data-api-live] input')
    await page.evaluate(() => document.fonts.ready)
    await page.evaluate(() => {
      const holder=document.querySelector('.postcard-hero-holder')
      const scroller=document.querySelector('.light-page')
      scroller.scrollTop += holder.getBoundingClientRect().top-180
      window.originalPostcardInput=holder.querySelector('[data-api-live] input')
    })
    await page.click('.postcard-hero-row button')
    await page.waitForFunction(() => document.querySelector('.postcard-hero-row .postcard-status').dataset.gl==='true')
    // Clicking the toggle can scroll it into view on mobile. Read the retained
    // layout copy after that scroll instead of clicking an earlier screen point.
    const point = selector => page.evaluate(selector => {
      const element=document.querySelector(`.postcard-hero-holder [data-munari-snapshot] ${selector}`)
      if(!element)throw new Error(`Missing retained layout control: ${selector}`)
      const r=element.getBoundingClientRect()
      return {x:r.x+r.width/2,y:r.y+r.height/2}
    },selector)
    const inputPoint=await point('input')
    await page.mouse.click(inputPoint.x,inputPoint.y)
    await page.waitForFunction(() => document.activeElement===window.originalPostcardInput)
    await page.keyboard.type('Still the same field')
    const stampPoint=await point('button')
    await page.mouse.click(stampPoint.x,stampPoint.y)
    await page.waitForFunction(() => document.querySelectorAll('[data-api-live] .postcard-postmark').length===1)
    await page.screenshot({path:path.join(output,`postcard-form-${width}-scene.png`)})
    await page.click('.postcard-hero-row button')
    await page.waitForFunction(() => document.querySelector('.postcard-hero-row .postcard-status').dataset.gl==='false')
    const result = await page.evaluate(() => ({
      sameInput:document.querySelector('.postcard-hero-holder [data-api-live] input')===window.originalPostcardInput,
      value:window.originalPostcardInput.value,
      stamps:document.querySelectorAll('[data-api-live] .postcard-postmark').length,
      horizontalOverflow:document.querySelector('.light-page').scrollWidth-document.querySelector('.light-page').clientWidth,
    }))
    assert.deepEqual(result,{sameInput:true,value:'Still the same field',stamps:1,horizontalOverflow:0})
    assert.deepEqual(errors,[])
    results.push({width,...result,errors})
    await writeFile(path.join(output,'postcard-form.json'),JSON.stringify(results,null,2))
    await page.close()
  }
  await writeFile(path.join(output,'postcard-form.json'),JSON.stringify(results,null,2))
  console.log(JSON.stringify(results))
} finally { await browser.close(); await server.close() }
