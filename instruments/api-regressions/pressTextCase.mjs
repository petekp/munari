// Press text: a press, a repeated press, a drag and a shift-press in the scene
// select what they select on the page (decisions.md #141). The page run is the
// expected result. Both engines take the relay, which the fixture forces for
// HTML-in-canvas. Limits: every gesture stays on left-to-right text it began on,
// and only Chrome runs here.
import assert from 'node:assert/strict'

const FROM=6,TO=12
const GESTURES={
  press:{},'double press':{count:2},'triple press':{count:3},
  drag:{to:TO},'drag back':{from:TO,to:FROM},'double drag':{count:2,to:TO},'triple drag':{count:3,to:TO},
  'shift-press':{shiftTo:[TO]},'shift-press back':{from:TO,shiftTo:[FROM]},
  // The second shift-press lands inside the selection the first one made.
  'shift-press inside':{shiftTo:[TO,FROM+2]},
  tap:{touch:true},'double tap':{touch:true,count:2},'triple tap':{touch:true,count:3},
}
const TARGETS=['input','area','text','editable','unselectable','prevents','boxed','after','half','covered','button','picture','drawing']

const layoutOf=page=>page.evaluate(ids=>({
  pitch:document.getElementById('ruler').getBoundingClientRect().width/10,
  boxes:Object.fromEntries(ids.map(id=>{const {x,y}=document.getElementById(id).getBoundingClientRect();return [id,{x,y}]})),
}),[...TARGETS,'away'])
// A quarter into the character, so rounding never decides the side of it.
const pointOf=({pitch,boxes},id,index)=>({x:boxes[id].x+5+(index+0.25)*pitch,y:boxes[id].y+15})

// The relay clicks after a press has done everything else, as the browser does.
const waitForClicks=(page,count)=>page.waitForFunction(count=>window.__pressClicks>=count,{timeout:5000},count)

const readSelection=page=>page.evaluate(()=>{
  const active=document.activeElement,selection=getSelection()
  if(active instanceof HTMLInputElement||active instanceof HTMLTextAreaElement)return {active:active.id,range:[active.selectionStart,active.selectionEnd]}
  // Two presses at the end of a line can select its break, which is no text.
  const text=String(selection).trim()
  return {active:active?.id||active?.localName,text,caret:text===''&&selection.anchorNode?selection.anchorNode.parentElement?.id+':'+selection.anchorOffset:null}
})

async function reset(page,layout,input=page.mouse){
  // A press elsewhere, so this gesture's presses are not counted with the last one's.
  // Chrome counts taps apart from clicks.
  const away=pointOf(layout,'away',1)
  if(input===page.touchscreen)await input.tap(away.x,away.y)
  else await input.click(away.x,away.y)
  await page.evaluate(()=>{
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
    for(const field of document.querySelectorAll('#input,#area'))field.setSelectionRange(0,0)
    getSelection().removeAllRanges()
    window.__pressClicks=0
  })
}

async function gesture(page,layout,id,{from=FROM,to,count=1,shiftTo=[],touch}){
  await reset(page,layout,touch?page.touchscreen:page.mouse)
  const start=pointOf(layout,id,from)
  if(touch){
    for(let tap=0;tap<count;tap++)await page.touchscreen.tap(start.x,start.y)
    await waitForClicks(page,count)
    return readSelection(page)
  }
  await page.mouse.move(start.x,start.y)
  for(let press=1;press<=count;press++){
    await page.mouse.down({clickCount:press})
    if(press<count||to===undefined)await page.mouse.up({clickCount:press})
  }
  if(to!==undefined){
    const end=pointOf(layout,id,to)
    await page.mouse.move((start.x+end.x)/2,start.y);await page.mouse.move(end.x,end.y)
    await page.mouse.up({clickCount:count})
  }
  for(const index of shiftTo){
    const end=pointOf(layout,id,index)
    await page.keyboard.down('Shift');await page.mouse.click(end.x,end.y);await page.keyboard.up('Shift')
  }
  await waitForClicks(page,count+shiftTo.length)
  return readSelection(page)
}

async function gestureAll(page,layout){
  const selected={}
  for(const id of TARGETS)for(const [name,steps] of Object.entries(GESTURES))selected[`${name} on #${id}`]=await gesture(page,layout,id,steps).catch(cause=>{throw new Error(`a ${name} on #${id} did not finish`,{cause})})
  return selected
}

/** The code that selects text loads late, so the first tap on a phone comes before it. */
async function tapBeforeCodeLoads(page,layout){
  let holdRequest=()=>{}
  const held=new Promise((resolve,reject)=>{
    holdRequest=resolve
    setTimeout(()=>reject(new Error('apparatus: the tap asked for no text code, so it had loaded before')),5000).unref()
  })
  const onRequest=request=>{if(request.url().includes('/textPlacement.ts'))holdRequest(request);else request.continue()}
  await page.setRequestInterception(true)
  page.on('request',onRequest)
  const at=pointOf(layout,'input',FROM)
  await page.touchscreen.tap(at.x,at.y)
  const request=await held
  assert.deepEqual(await readSelection(page),{active:'input',range:[0,0]},'apparatus: the tap was placed before its code loaded')
  await request.continue()
  await page.waitForFunction(from=>document.getElementById('input').selectionStart===from,{timeout:5000},FROM).catch(cause=>{throw new Error('press-text: a tap made before the code loaded must still place its caret',{cause})})
  page.off('request',onRequest)
  await page.setRequestInterception(false)
}

/** What a drag changes on the page outside Munari's two hosts and snapDOM's own nodes. */
async function dragRecords(page,layout,id){
  await reset(page,layout)
  const start=pointOf(layout,id,1)
  await page.mouse.move(start.x,start.y);await page.mouse.down()
  await page.evaluate(()=>{
    const ours=node=>node instanceof Element&&node.hasAttribute('data-snapdom-internal')
    const describe=node=>node instanceof Element?node.localName+[...node.attributes].map(({name})=>`[${name}]`).join(''):node.nodeName
    const seen=window.__dragRecords=[]
    const note=records=>{for(const {type,target,attributeName,addedNodes,removedNodes} of records){
      if(target instanceof Element&&target.closest('[data-munari-parked],[data-munari-page],[data-snapdom-internal]'))continue
      const nodes=[...addedNodes,...removedNodes]
      if(type==='childList'&&nodes.every(ours))continue
      seen.push(`${describe(target)} ${type==='attributes'?'@'+attributeName:nodes.map(describe).join(',')}`)
    }}
    const observer=new MutationObserver(note)
    observer.observe(document,{subtree:true,childList:true,attributes:true,characterData:true})
    window.__endDragRecords=()=>{note(observer.takeRecords());observer.disconnect();return seen}
  })
  for(let index=2;index<=TO;index++){
    const {x,y}=pointOf(layout,id,index)
    await page.mouse.move(x,y)
    await page.waitForFunction(length=>{
      const {activeElement}=document
      const selected=activeElement instanceof HTMLInputElement?activeElement.selectionEnd-activeElement.selectionStart:String(getSelection()).length
      return selected===length
    },{timeout:5000},index-1)
  }
  const records=await page.evaluate(()=>window.__endDragRecords())
  await page.mouse.up()
  return records
}

export async function pressTextCase(page){
  await page.waitForFunction(()=>window.__apiRegression.pressText.status?.presentation==='page')
  const layout=await layoutOf(page)
  await page.evaluate(()=>{
    window.__pressClicks=0
    document.getElementById('card').addEventListener('click',()=>{window.__pressClicks++},{capture:true})
  })
  const onPage=await gestureAll(page,layout)
  assert.deepEqual(onPage['press on #input'].range,[FROM,FROM],'apparatus: the page press did not land on the character it aimed at')
  assert.equal(onPage['drag on #text'].text,'text t','apparatus: the page drag did not select the characters it crossed')
  await reset(page,layout)
  // A mouse over the Surface would load the text code before the first tap.
  await page.mouse.move(900,650)
  await page.evaluate(()=>window.__apiRegression.pressText.request(true))
  await page.waitForFunction(()=>{const {status}=window.__apiRegression.pressText;return status?.presentation==='scene'&&!status.isTransitioning})
  await page.evaluate(()=>document.getElementById('input').setSelectionRange(0,0))
  await tapBeforeCodeLoads(page,layout)
  const inScene=await gestureAll(page,layout)
  for(const name of Object.keys(onPage))assert.deepEqual(inScene[name],onPage[name],`a ${name} in the scene must select what it selects on the page`)
  for(const id of ['input','text'])assert.deepEqual(await dragRecords(page,layout,id),[],`a drag on #${id} changed the page outside Munari's own nodes`)
  // Windows and Linux keep the end the selection began at. macOS moves the nearer one.
  const [start]=onPage['shift-press inside on #input'].range
  return {gestures:Object.keys(onPage).length,shiftPressInside:start===FROM?'keeps the first end':'moves the nearer end'}
}
