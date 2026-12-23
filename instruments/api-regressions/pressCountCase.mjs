// Press count: presses in a row in the scene carry the same `detail`, and the same
// `dblclick`, as on the page (decisions.md #142). The page run is the expected
// result, on both bindings and both engines. Each input carries its own time, so a
// slow machine changes no count.
//
// Limits: DevTools input tells Chrome a mouse press's count. The page run therefore
// checks which events a count sends, and not Chrome's own limits for a mouse. Chrome
// counts the taps itself.
import assert from 'node:assert/strict'

const HOLD_MS=40
// A finger that slides rests this long before it lifts. Chrome takes a slide that lifts
// within 80 ms of its last move for a flick, and on Linux, Windows and Android it drops
// a tap that stops the flick's momentum.
const REST_MS=100
const on=(id,step={})=>({id,after:200,count:1,...step})
const twice=id=>[on(id),on(id,{count:2})]
const right={button:'right'}
const MOUSE={
  'four presses':[on('text'),on('text',{count:2}),on('text',{count:3}),on('text',{count:4})],
  'a double press on a button':twice('button'),
  'a press on each of two elements':[on('left'),on('right',{count:2})],
  'a double press released on another element':[on('left'),on('left',{count:2,releasedOn:'right'})],
  'a double press that slides':[on('text'),on('text',{count:2,slide:30})],
  'a double press with mousedown prevented':twice('prevents-mousedown'),
  'a double press with pointerdown prevented':twice('prevents-pointerdown'),
  'a double press on a disabled button':twice('disabled'),
  'a slow second press':[on('text'),on('text',{after:700})],
  'a second press farther away':[on('text'),on('text',{dx:12})],
  'a double press of the right button':[on('text',right),on('text',{...right,count:2})],
  'a left press, then a right one':[on('text'),on('text',right)],
}
const TOUCH={
  'four taps':[on('text'),on('text'),on('text'),on('text')],
  'a tap on each of two elements':[on('left'),on('right')],
  'a double tap with pointerdown prevented':twice('prevents-pointerdown'),
  'a slow second tap':[on('text'),on('text',{after:500})],
  'a second tap farther away':[on('text'),on('text',{dx:30})],
  'a slide, then a tap':[on('text',{slide:24}),on('text')],
  'a slide out and back, then a tap':[on('text',{slide:30,returns:true}),on('text')],
}
const DOUBLE=MOUSE['a press on each of two elements']

/** Where to press each element. #left and #right are pressed 4 px apart, on either side of their shared edge. */
const pointsOf=page=>page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('#card [id]')].map(node=>{
  const {left,right,y,height}=node.getBoundingClientRect()
  const x=node.id==='left'?right-2:node.id==='right'?left+2:left+34
  return [node.id,{x,y:y+height/2}]
})))
/** The canvas takes the pointer a frame after it comes over a Surface in the scene, and gives it back after a landing. */
const pointerRouted=(page,point)=>page.waitForFunction(({x,y})=>{
  const inScene=window.__apiRegression.pressCount.presentation==='scene'
  return document.elementFromPoint(x,y) instanceof HTMLCanvasElement===inScene
},{timeout:5000},point)

/** Sends presses at stated times. Chrome takes an input's own time for the event's. */
function inputOf(page,cdp,points){
  let clock=0
  const send=(method,event)=>cdp.send(`Input.${method}`,{...event,timestamp:clock/1000})
  return {
    startNow(){clock=Math.max(clock+50,Date.now())},
    async press({id,count,button='left',releasedOn=id,dx=0,slide=0,returns=false},touch){
      const from={x:points[id].x+dx,y:points[id].y},to={x:points[releasedOn].x+dx+slide,y:points[releasedOn].y}
      const moves=to.x!==from.x
      if(!touch){
        await send('dispatchMouseEvent',{type:'mouseMoved',...from})
        await pointerRouted(page,from)
      }
      const downAt=clock
      if(touch){
        await send('dispatchTouchEvent',{type:'touchStart',touchPoints:[from]})
        clock+=HOLD_MS
        if(moves)await send('dispatchTouchEvent',{type:'touchMove',touchPoints:[to]})
        if(returns)await send('dispatchTouchEvent',{type:'touchMove',touchPoints:[from]})
        if(moves)clock+=REST_MS
        await send('dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      }else{
        const held={button,clickCount:count}
        await send('dispatchMouseEvent',{type:'mousePressed',...from,...held})
        clock+=HOLD_MS
        if(moves)await send('dispatchMouseEvent',{type:'mouseMoved',...to,button,buttons:button==='right'?2:1})
        await send('dispatchMouseEvent',{type:'mouseReleased',...to,...held})
      }
      return downAt
    },
    setTime(time){clock=time},
  }
}

/** What the content hears of `steps`. A last press elsewhere shows that all of it has arrived, and ends the count. */
async function heardFrom(page,input,steps,{touch=false,between}={}){
  await page.evaluate(()=>{window.__apiRegression.pressCount.heard.length=0})
  input.startNow()
  let downAt=null
  for(const step of steps){
    if(downAt!==null){
      await between?.()
      input.setTime(downAt+step.after+(touch?HOLD_MS:0))
    }
    downAt=await input.press(step,touch)
  }
  input.startNow()
  await input.press(on('away'),touch)
  await page.waitForFunction(()=>window.__apiRegression.pressCount.heard.some(entry=>entry.startsWith('click')&&entry.endsWith(' away')),{timeout:5000})
  const heard=await page.evaluate(()=>window.__apiRegression.pressCount.heard.slice())
  return heard.slice(0,heard.findIndex(entry=>entry.endsWith(' away')))
}

async function heardAll(page,input){
  const heard={}
  for(const [name,steps] of Object.entries(MOUSE))heard[name]=await heardFrom(page,input,steps)
  for(const [name,steps] of Object.entries(TOUCH))heard[name]=await heardFrom(page,input,steps,{touch:true})
  return heard
}

async function present(page,presentation){
  await page.evaluate(inScene=>window.__apiRegression.pressCount.request(inScene),presentation==='scene')
  await page.waitForFunction(wanted=>window.__apiRegression.pressCount.presentation===wanted,{},presentation)
}

export async function pressCountCase(page){
  await page.waitForFunction(()=>window.__apiRegression.pressCount.presentation==='page'&&document.getElementById('card')!==null)
  const cdp=await page.createCDPSession()
  const input=inputOf(page,cdp,await pointsOf(page))
  const onPage=await heardAll(page,input)
  assert.deepEqual(onPage['four taps'].filter(entry=>entry.startsWith('mousedown')),[1,2,3,1].map(count=>`mousedown ${count} text`),'apparatus: Chrome did not count the taps')
  assert.deepEqual(onPage['a slow second tap'].filter(entry=>entry.startsWith('dblclick')),[],'apparatus: Chrome did not take the times the taps carry')
  await present(page,'scene')
  await heardFrom(page,input,MOUSE['a double press on a button'])
  const isThree=new URL(page.url()).searchParams.get('case')==='press-count'
  assert.equal(await page.evaluate(()=>window.__apiRegression.pressCount.meshDoubleClicks),isThree?1:0,"a double press must reach the mesh's own onDoubleClick once")
  const inScene=await heardAll(page,input)
  for(const name of Object.keys(onPage))assert.deepEqual(inScene[name],onPage[name],`${name} in the scene must send what the page sends`)
  const double=onPage['a press on each of two elements']
  assert.deepEqual(await heardFrom(page,input,DOUBLE,{between:()=>present(page,'page')}),double,'a double press must count across a landing')
  assert.deepEqual(await heardFrom(page,input,DOUBLE,{between:()=>present(page,'scene')}),double,'a double press must count across a lift')
  await cdp.detach()
  return {sequences:Object.keys(onPage).length}
}
