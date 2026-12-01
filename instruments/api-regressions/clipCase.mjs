// Clip cases — preparation rides the live node in its capture host, inside
// the page's clips, while the page still presents (decisions.md #63). Each
// case compares the riding host with the native page, pixel for pixel and box
// for box, and checks that input inside the clip lands and input outside it
// does not.
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import path from 'node:path'
import {pixels} from './pixels.mjs'
import {frameWait,pause,read} from './pageSteps.mjs'

// Chrome's native and captured raster edges differ under nonuniform scale.
// Pixels check clipping; a separate box comparison checks placement.
const POSITION_BUDGET_PX=0.25

export async function clipCase(page,kind,output){
    await page.waitForFunction(()=>window.__apiRegression.status?.supported)
    await pause(page,150)
    if(kind==='clip-dynamic'){await page.evaluate(()=>window.__apiRegression.setClipHeight(150));await frameWait(page)}
    // The clip belongs to the RIDING host, and preparation rides only for a
    // caret or a selection (decisions.md #63): a source nobody is
    // in keeps its live node on the page, where the page's own overflow already
    // clips it and there is no second box to get wrong. Focus is therefore this
    // case's precondition, and it is taken before the native shot so both
    // images carry the same focus ring.
    await page.$eval('#clip-inside',node=>node.focus())
    await frameWait(page)
    const clip=await page.$eval('#clipped-source',node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})
    // The case proves the RIDE: where the capture is placed and where it is
    // clipped. A form control's interior is the one thing it cannot compare,
    // because the compositor and drawElementImage raster a control's border
    // and glyphs differently under a non-uniform scale — measured on
    // clip-scaled, scale(1.2, 0.85): the button's outer box and the clip edges
    // matched row for row while its top border drew as 1 row plus a blend
    // natively and 2 full rows in the capture. Controls are left out,
    // with their focus ring; the source's fill, edges and clip still count.
    const controls=await page.$eval('#clipped-source',(node,clip)=>[...node.querySelectorAll('button,input,select,textarea')].map(el=>{const r=el.getBoundingClientRect(),ring=4;return {x:r.x-clip.x-ring,y:r.y-clip.y-ring,width:r.width+ring*2,height:r.height+ring*2}}),clip)
    // A source that is not live takes no paint for a DOM change while its host is
    // hidden (decisions.md #64). A swatch added now, after the focus paint, is
    // in the native shot and is in the capture only if preparation brings the
    // picture up to date. Without it the page and the picture never differ, so
    // a picture that stopped following would still match.
    await page.$eval('#clipped-source',node=>{const swatch=document.createElement('div');swatch.style.cssText='position:absolute;left:100px;top:60px;width:50px;height:40px;background:rgb(20,20,230)';node.append(swatch)})
    await frameWait(page)
    const native=await page.screenshot({clip,captureBeyondViewport:false,encoding:'base64'})
    if(kind==='clip-dynamic'){await page.evaluate(()=>window.__apiRegression.setClipHeight(180));await frameWait(page)}
    await page.evaluate(()=>window.__apiRegression.request(true))
    await page.waitForFunction(()=>window.__apiRegression.status?.isTransitioning&&document.getElementById('clipped-source').closest('[data-munari-parked]'))
    if(kind==='clip-dynamic'){await page.evaluate(()=>window.__apiRegression.setClipHeight(150));await frameWait(page)}
    const preparing=await page.screenshot({clip,captureBeyondViewport:false,encoding:'base64'})
    // Preparation aligns its texel footprint to the device grid (decision #44).
    // The native box supplies the independent center and requested size.
    const expectedBox=await page.evaluate(native=>{
      const dpr=devicePixelRatio,width=Math.round(native.width*dpr)/dpr,height=Math.round(native.height*dpr)/dpr
      return {x:Math.round((native.x+(native.width-width)/2)*dpr)/dpr,y:Math.round((native.y+(native.height-height)/2)*dpr)/dpr,width,height}
    },clip)
    const displacement=()=>page.$eval('#clipped-source',(node,expected)=>{
      const r=node.getBoundingClientRect()
      return Math.max(Math.abs(r.x-expected.x),Math.abs(r.y-expected.y),Math.abs(r.width-expected.width),Math.abs(r.height-expected.height))
    },expectedBox)
    const placementError=await displacement()
    assert.ok(placementError<=POSITION_BUDGET_PX,`${kind}: preparation moved ${placementError}px`)
    assert.equal((await read(page)).status.presentation,'page')
    const {mean:imageError,worstLine:error,unexpectedPixels,referenceFillPixels}=await pixels(page,native,preparing,controls,clip.width)
    await writeFile(path.join(output,`${kind}-native.png`),Buffer.from(native,'base64'))
    await writeFile(path.join(output,`${kind}-preparing.png`),Buffer.from(preparing,'base64'))
    assert.ok(referenceFillPixels>=1000,`${kind}: reference contains too little of the visible source`)
    assert.equal(unexpectedPixels,0,`${kind}: ${unexpectedPixels} pixels differ away from native raster edges`)
    let squareClipControl=null
    if(kind==='clip-rounded'){
      const previous=await page.$eval('#clipped-source',node=>{
        const host=node.closest('[data-munari-parked]'),outer=document.querySelector('#clip-outer'),r=node.getBoundingClientRect(),c=outer.getBoundingClientRect()
        const previous={clip:host.style.clipPath,radius:outer.style.borderRadius}
        host.style.clipPath=`inset(${Math.max(0,c.top-r.top)}px ${Math.max(0,r.right-c.right)}px ${Math.max(0,r.bottom-c.bottom)}px ${Math.max(0,c.left-r.left)}px)`
        outer.style.borderRadius='0'
        return previous
      })
      try{
        const faulty=await page.screenshot({clip,captureBeyondViewport:false,encoding:'base64'})
        squareClipControl=await pixels(page,native,faulty,controls,clip.width)
        assert.ok(squareClipControl.unexpectedPixels>0,'Rounded clipping check accepted a rectangular clip')
        await writeFile(path.join(output,`${kind}-square-control.png`),Buffer.from(faulty,'base64'))
      }finally{
        await page.$eval('#clipped-source',(node,previous)=>{node.closest('[data-munari-parked]').style.clipPath=previous.clip;document.querySelector('#clip-outer').style.borderRadius=previous.radius},previous)
      }
    }
    const negativeControls=[]
    for(const [x,y] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const previous=await page.$eval('#clipped-source',(node,[x,y])=>{const host=node.closest('[data-munari-parked]'),previous=host.style.translate;host.style.translate=`${x}px ${y}px`;return previous},[x,y])
      try{
        const error=await displacement()
        negativeControls.push({x,y,error})
        assert.ok(error>POSITION_BUDGET_PX,`${kind}: the placement check accepted a ${x},${y}px displacement`)
      }finally{await page.$eval('#clipped-source',(node,value)=>{node.closest('[data-munari-parked]').style.translate=value},previous)}
    }
    const inside=await page.$eval('#clip-inside',node=>{const r=node.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})
    const outside=await page.$eval('#clip-outside',node=>{const r=node.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})
    await page.mouse.click(inside.x,inside.y);await page.mouse.click(outside.x,outside.y)
    assert.equal(await page.evaluate(()=>window.__apiRegression.insideClicks),1)
    assert.equal(await page.evaluate(()=>window.__apiRegression.outsideClicks),0)
    await page.evaluate(()=>window.__apiRegression.releaseHold())
    await page.waitForFunction(()=>window.__apiRegression.status?.presentation==='scene')
    const after=await page.$eval('#clipped-source',node=>node.closest('[data-munari-parked]').style.clipPath)
    assert.equal(after,'','Preparation must release its clip before native scene input')
    return {placementError,pixelDifference:error,imageError,unexpectedPixels,referenceFillPixels,squareClipControl,negativeControls,insideClicks:1,outsideClicks:0,clipAfterHandoff:after}
}
