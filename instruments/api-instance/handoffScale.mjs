import assert from 'node:assert/strict'

export async function checkCanvasScale(page, scale, mixed) {
 await page.waitForFunction(() => window.__primaryRenderer?.gl && window.__statefulRenderer?.gl)
 const result = await page.evaluate(() => {
  function dimensions({gl}) {
   const c = gl.domElement
   const rect = c.getBoundingClientRect()
   return {width:c.width, height:c.height, cssWidth:rect.width, cssHeight:rect.height, ratio:gl.getPixelRatio()}
  }
  const primary = window.__primaryRenderer, form = window.__statefulRenderer
  const slot = document.getElementById('slot').getBoundingClientRect()
  return {display:devicePixelRatio, primary:dimensions(primary), form:dimensions(form), separate:primary.gl !== form.gl,
   viewport:[innerWidth,innerHeight], slot:[slot.width,slot.height]}
 })
 const requested = mixed ? 3-scale : scale
 assert.equal(result.display,scale)
 assert.equal(result.separate,requested < scale)
 assert.deepEqual([result.primary.cssWidth,result.primary.cssHeight],result.viewport)
 assert.deepEqual(result.slot,[440,280])
 if (result.separate) assert.deepEqual([result.form.cssWidth,result.form.cssHeight],result.slot)
 for (const [canvas,ratio] of [[result.primary,requested],[result.form,Math.max(requested,scale)]]) {
  assert.equal(canvas.ratio,ratio)
  assert.ok(canvas.width > 0 && canvas.height > 0)
  assert.equal(canvas.width,Math.round(canvas.cssWidth*ratio))
  assert.equal(canvas.height,Math.round(canvas.cssHeight*ratio))
 }
 return result
}

export async function reverseInFlight(page, before) {
 const turns = []
 for (const towardsScene of [false,true]) {
  await page.waitForFunction(returning => {
   const proof = window.__stateful
   const reached = returning ? proof.progress() < 0.35 : proof.progress() > 0.65
   return proof.state.presentation === 'scene' && proof.state.isTransitioning && reached
  },{},towardsScene)
  const turn = await page.evaluate(target => {
   const proof = window.__stateful
   const state = {progress:proof.progress(),field:window.readDraft(),frame:window.__screencastClock.current()}
   proof.request(target)
   return state
  },towardsScene)
  assert.ok(turn.progress > 0 && turn.progress < 1)
  assert.deepEqual(turn.field,{...before,onPage:false,inHost:true})
  turns.push(turn)
 }
 assert.ok(turns[1].progress < turns[0].progress && turns[1].frame > turns[0].frame)
 return turns
}
