// Refused content — content that acts while it is cloned, before any strip
// can reach it, so a Surface holding it stays on the page.
//
// An outermost `svg` sets its window's handlers from its own event
// attributes: Chrome 159 set the live window's `onresize` from a copy's
// clone, and the copy's strip then cleared it. A clonable closed shadow tree
// is copied by every clone, where no strip can reach it, so its
// `<img onload>` ran again in each copy (2026-12-19). Under
// API_REGRESSIONS_FAULT=svg-window-handlers or clonable-shadow the content is
// copied, and the page-state assertion fails before the refusal assertion.
// The snapDOM engine leaves such content out of its own clone, for a capture
// that reaches it before the binding's refusal does. Under
// API_REGRESSIONS_FAULT=snapdom-clones-refused it clones it.
import assert from 'node:assert/strict'
import {frameWait,read} from './pageSteps.mjs'

const EDITS=3
const SETTLE_MS=500

/** snapDOM's own capture of content no Surface has refused yet leaves its clonable closed shadow host out. */
export async function engineRefusedContentCase(page,_kind,engine){
  assert.equal(engine,'snapdom')
  await page.waitForFunction(()=>window.__shadowLoads>=1)
  await page.evaluate(()=>window.__apiRegression.captureRefused())
  await page.evaluate(ms=>new Promise(resolve=>setTimeout(resolve,ms)),SETTLE_MS)
  const shadowLoads=await page.evaluate(()=>window.__shadowLoads)
  assert.equal(shadowLoads,1,'a snapDOM capture cloned a clonable closed shadow host, and its inline onload ran again')
  return {shadowLoads}
}

export async function refusedContentCase(page,kind,engine){
  await page.waitForFunction(()=>window.__apiRegression.status?.presentation==='scene')
  await page.evaluate(kind=>{window.__cloneLog?.push({t:Math.round(performance.now()),how:'step',name:'set',status:JSON.stringify(window.__apiRegression.status)});window.__apiRegression.setAttribute(kind)},kind)
  await frameWait(page)
  if(kind==='closed-shadow')await page.waitForFunction(()=>window.__shadowLoads>=1)
  // Set after the markup, so a handler the live svg itself sets is not the one checked.
  await page.evaluate(()=>{window.onresize=function pageResize(){};window.__pageResize=window.onresize})
  for(let i=0;i<EDITS;i++){await page.evaluate(i=>{window.__cloneLog?.push({t:Math.round(performance.now()),how:'step',name:'edit-'+i,status:JSON.stringify(window.__apiRegression.status)});window.__apiRegression.editText()},i);await frameWait(page);await frameWait(page)}
  await page.evaluate(ms=>new Promise(resolve=>setTimeout(resolve,ms)),SETTLE_MS)
  const observed=await page.evaluate(()=>({pageResizeKept:window.onresize===window.__pageResize,shadowLoads:window.__shadowLoads??0}))
  assert.equal(observed.pageResizeKept,true,`a copy replaced or cleared the page's window.onresize (${engine})`)
  if(kind==='closed-shadow'){const log=await page.evaluate(()=>window.__cloneLog);console.log('DIAG closed-shadow',engine,observed.shadowLoads===1?'pass':'HIT',observed.shadowLoads,JSON.stringify(log))}
  if(kind==='closed-shadow'&&engine!=='snapdom')assert.equal(observed.shadowLoads,1,`a copy ran the closed shadow tree's inline onload (${engine})`)
  const {status}=await read(page)
  assert.equal(status.reason,'unsupported-content',`reason: ${status.reason}`)
  assert.equal(status.presentation,'page')
  return {...observed,reason:status.reason}
}
