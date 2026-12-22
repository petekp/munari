// Press focus: a press in the scene moves focus when and where the same press
// on the page moves it, with the same events in the same order (decisions.md
// #139). The page run is the expected result. Both engines take the relay, which
// the fixture forces for HTML-in-canvas. Limit: the text selection and caret are
// not compared, because a relayed press places neither.
import assert from 'node:assert/strict'

const TARGETS=['text','area','button','toolbar','pointer-toolbar','disables','label-for','label-around','label-disabled','tabbox','plain','editable','moves-down','moves-click','select',
  'readonly-select','label-stops','held-off','label-tab']

// Near the left edge, so a press on a label misses the control inside it.
const pointOf=(page,id)=>page.$eval(`#${id}`,node=>{const r=node.getBoundingClientRect();return {x:r.x+12,y:r.y+r.height/2}})

async function press(page,id,input,{x,y}){
  await page.mouse.move(900,650)
  if(input==='mouse'){
    await page.mouse.move(x,y)
    await page.waitForFunction(({x,y})=>{
      const hit=document.elementFromPoint(x,y)
      return hit instanceof HTMLCanvasElement||Boolean(hit?.closest('#card'))
    },{},{x,y})
  }
  await page.evaluate(()=>window.__apiRegression.pressFocus.reset())
  if(input==='mouse')await page.mouse.down()
  const touch=input==='touch'?await page.touchscreen.touchStart(x,y):null
  await page.waitForFunction(()=>window.__apiRegression.pressFocus.heard.some(entry=>entry.startsWith('pointerdown')))
  // A mouse press on #disables is over once its control is disabled under it.
  if(input==='mouse'&&id==='disables')await page.waitForFunction(()=>document.getElementById('disables').disabled)
  const held=await page.evaluate(()=>document.activeElement?.id||document.activeElement?.localName)
  if(touch)await touch.end();else await page.mouse.up()
  // Every press ends in a click, except on a control that is or gets disabled.
  const last=id==='disables'?'blur disables':id==='held-off'?'pointerup ':'click '
  await page.waitForFunction(last=>window.__apiRegression.pressFocus.heard.some(entry=>entry.startsWith(last)),{},last).catch(async cause=>{
    const seen=await page.evaluate(()=>({presentation:window.__apiRegression.pressFocus.status?.presentation,heard:window.__apiRegression.pressFocus.heard}))
    const unclicked=last==='click '&&seen.heard.some(entry=>entry.startsWith('mouseup '))
    throw Object.assign(new Error(`press-focus: a ${input} ${id} press was not followed by "${last.trim()}": ${JSON.stringify(seen)}`,{cause}),{unclicked})
  })
  return page.evaluate(held=>{
    const active=document.activeElement
    return {
      held,
      active:active?.id||active?.localName,
      ring:Boolean(active&&active!==document.body&&active.matches(':focus-visible')&&!active.hasAttribute('data-pointer-focus')),
      heard:window.__apiRegression.pressFocus.heard.slice(),
    }
  },held)
}

// The page's select opens its native picker, which sends a second release that
// no relayed press can.
const throughClick=result=>({...result,heard:result.heard.slice(0,result.heard.findIndex(entry=>entry.startsWith('click '))+1)})

// Chrome on CI twice in about 90 snapDOM runs took a page press to `mouseup` and
// sent no `click` (2026-12-22, cause unknown, not reproduced in 6000 presses on
// a Mac). Such a press is no record of what the page does, so the page run takes
// it again, once. A relayed press gets no second try.
async function pressOnPage(page,id,input,point){
  try{return await press(page,id,input,point)}
  catch(error){
    if(!error.unclicked)throw error
    console.log(error.message)
    return press(page,id,input,point)
  }
}

async function pressAll(page,points,pressOnce){
  const pressed={}
  for(const input of ['mouse','touch'])for(const id of TARGETS){
    const result=await pressOnce(page,id,input,points[id])
    pressed[`${input} ${id}`]=id==='select'?throughClick(result):result
  }
  return pressed
}

export async function pressFocusCase(page){
  await page.waitForFunction(()=>window.__apiRegression.pressFocus.status?.presentation==='page')
  // Read on the page: in the scene the live node can rest off screen.
  const points={}
  for(const id of TARGETS)points[id]=await pointOf(page,id)
  const onPage=await pressAll(page,points,pressOnPage)
  assert.equal(onPage['mouse text'].held,'text','apparatus: the page press on #text did not focus it at the down')
  assert.equal(onPage['touch text'].held,'prior','apparatus: the page touch on #text focused it before it lifted')
  assert.equal(onPage['touch text'].active,'text','apparatus: the page touch on #text did not focus it')
  await page.evaluate(()=>window.__apiRegression.pressFocus.request(true))
  await page.waitForFunction(()=>{const {status}=window.__apiRegression.pressFocus;return status?.presentation==='scene'&&!status.isTransitioning})
  const inScene=await pressAll(page,points,press)
  for(const name of Object.keys(onPage))assert.deepEqual(inScene[name],onPage[name],`a ${name} press in the scene must move focus as it does on the page`)
  return {pressed:Object.keys(onPage).length}
}
