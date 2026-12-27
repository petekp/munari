// Flight crumple diagnostic — compare fixed draws before and after Chrome
// composites the canvas. A second screenshot without a draw measures page
// variation separately. A changing capture or a missed draw invalidates a pair.

import assert from 'node:assert/strict'
import { CRUMPLE_CRUSH_T, CRUMPLE_RISE_T } from '../../apps/lab/src/scenes/flight/flightCrumpleLaw.ts'
import { assertEngine } from '../captureEngineNames.ts'
import { flightReady, waitForFloatAtRest } from '../flightBoard.mjs'
import { openLab } from '../labGate.mjs'
import { watchPageErrors } from '../pageErrors.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { sourcePatches } from './sourcePatches.mjs'

// Recorded on c1 during a press on its delete button at 1280 × 900.
const inputs = {
  fold: {
    pose: { x: -268.42752810186636, y: 255.4662111934414, z: 62.80156036021018, rx: -0.04011071865291098, ry: 0.0182822333886527, rz: 0.004017839427848805, sx: 1, sy: 1, sz: 1 },
    uniforms: {
      aeroPack: [-0.027340197208977, -0.9996261869401853, 0, 188.81939807700255],
      aeroGrab: [235.5, 76.453125, 0.5, 2.5],
      wad: [0.501363633560546, 9.577898415530226, 59.371874999999996, 0],
    },
  },
  wad: {
    pose: { x: -268.8058918892373, y: 256.27021113594316, z: 56.91597650985945, rx: -0.010671652767726624, ry: 0.004836927498428674, rz: 0.000656069946015279, sx: 1, sy: 1, sz: 1 },
    uniforms: {
      aeroPack: [-0.027340197208977, -0.9996261869401853, 0, 188.81939807700255],
      aeroGrab: [235.5, 76.453125, 0.5, 2.5],
      wad: [1, 9.577898415530226, 59.371874999999996, 0],
    },
  },
}

function installReadback(rise, crush) {
  function opaquePixels(pixels) {
    return pixels.reduce((n, pixel) => n + Number((pixel >>> 24) === 255), 0)
  }

  function copy(device, encoder, texture, mipLevel) {
    const width = Math.max(1, texture.width >> mipLevel)
    const height = Math.max(1, texture.height >> mipLevel)
    const stride = Math.ceil(width / 64) * 64
    const buffer = device.createBuffer({ size: 4 * stride * height, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
    encoder.copyTextureToBuffer({ texture, mipLevel }, { buffer, bytesPerRow: 4 * stride }, [width, height])
    return async () => {
      await buffer.mapAsync(GPUMapMode.READ)
      const mapped = new Uint32Array(buffer.getMappedRange())
      const result = new Uint32Array(width * height)
      for (let y = 0; y < height; y++) result.set(mapped.subarray(y * stride, y * stride + width), y * width)
      buffer.unmap()
      buffer.destroy()
      return result
    }
  }

  function read(device, source, canvas) {
    if (!/^(bgra|rgba)8unorm$/.test(canvas.format)) throw Error('Unknown canvas format')
    const encoder = device.createCommandEncoder()
    const mips = Array.from({ length: source.mipLevelCount }, (_, level) => copy(device, encoder, source, level))
    const color = copy(device, encoder, canvas, 0)
    device.queue.submit([encoder.finish()])
    return Promise.all([color(), ...mips.map(get => get())])
  }

  const probe = window.__crumple = {
    views: new WeakMap(), groups: new WeakMap(), serial: 0,
    submitted(device, canvas) {
      const source = probe.source
      probe.source = null
      probe.serial++
      if (probe.undo && source) {
        const f = window.__flight?.flight.current
        const t = f?.crumpleT
        const compact = t >= crush && f.plate.p.y > -f.h
        const opening = t > rise && t < rise + (crush - rise) / 3
        const stage = compact ? 'compact' : opening ? 'opening' : null
        if (stage && !probe.undo[stage]) {
          const encoder = device.createCommandEncoder()
          const color = copy(device, encoder, canvas, 0)
          device.queue.submit([encoder.finish()])
          probe.undo[stage] = color().then(opaquePixels)
        }
      }
      if (!probe.pinned) return
      if (!source) throw Error('No submitted Flight card')
      probe.shape = [source.width, source.height, source.mipLevelCount, canvas.width, canvas.height, canvas.format]
      probe.pending = read(device, source, canvas)
    },
    async compare(png, serial) {
      const image = new Image()
      image.src = 'data:image/png;base64,' + png
      await image.decode()
      const c = document.createElement('canvas')
      c.width = image.width
      c.height = image.height
      const ctx = c.getContext('2d')
      ctx.drawImage(image, 0, 0)
      const screen = new Uint32Array(ctx.getImageData(0, 0, c.width, c.height).data.buffer)
      const [color, ...mips] = await probe.pending
      const { shape, baseline } = probe
      if (c.width !== shape[3] || c.height !== shape[4] || serial !== probe.serial) throw Error('Screenshot missed the draw')
      if (!baseline) {
        const area = opaquePixels(color)
        if (!mips[0].some(x => x) || !area) throw Error('No paper')
        probe.baseline = { shape, screen, color, mips }
        return { shape, area }
      }
      if (String(shape) !== String(baseline.shape)) throw Error('Texture resized')
      const changedMip = mips.findIndex((mip, level) => mip.some((texel, i) => texel !== baseline.mips[level][i]))
      if (changedMip >= 0) throw Error('Card capture changed at mip ' + changedMip)
      let both = 0
      let canvasOnly = 0
      let screenshotOnly = 0
      for (let i = 0; i < color.length; i++) {
        const gpu = color[i] !== baseline.color[i]
        const page = screen[i] !== baseline.screen[i]
        if (gpu && page) both++
        else if (gpu) canvasOnly++
        else if (page) screenshotOnly++
      }
      return { both, canvasOnly, screenshotOnly }
    },
  }
}

async function pin(page, frame) {
  const next = await page.evaluate(input => {
    const probe = window.__crumple
    probe.pinned = input
    probe.redraw()
    return probe.serial + 1
  }, frame)
  await page.waitForFunction(n => window.__crumple.serial >= n, {}, next)
  await page.evaluate(() => window.__crumple.pending.then(() => true))
  return next
}

async function measure(lab, snapdom, deviceScaleFactor) {
  const page = await lab.browser.newPage()
  const errors = watchPageErrors(page, [])
  try {
    await page.setViewport({ width: 1280, height: 900, deviceScaleFactor })
    assert.equal(await page.evaluate(() => window.devicePixelRatio), deviceScaleFactor)
    await page.evaluateOnNewDocument(installReadback, CRUMPLE_RISE_T, CRUMPLE_CRUSH_T)
    await page.goto(lab.baseUrl + '/?scene=flight&bare=1' + (snapdom ? '&capture=snapdom' : ''))
    await page.waitForFunction(flightReady)
    await assertEngine(page, snapdom)
    await page.evaluate(() => document.fonts.ready)
    await page.click('.l14-card[data-card="c1"] h3')
    await page.mouse.move(1, 1)
    assert.ok(await waitForFloatAtRest(page))
    await page.waitForFunction(() => {
      const stats = window.__munari.gpuStats('flight')
      return !stats.workClaims && !stats.framePending
    })
    const compare = async serial => {
      const png = await page.screenshot({ encoding: 'base64', captureBeyondViewport: false })
      return page.evaluate((image, n) => window.__crumple.compare(image, n), png, serial)
    }
    const engine = await page.evaluate(() => window.__munari.engine())
    const areas = {}
    for (const [pose, frame] of Object.entries(inputs)) {
      await page.evaluate(() => { window.__crumple.baseline = null })
      const serial = await pin(page, frame)
      const baseline = await compare(serial)
      areas[pose] = baseline.area
      assert.deepEqual(baseline.shape.slice(3, 5), [1280 * deviceScaleFactor, 900 * deviceScaleFactor])
      const noDraw = await compare(serial)
      const redraws = []
      for (let i = 0; i < 4; i++) redraws.push(await compare(await pin(page, frame)))
      console.log(JSON.stringify({ engine, deviceScaleFactor, pose, ...baseline, noDraw, redraws }))
      const changed = [noDraw, ...redraws].some(pair => pair.both || pair.canvasOnly || pair.screenshotOnly)
      if (changed) unstable.push({ engine, deviceScaleFactor, pose, noDraw, redraws })
    }
    assert.ok(areas.fold > areas.wad, 'The pinned card must contract into a wad')
    await page.evaluate(() => { window.__crumple.pinned = null })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !window.__flight)
    await page.click('.l14-card[data-card="c1"] .l14-del')
    await page.waitForSelector('.l14-undo button')
    await page.evaluate(() => { window.__crumple.undo = {} })
    await page.click('.l14-undo button')
    await page.waitForFunction(() => !window.__flight && document.querySelector('.l14-slot .l14-card[data-card="c1"]'))
    const [compact, opening] = await page.evaluate(async () => {
      const { compact, opening } = window.__crumple.undo
      return Promise.all([compact, opening])
    })
    console.log(JSON.stringify({ engine, deviceScaleFactor, opaquePixelsOnUndo: { compact, opening } }))
    assert.ok(compact > 0 && opening > compact, 'Undo must show the wad and then expand into the sheet')
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}

const unstable = []
for (const deviceScaleFactor of [1, 2]) {
  const lab = await openLab({ deviceScaleFactor, plugins: [sourcePatchPlugin('flight-crumple', sourcePatches)] })
  try {
    for (const snapdom of [false, true]) await measure(lab, snapdom, deviceScaleFactor)
  } finally {
    await lab.browser.close()
    await lab.server.close()
  }
}
assert.deepEqual(unstable, [], 'Fixed Flight poses changed the GPU color buffer or the page screenshot')
