// Light staging checks — the page at phone widths, the headline canvas under
// scroll, and the lamp in a frame scaled as the overview scales a demo, run by
// probe:light.
//
// The overview scales a demo's iframe by a CSS transform (720 CSS px shown
// in 390). A lamp sized from the parent's viewport covered half the frame
// (measured 2026-12-15). Light is not on the overview, so the check scales a
// frame of its own.
import assert from 'node:assert/strict'
import path from 'node:path'
import {setChromeViewport} from '../chromeViewport.mjs'

export async function checkStaging(page,results,{labUrl,output}){
  results.lightResize={}
  for(const width of [390,320]){
    await setChromeViewport(page,{width,height:844})
    await page.waitForFunction(()=>window.__lightMaterial.values.resolution.value.x===document.querySelector('.light-page').clientWidth&&window.__lightMaterial.values.inkRect.value.z<innerWidth+100)
    results.lightResize[width]={overflow:await page.evaluate(()=>document.querySelector('.light-page').scrollWidth>innerWidth)}
    assert.equal(results.lightResize[width].overflow,false)
    await page.screenshot({path:path.join(output,`light-${width}.png`)})
  }
  // Assigning a canvas's width clears it even at an unchanged size, so a scroll
  // that keeps the headline whole must move its crop without resizing it.
  await setChromeViewport(page,{width:390,height:360})
  await page.waitForFunction(()=>window.__lightMaterial.values.resolution.value.x===document.querySelector('.light-page').clientWidth)
  await new Promise(resolve=>setTimeout(resolve,500))
  results.headlineScroll=await page.evaluate(async()=>{
    const canvas=document.querySelector('canvas.light-headline-canvas'),scroller=document.querySelector(':not([data-lamp-capture]) > .light-page')
    const width=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,'width')
    // A frame draws by taking the WebGPU canvas texture, or by drawing on the WebGL 2 fallback.
    const context=canvas.getContext('webgpu')??canvas.getContext('webgl2'),method='getCurrentTexture' in context?'getCurrentTexture':'drawElements',draw=context[method]
    let resizes=0,draws=0
    Object.defineProperty(canvas,'width',{configurable:true,get(){return width.get.call(this)},set(value){resizes++;width.set.call(this,value)}})
    context[method]=function(...args){draws++;return draw.apply(this,args)}
    const range=scroller.scrollHeight-scroller.clientHeight
    for(let step=1;step<=10;step++){scroller.scrollTop=Math.min(range,step*2);await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))}
    delete canvas.width;delete context[method]
    const heading=document.querySelector(':not([data-lamp-capture]) > .light-page .light-masthead-title').getBoundingClientRect()
    return {resizes,draws,scrolled:scroller.scrollTop,whole:heading.top>=0&&heading.bottom<=innerHeight}
  })
  assert.ok(results.headlineScroll.scrolled>=10&&results.headlineScroll.whole&&results.headlineScroll.draws>0,`The headline scroll check needs a scroll that keeps the heading whole and draws it: ${JSON.stringify(results.headlineScroll)}`)
  assert.equal(results.headlineScroll.resizes,0,'Scrolling must not resize the headline canvas')
  await page.evaluate(()=>{document.querySelector(':not([data-lamp-capture]) > .light-page').scrollTop=0})
  // The lamp canvas must cover the scaled frame's whole visible width, not the
  // parent's width read as the frame's own. The parent is one of the lab's
  // pictures: it has the lab's origin, which the lamp needs to read the frame.
  await setChromeViewport(page,{width:390,height:844})
  await page.goto(new URL('/thumbs/genie.jpg',labUrl('light')).href,{waitUntil:'load'})
  await page.evaluate(({url,width,shown})=>{
    const frame=document.createElement('iframe')
    frame.src=url
    Object.assign(frame.style,{position:'absolute',left:'0',top:'0',width:`${width}px`,height:'1200px',border:'0',transformOrigin:'0 0',transform:`scale(${shown/width})`})
    document.body.replaceChildren(frame)
  },{url:labUrl('light'),width:720,shown:390})
  const stageHandle=await page.waitForSelector('iframe')
  const stage=await stageHandle.contentFrame()
  await stage.waitForFunction(()=>document.querySelector('.light-page')?.dataset.pageReady==='true'&&document.querySelector('.light-scene canvas'))
  await stage.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  results.stage=await stage.evaluate(()=>{
    const box=selector=>{const rect=document.querySelector(selector).getBoundingClientRect();return {left:rect.left,right:rect.right}}
    return {scale:frameElement.getBoundingClientRect().width/frameElement.offsetWidth,page:box('.light-page'),bulb:box('.light-scene canvas')}
  })
  await page.screenshot({path:path.join(output,'stage-390.png')})
  assert.ok(results.stage.scale<.9,'The frame must be shown smaller than its own width')
  assert.ok(results.stage.bulb.left<=results.stage.page.left+1&&results.stage.bulb.right>=results.stage.page.right-1,'The lamp canvas must cover the scaled frame\'s visible width')
}
