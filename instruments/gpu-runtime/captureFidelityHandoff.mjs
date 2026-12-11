// Capture fidelity handoff check — a focused field keeps its ring on every
// page frame of four page-to-scene round trips.
//
// The fault, measured 2026-12-04: the copy drawn during the lifting phase
// matched a ring only through its [data-focus-visible] twin, so a ring written
// without the twin vanished for one frame of every handoff (decisions.md #63).
// A page frame nobody recorded is where that frame hides, so the handoffs
// record on gate:handoff-fidelity's recorder (handoff-fidelity/recorders.mjs)
// and the images must show every page frame from before the first lift to
// after the last landing (recordPageFrames.mjs).
//
// Ownership: `captureFidelityCheck.mjs` owns the fixture and its geometry;
// this module owns the recording browser, the ring scorer and the assertions.

import assert from 'node:assert/strict'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { recordPageFrames, recordWithRetries, requireClearOfClock } from '../recordPageFrames.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { enterScene, GPU_FIXTURE, HANDOFFS, loadFixture, RING_SHARE } from './captureFidelityCheck.mjs'

// The handoffs record in a browser of their own, launched by the recorder
// gate:handoff-fidelity uses, at 800 × 600 CSS px and device scale 1.
export const HANDOFF_BROWSER_ARGS = [
  ...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--ignore-gpu-blocklist', '--window-size=800,600',
  '--force-device-scale-factor=1', '--hide-scrollbars', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  ...(process.env.CI ? ['--no-sandbox'] : []),
]
const FRAMES_AFTER_HANDOFFS = 4

// Runs in the page: serialized, so it reads no module scope. Counts the dark
// pixels 1 to 3 CSS px outside the field, where the focus ring draws.
function createRingScorer(_reference, { input }) {
  return {
    inspect(image) {
      const scale = image.width / innerWidth
      if (Math.abs(image.height - innerHeight * scale) > 0.5) throw new Error(`A recorded image is ${image.width} x ${image.height} px on a ${innerWidth} x ${innerHeight} page`)
      const left = Math.max(0, Math.floor((input.x - 3) * scale))
      const top = Math.max(0, Math.floor((input.y - 3) * scale))
      const right = Math.min(image.width, Math.ceil((input.x + input.w + 3) * scale))
      const bottom = Math.min(image.height, Math.ceil((input.y + input.h + 3) * scale))
      const { data } = image.ctx.getImageData(left, top, right - left, bottom - top)
      let dark = 0
      for (let y = 0; y < bottom - top; y++) for (let x = 0; x < right - left; x++) {
        const cx = (left + x + 0.5) / scale, cy = (top + y + 0.5) / scale
        const out = Math.max(Math.max(input.x - cx, 0, cx - (input.x + input.w)), Math.max(input.y - cy, 0, cy - (input.y + input.h)))
        if (out < 1 || out > 3) continue
        const i = (y * (right - left) + x) * 4
        if (Math.max(data[i], data[i + 1], data[i + 2]) < 110) dark++
      }
      return dark
    },
    summarize: () => null,
  }
}

/**
 * Ring dark pixels on every page frame of four page-to-scene round trips.
 * The images must show every page frame from the one before the first lift
 * to the one after the last landing, or the recording is refused and made
 * again: a page frame nobody recorded is where a vanished ring would hide.
 */
async function recordHandoffs(browser, recorder, baseUrl, query) {
  const { value, refusals } = await recordWithRetries(`capture fidelity handoff, ${recorder.name}`, () => recordHandoffsOnce(browser, recorder, baseUrl, query))
  return { ...value, refusals }
}

async function recordHandoffsOnce(browser, recorder, baseUrl, query) {
  const opened = await recorder.openPage(browser)
  try {
    const { errors, geometry } = await loadFixture(opened.page, baseUrl, query, GPU_FIXTURE)
    requireClearOfClock({ y: geometry.input.y - 3 }, 'capture fidelity ring')
    const drive = async () => {
      for (let i = 0; i < HANDOFFS; i++) {
        await enterScene(opened.page, true)
        await enterScene(opened.page, false)
      }
    }
    const started = performance.now()
    const { rows: span, startFrame, endFrame } = await recordPageFrames(opened, {
      drive,
      framesAfter: FRAMES_AFTER_HANDOFFS,
      scorerFor: () => ({ context: { input: geometry.input }, createScorer: createRingScorer }),
      dropMiddlePageFrame: process.env.CAPTURE_FIDELITY_FAULT === 'drop-frame',
      pageErrors: errors,
    })
    const seconds = Math.round((performance.now() - started) / 100) / 10
    assert.deepEqual(errors, [], `capture fidelity handoff errors: ${errors.join('; ')}`)
    // The first image of the span shows the page at rest before the first lift.
    const reference = span[0].value
    const rings = span.map((row) => row.value)
    const worst = rings.reduce((most, ring) => Math.max(most, Math.abs(ring - reference)), 0)
    return { images: span.length, pageFrames: [startFrame, endFrame], seconds, reference, worst, min: Math.min(...rings) }
  } finally {
    await opened.close()
  }
}

/**
 * The ring on every recorded page frame of the handoffs, then the same with
 * the ring written without its twin, which the detector must catch.
 */
export async function checkHandoffRing(baseUrl) {
  const recorder = platformRecorder()
  const browser = await recorder.launch(HANDOFF_BROWSER_ARGS)
  let handoff
  let fault
  try {
    handoff = await recordHandoffs(browser, recorder, baseUrl, 'note=18.5px')
    fault = await recordHandoffs(browser, recorder, baseUrl, `note=18.5px&ring=${encodeURIComponent('input:focus-visible')}`)
  } finally {
    await browser.close()
  }
  assert.ok(handoff.images >= 2 * HANDOFFS, `the handoff recorded only ${handoff.images} images`)
  assert.ok(handoff.reference > 0, 'the page drew no focus ring before the first handoff')
  assert.ok(handoff.worst <= RING_SHARE * handoff.reference, `a handoff frame's ring differs by ${handoff.worst} of ${handoff.reference} dark pixels (min ${handoff.min})`)
  assert.ok(fault.reference > 0, 'the page drew no focus ring before the first handoff of the fault run')
  assert.ok(fault.worst > RING_SHARE * fault.reference, `the handoff detector missed a ring with no twin: ${JSON.stringify(fault)}`)
  return { handoff: { recorder: recorder.name, ...handoff }, fault }
}
