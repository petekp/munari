// Canvas refresh — the next capture must pick up changed pixels even when
// React leaves the markup alone and the Surface stays in the same place.

import assert from 'node:assert/strict'

export async function refreshPixels(page, base, engine) {
 await page.goto(`${base}/refresh.html?engine=${engine}`,{waitUntil:'load'})
 await page.waitForFunction(()=>{
  const pixels=window.__refresh?.read().pixels
  return pixels?.page?.[0]===255&&pixels?.scene?.[0]===255
 },{timeout:15_000})
 const before=await page.evaluate(()=>window.__refresh.read())
 assert.deepEqual(before.pixels,{page:[255,0,0,255],scene:[255,0,0,255]})
 await page.evaluate(()=>{window.__refresh.redraw('page');window.__refresh.redraw('scene');window.__refresh.refresh('page');window.__refresh.refresh('scene')})
 await page.waitForFunction(()=>{
  const pixels=window.__refresh.read().pixels
  return pixels.page?.[2]===255&&pixels.scene?.[2]===255
 },{timeout:15_000})
 const after=await page.evaluate(()=>window.__refresh.read())
 assert.deepEqual(after.pixels,{page:[0,0,255,255],scene:[0,0,255,255]})
 assert.deepEqual(after.markup,before.markup,'Canvas pixels must refresh even when the authored HTML key did not change')
 assert.deepEqual(after.state,before.state,'Source refresh must not create renderer readiness or presentation evidence')
 await page.evaluate(()=>{window.__refresh.redraw('page');window.__refresh.refresh('explicit')})
 const refreshedSource=after.sources.find(source=>source.label==='refresh-page')
 assert.ok(refreshedSource,'The mounted page source must remain observable after refresh')
 await page.waitForFunction(paints=>(window.__refresh.read().sources.find(source=>source.label==='refresh-page')?.paints??0)>paints,{},refreshedSource.paints)
 await page.evaluate(()=>window.__refresh.unmount())
 await page.waitForFunction(()=>window.__refresh.read().sources.length===0&&window.__refresh.read().pixels.page===null&&window.__refresh.read().pixels.scene===null)
 await page.evaluate(()=>window.__refresh.refresh('explicit'))
 const unmounted=await page.evaluate(()=>window.__refresh.read())
 assert.deepEqual(unmounted.sources,[])
 return {engine,before,after,unmounted}
}
