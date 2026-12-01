// Canvas-drawn ink masks against the native text they stand for: the Light headline's
// distance-field source (lightRelief.ts) and the lamp headline's sharp channel (lampMask.ts).
// Canvas text takes its optical size and variation settings from the canvas element's computed
// style, so a mask drawn on a detached canvas drew Bodoni Moda with heavier hairlines than the
// page's own text: alpha sum 1.17x and edge energy 1.45x native (2026-12-01, Light headline).
// Each case compares the real module's output with a screenshot of the same heading at device
// pixel ratio 1, the native text drawn black on white with every other element hidden.
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'vite'
import puppeteer from 'puppeteer-core'
import {setChromeViewport} from '../chromeViewport.mjs'
import {requireChrome} from '../findChrome.mjs'

// The 0.95-1.05 range matches the other sharpness checks (decision #56).
const RANGE=[.95,1.05]
const output=process.env.INK_OUTPUT??path.join(tmpdir(),'munari-ink-masks')
await mkdir(output,{recursive:true})
const cases=[
  {name:'light',url:'/?scene=light&framed',heading:'.light-masthead-title',ready:'[data-headline-ready], .light-masthead-title',
    build:async()=>{
      const {buildInkMask}=await import('/src/scenes/light/lightRelief.ts')
      const title=document.querySelector('.light-masthead-title')
      const mask=buildInkMask(document.documentElement,[...title.children])
      return mask&&{alpha:mask.alpha,width:mask.width,height:mask.height,rect:mask.rect}
    }},
  {name:'lamp',url:'/?scene=lamp&framed',heading:'.lamp-headline',ready:'.lamp-headline',
    build:async()=>{
      const {buildHeadlineMask}=await import('/src/scenes/lamp/lampMask.ts')
      const lines=[...document.querySelectorAll('.lamp-headline > span')]
      const mask=buildHeadlineMask(lines)
      if(!mask)return null
      const {width,height}=mask.canvas,data=mask.canvas.getContext('2d').getImageData(0,0,width,height).data
      const alpha=new Uint8Array(width*height)
      for(let i=0;i<alpha.length;i++)alpha[i]=data[i*4]
      return {alpha,width,height,rect:mask.rect}
    }},
]
const server=await createServer({root:path.resolve(import.meta.dirname,'../../apps/lab'),cacheDir:path.join(output,'.vite'),logLevel:'warn',server:{host:'127.0.0.1',port:0}})
await server.listen()
const browser=await puppeteer.launch({executablePath:requireChrome(),headless:process.env.HEADED!=='1',defaultViewport:null,signal:AbortSignal.timeout(60_000)})
const results={}
try{
  for(const item of cases){
    const page=await browser.newPage()
    await setChromeViewport(page,{width:1440,height:1000,deviceScaleFactor:1})
    await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}])
    await page.goto('http://127.0.0.1:'+server.httpServer.address().port+item.url,{waitUntil:'load'})
    await page.waitForSelector(item.heading)
    await page.evaluate(()=>document.fonts.ready)
    const mask=await page.evaluate(async build=>{
      const mask=await (0,eval)('('+build+')')()
      return mask&&{...mask,alpha:[...mask.alpha]}
    },item.build.toString())
    assert.ok(mask,item.name+': the mask builder returned nothing')
    await page.addStyleTag({content:'html,body{background:#fff!important;background-image:none!important}body *{visibility:hidden!important}canvas{display:none!important}'+item.heading+',\n'+item.heading+' *{visibility:visible!important;color:#000!important;-webkit-text-fill-color:#000!important;text-shadow:none!important;opacity:1!important}'})
    const box=await page.$eval(item.heading,element=>element.getBoundingClientRect().toJSON())
    const clip={x:Math.max(0,Math.floor(box.x-24)),y:Math.max(0,Math.floor(box.y-24)),width:Math.ceil(box.width+48),height:Math.ceil(box.height+48)}
    const png=await page.screenshot({clip,captureBeyondViewport:false,encoding:'base64'})
    const measured=await page.evaluate(async({png,mask})=>{
      const image=await createImageBitmap(new Blob([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],{type:'image/png'}))
      const canvas=new OffscreenCanvas(image.width,image.height),context=canvas.getContext('2d')
      context.drawImage(image,0,0)
      const pixels=context.getImageData(0,0,image.width,image.height).data
      const native=new Uint8Array(image.width*image.height)
      for(let i=0;i<native.length;i++)native[i]=255-pixels[i*4]
      const sum=values=>values.reduce((total,value)=>total+value,0)
      const edges=(values,width,height)=>{let total=0;for(let y=0;y<height-1;y++)for(let x=0;x<width-1;x++){const i=y*width+x;total+=Math.abs(values[i+1]-values[i])+Math.abs(values[i+width]-values[i])}return total}
      return {
        devicePixelRatio,
        alphaSum:{mask:sum(mask.alpha),native:sum(native)},
        edgeEnergy:{mask:edges(mask.alpha,mask.width,mask.height),native:edges(native,image.width,image.height)},
      }
    },{png,mask})
    assert.equal(measured.devicePixelRatio,1,item.name+': the comparison needs device pixel ratio 1')
    const ratios={alphaSum:measured.alphaSum.mask/measured.alphaSum.native,edgeEnergy:measured.edgeEnergy.mask/measured.edgeEnergy.native}
    results[item.name]={...measured,ratios}
    await page.close()
  }
  console.log(JSON.stringify(results,null,1))
  for(const [name,{ratios}] of Object.entries(results))for(const [metric,ratio] of Object.entries(ratios))
    assert.ok(ratio>=RANGE[0]&&ratio<=RANGE[1],name+' ink '+metric+' ratio '+ratio.toFixed(3)+' against native text, expected '+RANGE.join('-'))
}finally{
  await browser.close().catch(()=>{})
  await server.close()
}
