// Element source case — an element built outside React reaches the scene from
// inside its one source host.
import assert from 'node:assert/strict'
import {read} from './pageSteps.mjs'

export async function elementSourceCase(page){
  await page.waitForFunction(()=>window.__apiRegression.status?.presentation==='scene')
  const isDrawn=()=>{const [red,,blue]=window.__apiRegression.centerPixel;return red<60&&blue>190}
  await page.waitForFunction(isDrawn,{timeout:10000}).catch(()=>{})
  assert.ok(await page.evaluate(isDrawn),`an adopted element must reach the scene: ${JSON.stringify((await read(page)).centerPixel)}`)
  const result=await page.evaluate(()=>{
    const hosts=[...document.querySelectorAll('[data-munari-surface="element-source"]')]
    return {sourceHosts:hosts.length,holdsElement:hosts.some(host=>host.contains(document.getElementById('element-source-content')))}
  })
  assert.deepEqual(result,{sourceHosts:1,holdsElement:true})
  return result
}
