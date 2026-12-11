// API preparation probe — what the page shows of a focused, selected input while a scene
// is still being prepared, on every page frame after the request.
//
// The law: from a request for the scene until it resolves, the page keeps showing the
// original input, with its selection, so the clip around it stays as it was before the
// request, and focus and selection are the same when the page returns. A frame that
// differs shows the preparation replacing the content it must preserve.
//
// A probe that judges frames records through platformRecorder and counts an image only
// when the page's clock strip names its page frame (instruments/recordPageFrames.mjs).
// The recording must show every page frame from before the request to after it, or it is
// refused as incomplete and made again, up to RECORD_ATTEMPTS times, and then the probe
// fails. Raw Page.startScreencast frames were selected by comparing their timestamps with
// Date.now(); hosted Linux image timestamps ran 80+ ms ahead of their page frames
// (2026-12-01), so that window could not name the frames after the request, and a
// skipped frame went unseen. Frames are selected and timed by page frame, through the
// page clock.
//
// The reference is the last image showing a page frame before the request. The clock
// strip draws at the viewport's top left, so the clip starts below it
// (requireClearOfClock). Each judged image is the mean absolute difference per channel
// value, 0 to 255, over the clip against the reference.
//
// Limits: one machine and one scene, and a change the compositor makes between page
// frames is judged only in the images that happen to show it. The clip is fixed before
// the request. The judged images run from the request to FRAMES_AFTER page frames
// past the PREPARING_MS wait.
//
// This module owns the drive and the pass rule. recordPageFrames.mjs owns the recording.
//
//   API_PROOF_URL  the URL printed by npm run probe:api-lab
//   API_PROOF_OUTPUT  folder for the recorded images and results.json
//   API_PREPARATION_FAULT=drop-frame  records no image of one page frame, which must fail the probe
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { setChromeViewport } from '../chromeViewport.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { recordPageFrames, recordWithRetries, requireClearOfClock } from '../recordPageFrames.mjs'

const origin = process.env.API_PROOF_URL
assert.ok(origin, 'Set API_PROOF_URL to the URL printed by npm run probe:api-lab.')
const output = process.env.API_PROOF_OUTPUT ?? path.join(tmpdir(), 'munari-api/preparation')
await mkdir(output, { recursive: true })

// Mean absolute difference per channel value (0 to 255) over the clip.
const MAX_ERROR = 0.5
// The scene stays in preparation this long after the request is seen.
const PREPARING_MS = 700
// Page frames recorded after the last one the drive waits for.
const FRAMES_AFTER = 4
// Images written beside results.json.
const SAVED_IMAGES = 8

const recorder = platformRecorder()
const browser = await recorder.launch([...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'])

// Runs in the page: serialized, so it reads no module scope. Keeps the clip of every
// image, and once all are in measures each image after the request against the last
// image showing a page frame before it. The clip is in CSS px; an image of another
// scale is read at its scale.
function createClipScorer(_reference, { clip, restFrame, requestFrame, requestTime }) {
  const entries = []
  return {
    inspect(image, frame) {
      const scale = image.width / innerWidth
      if (Math.abs(image.height - innerHeight * scale) > 1) throw new Error('A recorded image is ' + image.width + ' x ' + image.height + ' px on a ' + innerWidth + ' x ' + innerHeight + ' page')
      const time = frame.pageFrame === null ? null : window.__screencastClock.timeOf(frame.pageFrame)
      const { data } = image.ctx.getImageData(clip.x * scale, clip.y * scale, clip.width * scale, clip.height * scale)
      entries.push({ index: frame.index, pageFrame: frame.pageFrame, time, data })
      return null
    },
    summarize() {
      const prior = entries.findLast((entry) => entry.pageFrame !== null && entry.pageFrame <= restFrame)
      if (prior === undefined) return null
      const rows = entries
        .filter((entry) => entry.pageFrame !== null && entry.pageFrame > requestFrame)
        .map((entry) => {
          if (entry.data.length !== prior.data.length) throw new Error('A recorded image has another scale than the reference')
          let error = 0
          for (let i = 0; i < prior.data.length; i++) error += Math.abs(prior.data[i] - entry.data[i])
          return { index: entry.index, pageFrame: entry.pageFrame, at: Math.round(entry.time - requestTime), error: error / prior.data.length }
        })
      return { priorIndex: prior.index, rows }
    },
  }
}

/**
 * One recording of the request, with the state the page showed while the scene was
 * preparing and after it returned. Throws IncompleteScreencastError when the
 * recording skipped a page frame.
 */
async function prepareOnce() {
  const opened = await recorder.openPage(browser)
  const { page } = opened
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  try {
    await setChromeViewport(page, { width: 1280, height: 900 })
    await page.bringToFront()
    await page.goto(origin + '/?scene=controls&framed&delayScene', { waitUntil: 'load' })
    await page.waitForFunction(() => window.__apiControls?.status?.supported && document.querySelector('[data-api-live] input'))
    await page.evaluate(() => document.fonts.ready)
    await page.focus('[data-api-live] input')
    const clip = await page.evaluate(() => {
      const input = document.querySelector('[data-api-live] input')
      window.originalInput = input
      input.setSelectionRange(0, 4)
      const r = input.getBoundingClientRect()
      return { x: Math.floor(r.x - 4), y: Math.floor(r.y - 4), width: Math.ceil(r.width + 8), height: Math.ceil(r.height + 8) }
    })
    requireClearOfClock(clip, 'api-preparation')
    const recording = await recordPageFrames(opened, {
      framesAfter: FRAMES_AFTER,
      dropMiddlePageFrame: process.env.API_PREPARATION_FAULT === 'drop-frame',
      pageErrors: errors,
      async drive() {
        const restFrame = await page.evaluate(() => new Promise((resolve) => {
          const frame = window.__screencastClock.current()
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(frame)))
        }))
        const request = await page.evaluate(() => {
          const requestFrame = window.__screencastClock.current()
          const requestTime = Number(document.timeline.currentTime)
          window.__apiControls.request(true)
          return { requestFrame, requestTime }
        })
        await page.waitForFunction(() => window.__apiControls.status.isTransitioning && !window.__apiControls.sceneResolved)
        const preparing = await page.evaluate(() => ({
          focus: document.activeElement === window.originalInput,
          selection: [window.originalInput.selectionStart, window.originalInput.selectionEnd],
          status: window.__apiControls.status,
          resolved: window.__apiControls.sceneResolved,
        }))
        const capture = await page.evaluate(() => window.originalInput.closest('canvas').toDataURL())
        await page.evaluate((ms) => new Promise((resolve) => {
          const end = performance.now() + ms
          const sample = () => (performance.now() >= end ? resolve() : requestAnimationFrame(sample))
          sample()
        }), PREPARING_MS)
        return { restFrame, ...request, preparing, capture }
      },
      scorerFor: (driven) => ({
        context: { clip, restFrame: driven.restFrame, requestFrame: driven.requestFrame, requestTime: driven.requestTime },
        createScorer: createClipScorer,
      }),
    })
    const { summary, driven } = recording
    assert.ok(summary !== null, 'no image showed a page frame before the request')
    const judged = new Set(recording.rows.map((row) => row.index))
    const pixelFrames = summary.rows.filter((row) => judged.has(row.index))
    const imageOf = (index) => {
      const image = recording.capture.frames.find((frame) => frame.index === index)
      assert.ok(image, 'the recording holds no image ' + index)
      return Buffer.from(image.data, 'base64')
    }
    const saved = recording.rows.slice(0, SAVED_IMAGES).map((row) => ({ index: row.index, pageFrame: row.pageFrame, png: imageOf(row.index) }))
    const lastRow = recording.rows.at(-1)
    assert.ok(lastRow, 'the recording holds no image of the preparation')
    const rest = imageOf(summary.priorIndex)
    const last = imageOf(lastRow.index)
    assert.ok(!driven.preparing.resolved && driven.preparing.focus)
    await page.waitForFunction(() => window.__apiControls.status.presentation === 'scene')
    await page.evaluate(() => window.__apiControls.request(false))
    await page.waitForFunction(() => window.__apiControls.status.presentation === 'page' && !window.__apiControls.status.isTransitioning)
    const returned = await page.evaluate(() => ({
      same: document.querySelector('[data-api-live] input') === window.originalInput,
      focus: document.activeElement === window.originalInput,
      selection: [window.originalInput.selectionStart, window.originalInput.selectionEnd],
    }))
    return { preparing: driven.preparing, capture: driven.capture, returned, pixelFrames, errors, rest, last, saved, span: [recording.startFrame, recording.endFrame] }
  } finally {
    await opened.close()
  }
}

try {
  const { value, refusals } = await recordWithRetries('api-preparation', prepareOnce)
  const { preparing, capture, returned, pixelFrames, errors, rest, last, saved, span } = value
  await writeFile(path.join(output, 'captured-selection.png'), Buffer.from(capture.split(',')[1], 'base64'))
  await writeFile(path.join(output, 'page-selection.png'), rest)
  await writeFile(path.join(output, 'preparing-selection.png'), last)
  await writeFile(path.join(output, 'frame-pages.json'), JSON.stringify(saved.map(({ index, pageFrame }) => ({ index, pageFrame })), null, 2))
  for (const [i, image] of saved.entries()) await writeFile(path.join(output, 'frame-' + i + '.png'), image.png)
  assert.ok(pixelFrames.length > 0, 'The compositor must supply preparation frames')
  assert.ok(pixelFrames.every((frame) => frame.error <= MAX_ERROR), JSON.stringify(pixelFrames))
  assert.ok(returned.same && returned.focus)
  assert.deepEqual(returned.selection, [0, 4])
  assert.deepEqual(errors, [])
  const result = { preparing, returned, pixelFrames, errors, span, refusals, browser: await browser.version() }
  await writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
} finally {
  await browser.close()
}
