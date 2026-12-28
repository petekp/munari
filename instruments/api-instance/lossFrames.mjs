// Renderer loss frames — compare the live form to its focused page image
// through both losses. The GPU process can take a canvas clock down with it.
// Chrome also omitted page frames at the crashes on the M2 (2026-12-26).
// Keep gaps separate from visible faults. Neither permits a pass.

import { createScreencastRecorder, scoreScreencast } from '../screencastRecording.ts'
import { IncompleteScreencastError, requirePageFrameSpan } from '../screencastCoverage.ts'
import { pageFrameNow, requireClearOfClock } from '../recordPageFrames.mjs'
import { startDisplay } from './lossDisplay.mjs'
import { compareLossTrace } from './lossTrace.ts'

// Three ignores a device's 'destroyed' reason during disposal. Only remap
// the two deliberate destructions so the real lost promise runs its handler
// without killing the compositor that records the frames.
export function installDeviceLoss() {
  const request = GPUAdapter.prototype.requestDevice
  const targeted = window.lossTargets = new WeakSet()
  GPUAdapter.prototype.requestDevice = async function (...args) {
    const device = await request.apply(this, args)
    const lost = device.lost.then(info =>
      targeted.has(device) && info.reason === 'destroyed'
        ? { reason: 'unknown', message: 'Isolated device loss' }
        : info)
    Object.defineProperty(device, 'lost', { value: lost })
    return device
  }
}

export function loseDevice() {
  const device = window.__statefulRenderer.gl.backend.device
  if (!device) throw new Error('Isolated GPU loss requires a WebGPU renderer')
  window.lossTargets.add(device)
  device.destroy()
}

// Run before the canvas mounts so the slot moves before Three measures it.
// Its position changes every frame. A stripe inside the captured content
// changes on each return to distinguish a stale texture at the right position.
export function installLossMotion() {
  const slot = document.getElementById('slot')
  const margin = Number.parseFloat(getComputedStyle(slot).marginLeft)
  const field = window.originalField
  // Only a stationary mesh snaps to the device grid (surfaceRasterAlignment.ts).
  // Keep the entire path on that grid so motion alone cannot resample the form.
  const top = field.form.getBoundingClientRect().top
  slot.style.marginTop = Math.round(top) - top + 'px'
  const colors = ['#147ccc', '#9911ee', '#118877']
  const positions = new Map()
  const motion = window.lossMotion = { positions, colors, running: true }
  let phase = 0
  function move() {
    if (!motion.running) return
    requestAnimationFrame(move)
    if (motion.start === undefined) return
    const clock = window.__screencastClock
    const last = clock.current()
    const frame = clock.timeOf(last) === document.timeline.currentTime ? last : last + 1
    if (motion.tracing) performance.mark('munari-frame-' + frame)
    const step = frame - motion.start
    const x = motion.travel - Math.abs(motion.travel - step % (2 * motion.travel))
    const losses = window.losses?.length ?? 0
    if (phase !== losses) {
      phase = losses
      field.form.style.boxShadow = 'inset 0 ' + motion.stripe + 'px ' + colors[phase]
    }
    slot.style.marginLeft = margin + x + 'px'
    const draft = window.readDraft()
    positions.set(frame, { x, phase, presentationAtFrameStart: window.__stateful.presentation, draft })
  }
  requestAnimationFrame(move)
}

function compareForm(unselected, { box, field, scale, start, end, travel, stripe, colors, display, compareEdges }) {
  const palette = colors.map(color => Number.parseInt(color.slice(1), 16))
  const width = box.width * scale
  const height = box.height * scale
  const stride = width + travel * scale
  const left = Math.round(box.x * scale)
  const top = Math.round(box.y * scale)
  const colorOf = (pixels, i) => (pixels[i] << 16) | (pixels[i+1] << 8) | pixels[i+2]
  const motion = window.lossMotion
  const plain = unselected?.ctx.getImageData(left, top, stride, height).data
  const selection = []
  let reference
  let previous
  let controls
  let pageCrop

  function changedInCrop(ctx, x) {
    const pad = 2 * scale
    const crop = ctx.getImageData(left+x*scale-pad, top-pad, width+2*pad, height+2*pad).data
    if (!pageCrop) {
      pageCrop = crop
      const fault = crop.slice()
      fault[((pad-1)*(width+2*pad)+pad)*4] ^= 1
      if (countChanges(fault) !== 1) throw new Error('Missed a single pixel above the form')
    }
    return countChanges(crop)
  }

  function countChanges(crop) {
    let changed = 0
    for (let i=0; i<crop.length; i+=4) {
      if (crop[i] !== pageCrop[i] || crop[i+1] !== pageCrop[i+1] || crop[i+2] !== pageCrop[i+2]) changed++
    }
    return changed
  }

  function measureSelection() {
    const x0 = Math.round(field.left * scale) - left
    const x1 = Math.round(field.right * scale) - left
    const y0 = Math.round(field.top * scale) - top
    const y1 = Math.round(field.bottom * scale) - top
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * stride + x) * 4
        if (colorOf(plain, i) !== colorOf(reference, i)) selection.push(i)
      }
    }
    // A blinking caret alone must not count as the four selected characters.
    if (selection.length <= (y1 - y0) * scale) throw new Error('No visible selection on the page')
  }

  function inspectPixels(pixels, { x, phase }) {
    const offset = x * scale
    let different = 0
    let misplaced = 0
    let wrongStripe = 0
    let white = 0
    let blue = 0
    for (let y = 0; y < height; y++) {
      for (let col = 0; col < stride; col++) {
        const i = (y * stride + col) * 4
        const color = colorOf(pixels, i)
        const local = col - offset
        if (local < 0 || local >= width) {
          if (color !== 0xffffff) misplaced++
          continue
        }
        if (color === 0xffffff) white++
        if (color === palette[0]) blue++
        if (y < stripe * scale) {
          if (color !== palette[phase]) wrongStripe++
        } else if (color !== colorOf(reference, (y * stride + local) * 4)) {
          different++
        }
      }
    }
    const band = colorOf(pixels, (offset + Math.floor(width / 2)) * 4)
    const stamp = palette.indexOf(band)
    const selectionDifferences = display ? undefined : selection.filter(i => colorOf(reference, i) !== colorOf(pixels, i + offset * 4)).length
    return { white, blue, stamp, wrongStripe, misplaced, different, selectionDifferences }
  }

  function replayFaults(pixels, pageFrame, expected, result) {
    if (pageFrame === start + 2 && previous?.frame === pageFrame - 1 && !controls) {
      const stale = inspectPixels(previous.pixels, expected)
      const blank = inspectPixels(new Uint8ClampedArray(pixels.length).fill(255), expected)
      const dropped = pixels.slice()
      for (const i of selection) dropped.set(plain.subarray(i, i + 4), i + expected.x * scale * 4)
      const missingHighlight = inspectPixels(dropped, expected)
      const shade = pixels.slice()
      shade[selection[0] + expected.x * scale * 4] ^= 1
      const changedPixel = inspectPixels(shade, expected)
      controls = { frame: pageFrame, blank, stale, missingHighlight, changedPixel, selectedPixels: selection.length }
    }
    const cleanReturn = expected.phase === 1 && result.wrongStripe === 0 && result.blue > 0 &&
      result.different === 0 && result.misplaced === 0
    if (!controls || controls.oldContent || !cleanReturn) return
    const replay = pixels.slice()
    for (let y = 0; y < height; y++) {
      const from = y * stride * 4
      replay.set(reference.subarray(from, from + width * 4), from + expected.x * scale * 4)
    }
    controls.oldContent = inspectPixels(replay, expected)
    controls.returnFrame = pageFrame
  }

  function readDisplayReference(ctx) {
    // WindowServer can color-convert even solid fills. Sample all three
    // stamps before the lift so the comparison stays exact after a loss.
    for (const [i, point] of motion.swatches.entries()) {
      palette[i] = colorOf(ctx.getImageData(point.x * scale, point.y * scale, 1, 1).data, 0)
    }
    reference = ctx.getImageData(left, top, stride, height).data
    const check = inspectPixels(reference, { x: 0, phase: 0 })
    if (new Set(palette).size !== colors.length || !check.blue || !check.white || check.wrongStripe || check.misplaced) {
      throw new Error('Invalid stationary display reference')
    }
  }

  function checkPageReference(pixels, pageFrame, expected) {
    if (display) throw new Error('Missing stationary display reference')
    if (pageFrame !== start || expected.x !== 0 || expected.phase !== 0) throw new Error('Missing page reference')
    reference = pixels
    measureSelection()
    const result = inspectPixels(pixels, expected)
    if (!result.blue || result.wrongStripe || result.misplaced) throw new Error('Invalid page reference')
    return result
  }

  // Chrome can lose the entire viewport, including the frame counter.
  // A single color across every possible form position proves the form
  // disappeared even when no page frame can be assigned to the image.
  function inspectUnnumbered(ctx) {
    const pixels = ctx.getImageData(left, top, stride, height).data
    const words = new Uint32Array(pixels.buffer)
    const solid = words.every(word => word === words[0])
    return { solidRGBA: solid ? Array.from(pixels.subarray(0, 4)) : null }
  }

  return {
    inspect({ctx, width: w, height: h}, {pageFrame}) {
      if (w !== innerWidth * scale || h !== innerHeight * scale) throw new Error('Wrong compositor image scale')
      if (pageFrame === null) return inspectUnnumbered(ctx)
      if (display && !reference && pageFrame < start) readDisplayReference(ctx)
      if (pageFrame < start || pageFrame > end) return null
      const expected = motion.positions.get(pageFrame)
      if (!expected) throw new Error('No placement for page frame ' + pageFrame)
      const pixels = ctx.getImageData(left, top, stride, height).data
      const result = reference ? inspectPixels(pixels, expected) : checkPageReference(pixels, pageFrame, expected)
      if (compareEdges && !display) result.cropChanges = changedInCrop(ctx,expected.x)
      if (!display) replayFaults(pixels, pageFrame, expected, result)
      const repeated = previous?.frame === pageFrame - 1 && result.blue > 0 &&
        pixels.every((byte, i) => previous.pixels[i] === byte)
      previous = { frame: pageFrame, pixels }
      return { ...expected, ...result, repeated }
    },
    summarize: () => display ? { palette } : controls,
  }
}

const fails = value => value.wrongStripe > 0 || value.misplaced > 0 || value.different > 0 || value.cropChanges > 0 || value.repeated

function checkControls(frames, controls, start, afterLoss) {
  const clean = frames.filter(row => row.pageFrame >= start && row.pageFrame <= start + 3)
  if (!controls || new Set(clean.map(row => row.pageFrame)).size !== 4 || clean.some(row => fails(row.value))) {
    return 'Missing clean moving page frames for the fault checks'
  }
  if (controls.missingHighlight.selectionDifferences !== controls.selectedPixels || controls.changedPixel.selectionDifferences !== 1) {
    return 'Selection fault did not reach the expected pixels'
  }
  for (const fault of ['blank', 'stale', 'missingHighlight', 'changedPixel']) {
    const replay = clean.map(row => row.value)
    replay[clean.findIndex(row => row.pageFrame === controls.frame)] = controls[fault]
    if (replay.filter(fails).length !== 1) return 'Did not catch exactly one ' + fault + ' frame'
  }
  if (afterLoss && (!controls.oldContent || controls.oldContent.stamp !== 0 || !fails(controls.oldContent))) return 'Old content at the right position went undetected'
  try {
    requirePageFrameSpan(clean.map(row => row.pageFrame).filter(frame => frame !== controls.frame), start, start + 3)
    return 'A missing frame passed the coverage check'
  } catch (error) {
    if (!(error instanceof IncompleteScreencastError)) throw error
    return null
  }
}

function inspectRecording(rows, { start, end, box, scale }) {
  const shown = rows.map(row => row.pageFrame)
  const frames = rows.filter(row => row.pageFrame !== null && row.value)
  let coverageError = null
  try {
    requirePageFrameSpan(shown, start, end)
  } catch (error) {
    coverageError = error.message
  }
  const missing = []
  const recorded = new Set(shown)
  for (let frame = start; frame <= end; frame++) if (!recorded.has(frame)) missing.push(frame)
  const area = box.width * box.height * scale * scale
  const matching = predicate => frames.filter(row => predicate(row.value)).map(row => row.pageFrame)
  const first = rows.findLastIndex(row => row.pageFrame !== null && row.pageFrame <= start)
  const last = rows.findIndex(row => row.pageFrame !== null && row.pageFrame >= end)
  const span = rows.slice(Math.max(0, first), last < 0 ? rows.length : last + 1)
  const unreadable = span.filter(row => row.pageFrame === null)
    .map(({ index, t, value }) => ({ index, t, solidRGBA: value.solidRGBA }))
  return {
    start, end, scale, coverageError, missing, frames, unreadable,
    absent: matching(value => value.blue === 0),
    repeated: matching(value => value.repeated),
    stale: matching(value => value.stamp >= 0 && value.stamp < value.phase),
    blank: matching(value => value.white === area),
    changed: matching(fails),
  }
}

function invalid(recording) {
  return Boolean(recording.coverageError || recording.missing.length || recording.unreadable.length || recording.changed.length)
}

export function lossFailed(pixels) {
  if (invalid(pixels) || pixels.controlError) return true
  const display = pixels.display
  return Boolean(display && (invalid(display) || display.interruptions.length || display.trace.problems.length))
}

async function compareDisplay(page, recording, config, chrome, driven) {
  const { frames, trace, samples, viewport, directory } = recording
  const { rows, summary } = await scoreScreencast(page, { encoding: 'png', frames }, {
    context: { ...config, display: true }, createScorer: compareForm,
  })
  const display = inspectRecording(rows, config)
  const losses = driven.first ? [driven.first.loss.pageFrame, driven.second.loss.pageFrame] : []
  const comparison = compareLossTrace(trace, config.start, config.end, losses, chrome, rows)
  return {
    ...display, ...summary, viewport, directory, box: config.box, travel: config.travel,
    interruptions: samples.filter(sample => sample.interrupted),
    trace: comparison,
  }
}

export async function recordLossFrames(page, scale, unselected, drive, screen, engine, compareEdges = false) {
  const recorder = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1 }, { clockPaint: 'dom' })
  let finish
  try {
    if (screen) finish = await startDisplay(page, screen, engine)
    await recorder.start()
    // fixed-wait: the reference must follow the first painted clock strip.
    await pageFrameNow(page)
    const config = await page.evaluate(tracing => {
      const box = window.originalField.form.getBoundingClientRect().toJSON()
      const edges = [box.left, box.top, box.right, box.bottom]
      if (!edges.every(edge => Number.isInteger(edge * devicePixelRatio))) throw new Error('Form starts off the device grid')
      const travel = Math.floor((innerWidth - box.right) / 2)
      if (box.bottom > innerHeight || box.left < 0 || travel < 1) throw new Error('The moving form must fit the viewport')
      const motion = window.lossMotion
      motion.tracing = tracing
      motion.travel = travel
      motion.stripe = 8
      motion.start = (window.__screencastClock.current() ?? 0) + 1
      const input = window.originalField
      const rect = input.getBoundingClientRect()
      const field = {
        left: rect.left + input.clientLeft, right: rect.left + input.clientLeft + input.clientWidth,
        top: rect.top + input.clientTop, bottom: rect.top + input.clientTop + input.clientHeight,
      }
      return { box, field, travel, stripe: motion.stripe, colors: motion.colors, start: motion.start }
    }, Boolean(screen))
    requireClearOfClock(config.box, 'Moving form')
    await page.waitForFunction(() => window.lossMotion.positions.size >= 4)
    const driven = await drive()
    // fixed-wait: include the painted page after the last return.
    const end = await pageFrameNow(page)
    const capture = await recorder.stop({ throughPageFrame: end, timeoutMs: 5000 })
    await page.evaluate(() => { window.lossMotion.running = false })
    const recording = await finish?.()
    const context = { ...config, scale, end, compareEdges }
    const reference = { kind: 'image', encoding: 'png', data: unselected }
    const { rows, summary } = await scoreScreencast(page, capture, { reference, context, createScorer: compareForm })
    const pixels = inspectRecording(rows, context)
    pixels.controls = summary
    pixels.controlError = checkControls(pixels.frames, summary, config.start, Boolean(driven.first))
    if (recording) pixels.display = await compareDisplay(page, recording, context, rows, driven)
    return { ...driven, pixels }
  } finally {
    try {
      await finish?.()
    } finally {
      try {
        await page.evaluate(() => {
          window.lossMotion.running = false
          window.lossMotion.calibration?.remove()
        })
      } finally {
        await recorder.dispose()
      }
    }
  }
}
