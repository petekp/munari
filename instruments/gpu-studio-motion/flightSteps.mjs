// Studio Flight stepping — observe page ownership and color draws during
// manual frames. A withheld draw cannot complete a handoff.

import assert from 'node:assert/strict'

export async function measure(page) {
  return page.evaluate(async () => {
    const studio = window.__gpuStudio
    const begin = performance.now()
    let firstSceneStepMs
    let sceneAtMs
    const moving = []
    while (performance.now() - begin < 15000) {
      const inScene = studio.presentation() === 'scene'
      const start = performance.now()
      const { stepped } = studio.step(16)
      const elapsed = performance.now() - start
      // fixed-wait: time one manual step per display opportunity so submissions cannot build up.
      await new Promise(requestAnimationFrame)
      if (!stepped || studio.presentation() !== 'scene') continue
      if (!inScene) {
        firstSceneStepMs = elapsed
        sceneAtMs = performance.now() - begin
      } else {
        moving.push(elapsed)
      }
      if (studio.stats().workClaims !== 0) continue
      if (firstSceneStepMs === undefined || !moving.length) throw Error('Missing first draw or motion')
      return { firstSceneStepMs, sceneAtMs, motionSteps: moving.length, meanMotionStepMs: moving.reduce((a, b) => a + b) / moving.length }
    }
    throw Error('No settled flight card')
  })
}

export function traceCard() {
  const slot = document.querySelector('.gpu-studio-stage [data-gpu-page-slot]')
  if (!slot) throw Error('Flight has no page slot')
  const trace = window.__flightTrace = {
    presentations: [window.__gpuStudio.presentation()],
    block: null, blocked: 0, steps: 0,
  }
  function flat(frame) {
    if (!frame) return false
    const { pose, base, values } = frame
    const aligned = pose.x === base.x && pose.y === base.y && pose.z === 0 && !pose.rx && !pose.ry
    return aligned && values.aeroAmt === 0 && values.gloss === 0
  }

  let lastDrawFlat = false
  trace.step = dt => {
    trace.frame = trace.receipt = trace.values = null
    const studio = window.__gpuStudio
    const before = trace.presentations.at(-1)
    const step = studio.step(dt)
    const owner = trace.presentations.at(-1)
    const held = slot.style.visibility === 'hidden'
    if (held !== (owner === 'scene')) throw Error('Page slot disagrees with presentation')
    const frame = trace.frame
    const { colorWritten, triangles, samplesPending } = trace.receipt ?? {}
    const drawn = colorWritten && triangles > 0 && !samplesPending
    const atRest = flat(frame)
    if (before === 'page' && frame && !atRest) throw Error('Flight advanced before presentation')
    if (before === 'page' && held && !drawn) throw Error('The page released without a color draw')
    if (before === 'scene' && !held && !lastDrawFlat) throw Error('The scene released before the flat draw')
    if (drawn) lastDrawFlat = atRest
    if (step.stepped) trace.steps++
    return { ...frame, owner, held, drawn, atRest, warm: triangles > 0 && !colorWritten,
      blocked: trace.blocked, idle: !step.workClaims, steps: trace.steps }
  }
}

export const toggle = page => page.click('[data-testid=flight-toggle]')
export const changeTarget = page => page.$eval('[data-testid=flight-toggle]', button => button.click())
export const step = (page, dt = 16) => page.evaluate(ms => window.__flightTrace.step(ms), dt)

export async function until(page, stage, condition) {
  try {
    const match = await page.waitForFunction(condition, { timeout: 10000 })
    const result = await match.jsonValue()
    await match.dispose()
    return result
  } catch (error) {
    const trace = await page.evaluate(() => window.__flightTrace)
    throw Error(`${stage}: ${error.message} ${JSON.stringify(trace)}`)
  }
}

export function home(page) {
  return until(page, 'page at rest', () => {
    const f = window.__flightTrace.step(16)
    return f.owner === 'page' && f.idle && f
  })
}

export function raised(page) {
  return until(page, 'settled in the scene', () => {
    const f = window.__flightTrace.step(16)
    return f.held && f.drawn && f.idle && f.pose.z === 32 && f.values.aeroAmt === 18 && f.values.gloss === 0.5 && f
  })
}

export function firstColor(page) {
  return until(page, 'first scene draw', () => {
    const f = window.__flightTrace.step(16)
    return f.held && f.drawn && f.atRest && f
  })
}

async function reverse(page, rising) {
  const mid = await until(page, 'motion in progress', () => {
    const f = window.__flightTrace.step(16)
    return f.drawn && f.pose.z > 10 && f.pose.z < 22 && f
  })
  await changeTarget(page)
  const stationary = await step(page, 0)
  assert.ok(stationary.drawn && stationary.target === !rising, 'No draw at the reversed target')
  assert.deepEqual(stationary.pose, mid.pose, 'Reversal moved the card without advancing time')
  assert.deepEqual(stationary.values, mid.values, 'Reversal snapped the shader')
  const next = await step(page, 1)
  assert.ok(next.drawn && next.target === !rising, 'No moving draw after reversal')
  for (const [a, b] of [[mid.pose.z, next.pose.z], [mid.values.aeroAmt, next.values.aeroAmt], [mid.values.gloss, next.values.gloss]]) {
    assert.ok(rising ? b > a : b < a, 'Reversal discarded the incoming velocity')
  }
}

async function withhold(page, edge) {
  await page.evaluate(which => {
    window.__flightTrace.blocked = 0
    window.__flightTrace.block = which
  }, edge)
  const skipped = await until(page, 'withheld draw', () => {
    const f = window.__flightTrace.step(16)
    return f.blocked >= 2 && f
  })
  assert.equal(skipped.held, edge === 'return')
  assert.equal(skipped.atRest, true)
  assert.ok(!skipped.drawn, 'A withheld card still submitted a color draw')
  await page.evaluate(() => { window.__flightTrace.block = null })
}

export async function interrupt(page) {
  await page.evaluate(traceCard)
  await changeTarget(page)
  await home(page)
  const field = '[data-testid=flight-note]'
  await page.$eval(field, el => { el.focus(); el.setSelectionRange(el.value.length, el.value.length) })
  await page.keyboard.type(' retained')
  await page.$eval(field, el => {
    window.__flightTrace.note = el
    el.setSelectionRange(1, 6, 'backward')
  })

  await changeTarget(page)
  await changeTarget(page)
  await home(page)
  await changeTarget(page)
  await until(page, 'warm-up', () => {
    const f = window.__flightTrace.step(16)
    return f.warm && f.phase === 'lifting' && !f.held
  })
  await changeTarget(page)
  await home(page)
  await changeTarget(page)
  await withhold(page, 'first')
  await changeTarget(page)
  await home(page)
  assert.deepEqual(await page.evaluate(() => window.__flightTrace.presentations), ['scene', 'page'])

  await changeTarget(page)
  await firstColor(page)
  await changeTarget(page)
  await home(page)
  await changeTarget(page)
  await firstColor(page)
  await reverse(page, true)
  await home(page)

  await changeTarget(page)
  await raised(page)
  await changeTarget(page)
  await reverse(page, false)
  await raised(page)
  await changeTarget(page)
  await withhold(page, 'return')
  await changeTarget(page)
  await raised(page)
  await changeTarget(page)
  await withhold(page, 'return')
  const flat = await step(page)
  assert.ok(flat.drawn && flat.held && flat.atRest)
  await changeTarget(page)
  await raised(page)
  await changeTarget(page)
  await home(page)
  const history = await page.evaluate(() => window.__flightTrace.presentations)
  assert.deepEqual(history, ['scene', 'page', 'scene', 'page', 'scene', 'page', 'scene', 'page'])
  const result = await page.$eval(field, el => ({
    same: el === window.__flightTrace.note, focused: document.activeElement === el,
    selection: [el.selectionStart, el.selectionEnd, el.selectionDirection], value: el.value,
  }))
  assert.deepEqual(result, { same: true, focused: true, selection: [1, 6, 'backward'], value: 'Check Gate B14 retained' })
  return history
}
