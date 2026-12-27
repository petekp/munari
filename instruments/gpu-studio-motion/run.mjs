// GPU Studio flight card — reverse the real card between manual WebGPU draws.
// --cost runs only the uninstrumented initial lift on each capture engine.
// The presentation read after a browser frame includes React's status update.
// These timings exclude GPU execution and physical display.
import assert from 'node:assert/strict'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { measure, traceCard, toggle, changeTarget, step, until, home, raised, firstColor, interrupt } from './flightSteps.mjs'
import { openLab } from '../labGate.mjs'
import { openGatePage } from '../gpuGatePage.mjs'
import { assertEngine } from '../captureEngineNames.ts'

async function openCard(lab, snapdom, deviceScaleFactor) {
  const engine = snapdom ? '&capture=snapdom' : ''
  const url = `${lab.baseUrl}/?scene=gpu-studio&bare=1&tab=flight&frameloop=manual&entry=page${engine}`
  const opened = await openGatePage(lab.browser, url, { deviceScaleFactor, nativeCapture: !snapdom })
  assert.equal(await opened.page.evaluate(() => window.devicePixelRatio), deviceScaleFactor)
  await opened.page.waitForFunction(() => window.__gpuStudio && document.querySelector('[data-testid=flight-toggle]'))
  await assertEngine(opened.page, snapdom)
  return opened
}

const poseKeys = ['x', 'y', 'z', 'rx', 'ry']
const shaderKeys = ['aeroAmt', 'gloss']
const allKeys = [...poseKeys, ...shaderKeys]
const pageDestination = { x: 0, y: 0, z: 0, rx: 0, ry: 0, aeroAmt: 0, gloss: 0, relief: 0 }

function channels({ pose, base, values }) {
  return {
    x: pose.x - base.x, y: pose.y - base.y, z: pose.z - base.z,
    rx: pose.rx, ry: pose.ry, aeroAmt: values.aeroAmt, gloss: values.gloss, relief: values.relief,
  }
}

async function changeFlight(page, ...controls) {
  await page.evaluate(names => {
    for (const name of names) {
      const button = document.querySelector(`[data-testid=flight-${name}]`)
      if (!button) throw Error(`Missing flight ${name} control`)
      button.click()
    }
  }, controls)
}

const sampleMs = 0.05
const relativeTolerance = 1e-5

async function samples(page) {
  const frames = await page.evaluate(h => [0, h, h, h].map(dt => window.__flightTrace.step(dt)), sampleMs)
  for (const frame of frames) {
    assert.ok(frame.drawn && frame.held, 'Retarget sample did not draw in the scene')
    assert.equal(frame.target, frames[0].target)
    assert.deepEqual(frame.destination, frames[0].destination)
  }
  const destination = frames[0].target ? frames[0].destination : pageDestination
  const { stiffnessPerMass, dampingPerMass, material } = frames[0]
  return { destination, points: frames.map(channels), stiffnessPerMass, dampingPerMass, material }
}

function oneSidedVelocity([at, one, two, three], key) {
  const delta = sample => sample[key] - at[key]
  return (18 * delta(one) - 9 * delta(two) + 2 * delta(three)) / (6 * sampleMs / 1000)
}

function oneSidedAcceleration([at, one, two, three], key) {
  const delta = sample => sample[key] - at[key]
  return (-5 * delta(one) + 4 * delta(two) - delta(three)) / (sampleMs / 1000) ** 2
}

function acceleration(sample, key, position, velocity) {
  return sample.stiffnessPerMass * (sample.destination[key] - position) - sample.dampingPerMass * velocity
}

async function checkChange(page, label, keys, change, coefficients = false) {
  const before = await samples(page)
  await change()
  const after = await samples(page)
  assert.equal(before.stiffnessPerMass !== after.stiffnessPerMass, coefficients)
  assert.equal(before.dampingPerMass !== after.dampingPerMass, coefficients)
  const changed = [...allKeys, 'relief'].filter(key => before.destination[key] !== after.destination[key])
  assert.deepEqual(changed, keys, `${label}: wrong targets changed`)
  assert.deepEqual(after.points[0], before.points.at(-1), `${label}: jump at zero elapsed time`)
  const backward = before.points.reverse()
  let worst = 0
  for (const key of [...allKeys, 'relief']) {
    const incoming = -oneSidedVelocity(backward, key)
    const outgoing = oneSidedVelocity(after.points, key)
    if (key !== 'relief') assert.ok(Math.abs(incoming) > 0.001, `${label}: ${key} was not moving`)
    const error = Math.abs(outgoing - incoming) / Math.max(0.001, Math.abs(incoming))
    assert.ok(error < relativeTolerance, `${label}: ${key} velocity changed from ${incoming} to ${outgoing}`)
    const accelerationChange = oneSidedAcceleration(after.points, key) - oneSidedAcceleration(backward, key)
    const position = backward[0][key]
    const expected = acceleration(after, key, position, incoming) - acceleration(before, key, position, incoming)
    const tolerance = 0.001 * Math.max(1, Math.abs(expected))
    assert.ok(Math.abs(accelerationChange - expected) < tolerance, `${label}: ${key} acceleration changed by ${accelerationChange}, expected ${expected}`)
    worst = Math.max(worst, error)
  }
  return { label, destination: after.destination, worstRelativeVelocityError: worst }
}

async function checkDestination(page, destination) {
  const settled = await until(page, 'new pose and shader at rest', () => {
    const f = window.__flightTrace.step(16)
    return f.held && f.drawn && f.idle && f
  })
  assert.deepEqual(channels(settled), destination, 'The card did not reach the new targets')
}

async function checkFaults(page, glossyTarget) {
  await changeFlight(page, 'pose', 'shader')
  await step(page, 80)
  await page.evaluate(() => { window.__flightTrace.ignorePose = true })
  await assert.rejects(
    checkChange(page, 'fault', poseKeys, () => changeFlight(page, 'pose')),
    /fault: x acceleration changed/,
  )
  await page.evaluate(() => { delete window.__flightTrace.ignorePose })
  await changeFlight(page, 'pose')
  await page.evaluate(target => { window.__flightTrace.slowTarget = target }, glossyTarget)
  await assert.rejects(
    checkChange(page, 'fault', shaderKeys, () => changeFlight(page, 'shader')),
    /fault: gloss velocity changed/,
  )
  await page.evaluate(() => { delete window.__flightTrace.slowTarget })
  await changeFlight(page, 'shader')
  await raised(page)
}

async function checkRetarget(page) {
  await page.evaluate(traceCard)
  await page.$eval('[data-testid=flight-note]', el => { window.__flightTrace.note = el })
  await changeTarget(page)
  await firstColor(page)
  await step(page, 80)
  const pose = await checkChange(page, 'pose', poseKeys, () => changeFlight(page, 'pose'))
  await step(page, 32)
  const shader = await checkChange(page, 'shader', shaderKeys, () => changeFlight(page, 'shader'))
  await step(page, 16)
  const both = await checkChange(page, 'both', allKeys, () => changeFlight(page, 'pose', 'shader'))
  await raised(page)

  await changeTarget(page)
  await step(page, 80)
  const descending = await checkChange(page, 'edit during return', [], () => changeFlight(page, 'pose', 'shader'))
  assert.deepEqual(descending.destination, pageDestination)
  const regrab = await checkChange(page, 'lift during return', allKeys, () => changeTarget(page))
  assert.deepEqual(regrab.destination, shader.destination)
  await step(page, 80)
  const rerender = await checkChange(page, 'same targets', [], async () => {
    await page.$eval('[data-testid=flight-note]', el => { el.focus(); el.setSelectionRange(el.value.length, el.value.length) })
    await page.keyboard.type('x')
    assert.equal(await page.$eval('[data-testid=flight-note]', el => el.value), 'Check Gate B14 retainedx')
    await page.keyboard.press('Backspace')
  })
  assert.deepEqual(rerender.destination, shader.destination)
  await checkDestination(page, shader.destination)

  await checkFaults(page, shader.destination.gloss)
  await changeTarget(page)
  await home(page)
  assert.deepEqual(await page.evaluate(() => window.__flightTrace.presentations), ['page', 'scene', 'page'])
  assert.ok(await page.$eval('[data-testid=flight-note]', el => el === window.__flightTrace.note && el.value === 'Check Gate B14 retained'))
  return { changes: [pose, shader, both, descending, regrab, rerender], caughtHalvedGlossVelocity: true, caughtIgnoredPose: true }
}

const mismatches = []

async function cardPixels(page) {
  const clip = await page.$eval('[data-gpu-page-slot]', slot => {
    const box = slot.getBoundingClientRect()
    if (!box.width || !box.height) throw Error('Empty flight card box')
    return { x: box.x - 130, y: box.y - 130, width: box.width + 260, height: box.height + 260 }
  })
  return page.screenshot({ clip, captureBeyondViewport: false, encoding: 'base64' })
}

async function comparePixels(page, before, after, label) {
  if (before === after) return
  const diff = await page.evaluate(async (a, b) => {
    const decode = async data => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + data
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0)
      return ctx.getImageData(0, 0, image.width, image.height).data
    }
    const p = await decode(a)
    const q = await decode(b)
    if (p.length !== q.length) throw Error('Card clip resized during switch')
    let pixels = 0
    let max = 0
    const examples = []
    for (let i = 0; i < p.length; i += 4) {
      const delta = Math.max(...[0, 1, 2, 3].map(j => Math.abs(p[i+j] - q[i+j])))
      if (delta) {
        pixels++
        if (examples.length < 3) examples.push([i / 4, ...p.slice(i, i + 4), ...q.slice(i, i + 4)])
      }
      max = Math.max(max, delta)
    }
    return { pixels, max, examples }
  }, before, after)
  if (diff.pixels) mismatches.push({ deviceScaleFactor: page.viewport().deviceScaleFactor, engine: await page.evaluate(() => window.__munari.engine()), label, ...diff })
}

async function atSameTime(page, label, change) {
  const old = await step(page, 0)
  assert.ok(old.drawn && old.held)
  const before = await cardPixels(page)
  const submitted = await change()
  const next = submitted ?? await step(page, 0)
  assert.ok(next.drawn && next.held)
  assert.deepEqual(channels(old), channels(next), label)
  await comparePixels(page, before, await cardPixels(page), label)
  return next
}

async function waitForPaper(page) {
  return until(page, 'paper material draw', () => {
    const f = window.__flightTrace.step(0)
    if (!f.held || !f.drawn) throw Error('Missing draw during paper replacement')
    return f.material === 'flight-card' && f
  })
}

async function cancelSwap(page) {
  await page.evaluate(() => { window.__flightTrace.delay = 'flight-card-aero' })
  await changeFlight(page, 'material')
  const pending = await step(page)
  assert.equal(pending.requestedMaterial, 'flight-card-aero')
  assert.ok(pending.drawn && pending.material === 'flight-card')
  await changeFlight(page, 'material')
  await page.evaluate(() => {
    const trace = window.__flightTrace
    trace.delay = null
    trace.release()
    delete trace.release
  })
  await until(page, 'late cancelled material', () => {
    const f = window.__flightTrace.step(16)
    if (!f.drawn || f.material !== 'flight-card' || f.values.relief !== 0) throw Error('Cancelled material appeared')
    return f.requestedMaterial === 'flight-card' && f.idle
  })
}

async function checkSwap(page) {
  await page.evaluate(traceCard)
  await page.evaluate(() => {
    document.activeElement.blur()
    document.querySelector('.gpu-studio-controls').style.visibility = 'hidden'
  })
  await changeTarget(page)
  await firstColor(page)
  await step(page, 80)
  const changes = []
  changes.push(await checkChange(page, 'soft spring', [], () =>
    atSameTime(page, 'spring switch', () => changeFlight(page, 'spring')), true))
  await page.evaluate(() => { window.__flightTrace.delay = 'flight-card-aero' })
  changes.push(await checkChange(page, 'material request', [], () =>
    atSameTime(page, 'pending swap', () => changeFlight(page, 'material'))))
  const waiting = await step(page, 16)
  assert.ok(waiting.drawn && waiting.held && waiting.material === 'flight-card')
  assert.equal(waiting.requestedMaterial, 'flight-card-aero')
  assert.equal(waiting.values.relief, 0)
  const advancing = await step(page, 16)
  assert.ok(advancing.drawn && advancing.material === 'flight-card' && advancing.pose.z > waiting.pose.z)
  await atSameTime(page, 'delayed shadow mask', async () => {
    await page.evaluate(() => {
      const trace = window.__flightTrace
      trace.delay = null
      trace.release()
    })
    await until(page, 'pending shadow mask', () => {
      const f = window.__flightTrace.step(0)
      if (!f.drawn || f.material !== 'flight-card') throw Error('Swapped before the mask was ready')
      return !!window.__flightTrace.releaseMask
    })
  })
  changes.push(await checkChange(page, 'material ready', ['relief'], () =>
    atSameTime(page, 'first embossed draw', async () => {
      await page.evaluate(() => window.__flightTrace.releaseMask())
      return until(page, 'embossed material draw', () => {
        const f = window.__flightTrace.step(0)
        if (!f.drawn || !f.held || f.values.relief !== 0) throw Error('Replacement lost its neutral first draw')
        return f.material === 'flight-card-aero' && f
      })
    })))
  const half = await step(page, 64)
  assert.ok(half.values.relief > 0 && half.values.relief < 1 && half.material === 'flight-card-aero')
  changes.push(await checkChange(page, 'reverse coating', ['relief'], () =>
    atSameTime(page, 'reverse coating', () => changeFlight(page, 'material'))))
  await step(page, 16)
  changes.push(await checkChange(page, 'spring and coating', ['relief'], () =>
    atSameTime(page, 'spring and coating', () => changeFlight(page, 'spring', 'material')), true))
  const high = await until(page, 'embossed card at rest', () => {
    const f = window.__flightTrace.step(16)
    if (!f.drawn || !f.held) throw Error('Missing embossed draw')
    return f.material === 'flight-card-aero' && f.idle && f.values.relief === 1 && f
  })
  const embossed = await cardPixels(page)
  await changeFlight(page, 'material')
  const neutral = await until(page, 'final embossed draw', () => {
    const f = window.__flightTrace.step(16)
    if (!f.drawn || !f.held || f.material !== 'flight-card-aero') throw Error('Embossed material released early')
    return f.values.relief === 0 && f
  })
  assert.deepEqual(neutral.pose, high.pose)
  const paper = await cardPixels(page)
  assert.notEqual(paper, embossed, 'Two materials have identical output')
  await waitForPaper(page)
  await comparePixels(page, paper, await cardPixels(page), 'paper draw after embossing')
  await cancelSwap(page)
  await changeTarget(page)
  await home(page)
  assert.deepEqual(await page.evaluate(() => window.__flightTrace.presentations), ['page', 'scene', 'page'])
  await page.evaluate(() => { document.querySelector('.gpu-studio-controls').style.visibility = '' })
  return changes
}

async function checkHeldPress(page, regrab) {
  await toggle(page)
  await raised(page)
  const point = await page.evaluate(() => window.__gpuStudio.flightActionPoint())
  assert.ok(point)
  await page.mouse.move(point.x, point.y)
  await page.mouse.down()
  await changeTarget(page)
  await until(page, 'press holding a landing', () => {
    const f = window.__flightTrace.step(16)
    return f.held && f.atRest && f.phase === 'landing' && f.drawn
  })
  const switches = await page.evaluate(() => window.__flightTrace.presentations.length)
  if (regrab) {
    await changeTarget(page)
    await raised(page)
    assert.equal(await page.evaluate(() => window.__flightTrace.presentations.length), switches)
  }
  await page.mouse.up()
  await page.waitForFunction(expected => document.querySelector('[data-testid=flight-count]')?.textContent === expected, {}, regrab ? 'clicks: 2' : 'clicks: 1')
  if (regrab) await changeTarget(page)
  await home(page)
}

async function moveDestination(page) {
  await toggle(page)
  await raised(page)
  await changeTarget(page)
  const mid = await until(page, 'descent before layout change', () => {
    const f = window.__flightTrace.step(16)
    return f.drawn && f.pose.z < 20 && f.pose.z > 10 && f
  })
  const moved = await page.evaluate(() => {
    const stage = document.querySelector('.gpu-studio-stage')
    stage.style.paddingLeft = '80px'
    return window.__flightTrace.step(0)
  })
  assert.ok(moved.drawn && moved.base.x !== mid.base.x)
  assert.equal(moved.pose.x, moved.base.x + (mid.pose.x - mid.base.x))
  assert.deepEqual(moved.values, mid.values)
  await home(page)
  await page.evaluate(() => { document.querySelector('.gpu-studio-stage').style.paddingLeft = '' })
}

async function checkLoss(page) {
  await toggle(page)
  await firstColor(page)
  await until(page, 'lift before device loss', () => window.__flightTrace.step(16).pose?.z > 10)
  await page.evaluate(() => {
    window.__flightTrace = null
    if (!window.__gpuStudio.simulateLoss()) throw Error('No GPU to lose')
  })
  await page.waitForFunction(() => window.__gpuStudio.presentation() === 'page')
  await page.evaluate(traceCard)
  await firstColor(page)
  await raised(page)
  await changeTarget(page)
  await until(page, 'return before device loss', () => window.__flightTrace.step(16).pose?.z < 22)
  assert.ok(await page.evaluate(() => window.__gpuStudio.simulateLoss()))
  await page.waitForFunction(() => window.__gpuStudio.presentation() === 'page')
  assert.equal(await page.$eval('[data-testid=flight-note]', el => el.value), 'Check Gate B14 retained')
}

const costOnly = process.argv.includes('--cost')
const plugins = costOnly ? [] : [sourcePatchPlugin('gpu-studio-motion', sourcePatches)]
for (const deviceScaleFactor of [1, 2]) {
  const lab = await openLab({ plugins, deviceScaleFactor })
  try {
    for (const snapdom of [false, true]) {
      const { page, errors } = await openCard(lab, snapdom, deviceScaleFactor)
      try {
        const engine = await page.evaluate(() => window.__munari.engine())
        const costs = await measure(page)
        console.log({ engine, deviceScaleFactor, costs })
        if (!costOnly) {
          const presentations = await interrupt(page)
          const retarget = await checkRetarget(page)
          console.log(JSON.stringify({ engine, deviceScaleFactor, retarget }))
          console.log(JSON.stringify({ engine, deviceScaleFactor, swaps: await checkSwap(page) }))
          await checkHeldPress(page, false)
          await checkHeldPress(page, true)
          await moveDestination(page)
          await checkLoss(page)
          console.log({ engine, deviceScaleFactor, presentations, heldPress: true, deviceLoss: true })
        }
        assert.deepEqual(errors, [])
      } finally {
        await page.close()
      }
    }
  } finally {
    await lab.browser.close()
    await lab.server.close()
  }
}
assert.deepEqual(mismatches, [], 'A same-time material or spring change moved pixels')
