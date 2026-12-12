// Clamped-text case — typing beside ellipsized and line-clamped text keeps the
// input region's cached paint. snapDOM 3.8 shortens such text in place while it
// captures and then restores it; the rasterizer once read those writes as
// content changes and took a full capture on every keystroke. The case fails
// when snapDOM writes nothing to the labels, since it would then test nothing.
import assert from 'node:assert/strict'

export async function checkClampedText(page,compare){
 const clampSetup=await page.evaluate(()=>{
  const {form,input,source}=window.regionProof
  const a=form.getBoundingClientRect(),b=input.getBoundingClientRect()
  const label='A label long enough that its ellipsis and its two-line clamp both cut it short. '.repeat(3)
  const ellipsis=document.createElement('p'),clamp=document.createElement('p')
  ellipsis.textContent=clamp.textContent=label
  const placed={position:'absolute',left:'12px',width:'160px',margin:'0',font:'12px/16px sans-serif',overflow:'hidden',pointerEvents:'none'}
  Object.assign(ellipsis.style,placed,{top:(b.bottom-a.top+12)+'px',whiteSpace:'nowrap',textOverflow:'ellipsis'})
  Object.assign(clamp.style,placed,{top:(b.bottom-a.top+32)+'px',display:'-webkit-box',webkitBoxOrient:'vertical',webkitLineClamp:'2'})
  form.append(ellipsis,clamp);window.regionProofClamped=[ellipsis,clamp]
  window.regionProofClampWrites=0
  const writes=new MutationObserver(records=>{window.regionProofClampWrites+=records.length})
  for(const element of window.regionProofClamped)writes.observe(element,{subtree:true,characterData:true,childList:true,attributes:true})
  window.regionProofClampObserver=writes
  input.value='aa';input.setSelectionRange(0,0);input.scrollLeft=0;source.repaint({immediate:true})
  return {clampBottom:clamp.getBoundingClientRect().bottom-a.top,formHeight:a.height}
 })
 assert.ok(clampSetup.clampBottom<=clampSetup.formHeight,'The clamped labels must sit inside the form')
 await compare('clamped-text-seed');await page.keyboard.type('a');const clampWarmup=await compare('clamped-text-warmup',true)
 const clampWrites=await page.evaluate(()=>window.regionProofClampWrites)
 assert.ok(clampWrites>0,'snapDOM must write into the clamped labels while it captures, or this case tests nothing')
 await page.keyboard.type('a');const clampTyped=await compare('clamped-text-typing',true)
 assert.ok(clampTyped.calls.every(call=>call.clip),'Typing beside clamped text must not take a full capture');assert.ok(clampTyped.textHits>0||clampTyped.svgHits>0,'Typing beside clamped text must reuse the cached text paint');assert.equal(clampTyped.focused,true)
 console.log(`clamped-text: ${clampWrites} snapDOM writes to the clamped labels; typing captured ${JSON.stringify(clampTyped.calls.map(call=>call.clip&&[call.clip.width,call.clip.height]))} after a warmup of ${JSON.stringify(clampWarmup.calls.map(call=>call.clip&&[call.clip.width,call.clip.height]))}`)
 await page.evaluate(()=>{window.regionProofClampObserver.disconnect();for(const element of window.regionProofClamped)element.remove();window.regionProof.source.repaint({immediate:true})});await compare('clamped-text-removed')
}
