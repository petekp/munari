// Style-validity case — a field whose label is styled by `:has(input:valid)`
// and `:has(input:invalid)` repaints the whole root when typing flips its
// validity, and again when it flips back.
import assert from 'node:assert/strict'

export async function checkStyleValidity(page,compare){
 await page.evaluate(()=>{
  const {input,source}=window.regionProof
  const style=document.createElement('style')
  style.textContent='label[data-region-style-proof]:has(input:valid){background:rgb(212,237,211)}label[data-region-style-proof]:has(input:invalid){background:rgb(247,211,217)}'
  document.head.append(style);window.regionProofStyleFixture={style,pattern:input.getAttribute('pattern')}
  input.parentElement.dataset.regionStyleProof='';input.pattern='a+';input.value='aa';input.setSelectionRange(0,0);input.scrollLeft=0;source.repaint({immediate:true})
 });await compare('style-validity-seed')
 await page.keyboard.type('a');await compare('style-validity-warmup',true)
 const validBefore=await page.evaluate(()=>({valid:window.regionProof.input.validity.valid,background:getComputedStyle(window.regionProof.input.parentElement).backgroundColor}))
 assert.equal(validBefore.valid,true)
 await page.keyboard.type('x')
 const invalidAfter=await page.evaluate(()=>({valid:window.regionProof.input.validity.valid,background:getComputedStyle(window.regionProof.input.parentElement).backgroundColor}))
 assert.equal(invalidAfter.valid,false);assert.notEqual(invalidAfter.background,validBefore.background)
 const invalidPixels=await compare('style-validity-invalid');assert.ok(invalidPixels.calls.some(call=>!call.clip));assert.equal(invalidPixels.focused,true)
 await page.keyboard.press('Backspace')
 const validPixels=await compare('style-validity-valid');assert.ok(validPixels.calls.some(call=>!call.clip));assert.equal(validPixels.focused,true)
 await page.evaluate(()=>{const {input,source}=window.regionProof,fixture=window.regionProofStyleFixture;fixture.style.remove();delete input.parentElement.dataset.regionStyleProof;if(fixture.pattern===null)input.removeAttribute('pattern');else input.setAttribute('pattern',fixture.pattern);source.repaint({immediate:true})});await compare('style-validity-restored')
}
