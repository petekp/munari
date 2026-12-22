// Disabled controls: a press in the scene reaches the same listeners as the same
// press on the page (decisions.md #138). The page run is the expected result.
// snapDOM relays its input; HTML-in-canvas takes the native route. Limit: no
// listener sits on content inside a control, which hears nothing from a relay.
import assert from 'node:assert/strict'

const CLICKABLE=['enabled','aria','legend']
const WITHHELD=['react-disabled','dom-disabled','checkbox','fieldset']

const centre=(page,id)=>page.$eval(`#${id}`,node=>{const r=node.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})

// The pointer has arrived once the point hits the control or, in the scene, the
// canvas that pointerMode="surfaces" arms on a move.
async function press(page,id,point){
  await page.mouse.move(900,650)
  await page.mouse.move(point.x-2,point.y)
  await page.mouse.move(point.x,point.y)
  await page.waitForFunction((id,{x,y})=>{
    const hit=document.elementFromPoint(x,y)
    return hit instanceof HTMLCanvasElement||Boolean(hit?.closest(`#${id}`))
  },{},id,point)
  await page.evaluate(()=>{window.__apiRegression.disabled.heard.length=0})
  await page.mouse.down();await page.mouse.up()
  await page.waitForFunction(()=>window.__apiRegression.disabled.heard.includes('pointerup card'))
  return page.evaluate(()=>window.__apiRegression.disabled.heard.slice())
}

export async function disabledCase(page){
  await page.waitForFunction(()=>window.__apiRegression.disabled.status?.presentation==='page')
  // Read on the page: in the scene the live node can rest off screen.
  const points={},onPage={}
  for(const id of [...CLICKABLE,...WITHHELD])points[id]=await centre(page,id)
  for(const id of [...CLICKABLE,...WITHHELD])onPage[id]=await press(page,id,points[id])
  for(const id of CLICKABLE)assert.ok(onPage[id].includes('React click card'),`apparatus: the page press on #${id} did not click: ${onPage[id]}`)
  for(const id of WITHHELD)assert.ok(onPage[id].includes('pointerdown card')&&!onPage[id].some(entry=>entry.includes('click')),`apparatus: the page press on #${id} heard ${onPage[id]}`)
  await page.evaluate(()=>window.__apiRegression.disabled.request(true))
  await page.waitForFunction(()=>{const {status}=window.__apiRegression.disabled;return status?.presentation==='scene'&&!status.isTransitioning})
  const inScene={}
  for(const id of [...CLICKABLE,...WITHHELD])inScene[id]=await press(page,id,points[id])
  assert.deepEqual(inScene,onPage,'a press in the scene must reach what the same press reaches on the page')
  assert.equal(await page.$eval('#checkbox',node=>node.checked),false)
  return {pressed:Object.keys(onPage).length}
}
