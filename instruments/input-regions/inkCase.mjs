// Ink case — the caret and the selection a source adds to its capture leave no
// ink behind. The source draws the page's caret on its store (decisions.md
// #140), and a selection has a full capture of its own (decisions.md #91),
// while typing reuses a cached picture of the field. The case fails when the
// source draws neither, since it would then test nothing. gate:handoff-fidelity
// compares the drawn selection with the page's own.
import assert from 'node:assert/strict'

/** Drops the calls so far, such as the full capture a new selection takes. */
export async function drainCalls(page,settled){await settled();await page.evaluate(()=>window.regionProofCalls.splice(0))}

export async function checkInk(page,compare,settled){
 const inkOnSource=()=>page.evaluate(async()=>{
  const {source,form,input}=window.regionProof,{canvas}=source,frame=form.parentElement
  const image=await window.regionProofFull(frame,canvas.width/frame.offsetWidth,canvas.height/frame.offsetHeight)
  const ref=document.createElement('canvas');ref.width=canvas.width;ref.height=canvas.height
  const context=ref.getContext('2d',{willReadFrequently:canvas.getContext('2d').getContextAttributes().willReadFrequently});context.drawImage(image,0,0,image.width,image.height)
  const drawn=window.regionProofSourcePixels(canvas),clean=context.getImageData(0,0,ref.width,ref.height).data
  const a=form.getBoundingClientRect(),b=input.getBoundingClientRect(),scale=canvas.width/a.width
  const inField=(x,y)=>x>=(b.left-a.left)*scale&&x<(b.right-a.left)*scale&&y>=(b.top-a.top)*scale&&y<(b.bottom-a.top)*scale
  let inside=0,outside=0
  for(let i=0;i<drawn.length;i+=4){
   if([0,1,2,3].every(channel=>drawn[i+channel]===clean[i+channel]))continue
   const at=i/4
   if(inField(at%ref.width,Math.floor(at/ref.width)))inside++;else outside++
  }
  return {inside,outside,calls:window.regionProofCalls.splice(0)}
 })
 await page.evaluate(()=>{window.regionProofNoCaret.disabled=true})
 // The style change drops the cached field, so the first letter captures in full.
 await page.keyboard.type('a');await settled();await page.evaluate(()=>window.regionProofCalls.splice(0))
 await page.keyboard.type('b');await settled()
 const caret=await inkOnSource()
 assert.ok(caret.inside>0,'The source must draw the caret, or this case tests nothing');assert.equal(caret.outside,0,'The caret must stay inside the field')
 assert.ok(caret.calls.every(call=>call.clip),'Typing with a caret must not take a full capture')
 await page.evaluate(()=>{window.regionProofNoCaret.disabled=false})
 await page.keyboard.press('ArrowLeft');const hidden=await compare('caret-hidden');assert.deepEqual(hidden.calls,[],'Taking the caret off must not capture again')
 // Hiding it was a style change too.
 await page.evaluate(()=>window.regionProof.source.repaint({immediate:true}));await compare('selection-seed')
 await page.keyboard.down('Shift');await page.keyboard.press('ArrowLeft');await page.keyboard.up('Shift');await settled()
 const selection=await inkOnSource()
 assert.ok(selection.inside>0,'The source must draw the selection, or this case tests nothing');assert.equal(selection.outside,0,'The selection must stay inside the field')
 assert.deepEqual(selection.calls.map(call=>Boolean(call.clip)),[false],'A changed selection must take one full capture')
 await page.keyboard.press('End');const cleared=await compare('selection-cleared');assert.ok(cleared.calls.every(call=>call.clip),'Clearing a selection must not take a full capture')
 await page.keyboard.type('a');const typed=await compare('typing-after-selection',true);assert.ok(typed.calls.every(call=>call.clip),'Typing after a selection must not take a full capture')
 console.log(`ink: caret ${caret.inside} px, selection ${selection.inside} px`)
}
