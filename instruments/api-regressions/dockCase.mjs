// Dock case — two capture canvases docked inside a size container, loaded
// four times, must not crash Chrome's renderer.
import assert from 'node:assert/strict'
import {setChromeViewport} from '../chromeViewport.mjs'
import {ANSWER_MS} from './pageSteps.mjs'

// The fixture's dock crashes Chrome 153–157's renderer unless the library docks
// with insertBefore (platform.md #35). On the site it crashed on loads after
// the first in one browser, so each load is a new tab of the same browser. A
// crash fires the page's 'error' event or leaves an evaluate unanswered.
const DOCK_LOADS=4
const DOCKED_PARTS=2
const DOCK_SETTLE_MS=2500
const isCrash=error=>/crash|Session closed|Target closed|detached/i.test(String(error))
async function dockLoad(page,url,load){
  let crashed=false
  page.on('error',()=>{crashed=true})
  await page.evaluateOnNewDocument(()=>{
    const start=performance.now()
    new MutationObserver((_,observer)=>{
      if([...document.querySelectorAll('#size-container canvas')].some(canvas=>canvas.layoutSubtree)){window.__dockedMs=performance.now()-start;observer.disconnect()}
    }).observe(document,{childList:true,subtree:true})
  })
  let docked=null
  try{
    await page.goto(`${url}/?case=dock-in-size-container`,{waitUntil:'load'})
    await new Promise(resolve=>setTimeout(resolve,DOCK_SETTLE_MS))
    const answer=await Promise.race([page.evaluate(()=>({docked:window.__dockedMs??null,sources:[...document.querySelectorAll('#size-container canvas')].filter(canvas=>canvas.layoutSubtree).length})),new Promise(resolve=>setTimeout(()=>resolve(null),ANSWER_MS))])
    if(answer===null)crashed=true
    else docked=answer
  }catch(error){
    if(!crashed&&!isCrash(error))throw error
    crashed=true
  }
  return {load,crashed,dockedMs:docked?.docked??null,sources:docked?.sources??null}
}
export async function dockInSizeContainer(page,url){
  const loads=[await dockLoad(page,url,1)]
  for(let load=2;load<=DOCK_LOADS;load++){
    const tab=await page.browser().newPage()
    try{await setChromeViewport(tab,{width:960,height:700});await tab.bringToFront();loads.push(await dockLoad(tab,url,load))}
    finally{await tab.close().catch(()=>{})}
  }
  for(const entry of loads)if(!entry.crashed)assert.equal(entry.sources,DOCKED_PARTS,`load ${entry.load} docked ${entry.sources} capture canvases`)
  assert.deepEqual(loads.filter(entry=>entry.crashed).map(entry=>entry.load),[],`The renderer crashed: ${JSON.stringify(loads)}`)
  return {case:'dock-in-size-container',engine:'html-in-canvas',loads}
}
