// Light page interaction checks — scroll range, selection lift and drag
// release, run by probe:light on the standalone Light page.
//
// Each check fails under a deliberate fault in the code it names: a band
// taller than the content (lightLampBand.ts), a selection that crosses the
// heading's edge or arrives without input (lightSelection.ts), and a drag
// that loses its window (lightDrag.ts). The page must already be ready, with
// window.__lightMaterial installed by the probe's source patches.
import assert from 'node:assert/strict'

export async function checkPageInteraction(page,results){
  results.scroll=await page.evaluate(()=>{
    const scroller=document.querySelector('.light-page'),content=document.querySelector('.light-inner')
    return {range:scroller.scrollHeight-scroller.clientHeight,content:Math.max(0,Math.ceil(content.offsetTop+content.offsetHeight)-scroller.clientHeight)}
  })
  assert.ok(results.scroll.range<=results.scroll.content+1,'The lighting band must not add scroll range past the content')
  const select=(from,to)=>page.evaluate(([from,to])=>{
    const range=document.createRange(),node=selector=>[...document.querySelector(`:not([data-lamp-capture]) > .light-page ${selector}`).childNodes].find(child=>child.nodeType===Node.TEXT_NODE)
    range.setStart(node(from[0]),from[1]);range.setEnd(node(to[0]),to[1])
    getSelection().removeAllRanges();getSelection().addRange(range)
  },[from,to])
  const raisedLines=()=>page.evaluate(()=>{
    const u=window.__lightMaterial.values,origin=u.frameOrigin.value
    const rects=u.selection.slice(0,u.selectionCount.value).map(rect=>({top:rect.y+origin.y,bottom:rect.y+rect.w+origin.y}))
    // The glass's capture copy repeats .light-page inside [data-lamp-capture].
    return [...document.querySelectorAll(':not([data-lamp-capture]) > .light-page .light-masthead-title > span')].map(line=>{const box=line.getBoundingClientRect();return rects.some(rect=>rect.top<box.bottom&&rect.bottom>box.top)})
  })
  await select(['.light-masthead-em',2],['.light-masthead-copy',5])
  await page.waitForFunction(()=>window.__lightMaterial.values.selectionCount.value>0&&window.__lightMaterial.values.selectionLift.value>35)
  results.edgeSelection=await raisedLines()
  assert.deepEqual(results.edgeSelection,[false,false,true],'A selection running past the heading must raise the part inside it')
  await page.evaluate(()=>{const range=document.createRange();range.selectNodeContents(document.querySelector('.light-masthead-title'));getSelection().removeAllRanges();getSelection().addRange(range)})
  await page.waitForFunction(()=>window.__lightMaterial.values.selectionCount.value>=3)
  results.headingSelection=await raisedLines()
  assert.deepEqual(results.headingSelection,[true,true,true],'Selecting the whole heading must raise every line')
  await page.click('.light-masthead-copy')
  await page.waitForFunction(()=>window.__lightMaterial.values.selectionCount.value===0)
  // The lamp's rest clock stops its frame loop six seconds after the last
  // input: five at full rate, then a one-second fade (restClock.ts defaults).
  // A selection made later, without input, must still finish rising.
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'no-preference'}])
  await new Promise(resolve=>setTimeout(resolve,7500))
  await page.evaluate(()=>{const range=document.createRange();range.selectNodeContents(document.querySelector('.light-masthead-em'));getSelection().removeAllRanges();getSelection().addRange(range)})
  await page.waitForFunction(()=>window.__lightMaterial.values.selectionLift.value>35,{timeout:3000})
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}])
  await page.click('.light-masthead-copy')
  const handle=await (await page.$('.light-handle')).boundingBox()
  await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down()
  await page.mouse.move(handle.x+handle.width/2+24,handle.y+handle.height/2,{steps:4})
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')))
  results.blurredDrag=await page.evaluate(()=>({userSelect:document.body.style.userSelect,dragging:document.querySelector('.light-handle').classList.contains('is-dragging')}))
  await page.mouse.up()
  assert.deepEqual(results.blurredDrag,{userSelect:'',dragging:false},'Leaving the window mid-drag must end the drag and restore text selection')
}
