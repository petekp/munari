// Scroll anchor probe — a captured marker against a native marker on every page
// frame of a compositor wheel scroll.
//
// The law: while the page scrolls under the wheel, a card drawn on a canvas inside
// the scrolling section stays where the page would show it, on every page frame.
// The fixture's card is flat and still, so only the scroll moves it.
//
// Method: one page load per attempt, recorded on the platform recorder (BeginFrame
// control on Linux, a screencast with a page clock strip on macOS). The drive
// moves the pointer over the page and sends WHEEL_STEPS wheel events. The recording
// must show every page frame from before the drive to its end
// (instruments/recordPageFrames.mjs). A recording that skips one is refused and
// made again, up to RECORD_ATTEMPTS times, and then the probe fails. The image
// of the last page frame at or before the drive is the base: each later image
// is scored by the vertical distance between the two markers' centres, in CSS
// px, against the base. It fails when the wheel moved the page less than
// MIN_SCROLL px, when a marker is missing from any image, when MIN_FRAMES or fewer
// images show the native marker moved from the base, or when the distance drifts past MAX_DRIFT px.
// Images are scored below the page clock strip, which draws at the viewport's
// top left.
//
// Limits: one machine and one wheel step size; a change the compositor makes
// between page frames is judged only in the images that happen to show it.
//
//   API_PROOF_OUTPUT       the folder for the base image, the scored images and the JSON
//   SCROLL_ANCHOR_CANVAS=fixed  pins the canvas to the viewport, which must fail the probe
//   SCROLL_ANCHOR_FAULT=drop-frame  records no image of one page frame, which must fail the probe
import { tmpdir } from 'node:os'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { setChromeViewport } from '../chromeViewport.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { CLOCK_CLEAR_Y, recordPageFrames, recordWithRetries } from '../recordPageFrames.mjs'

const output = process.env.API_PROOF_OUTPUT ?? path.join(tmpdir(), 'munari-api/evidence/scroll-anchor')
const WHEEL_STEPS = 15
const WHEEL_DELTA_Y = 12
const WHEEL_GAP_MS = 8
const MIN_SCROLL = 150
// Images that must show the page moved from the base: the scroll is judged
// across many page frames, not one jump.
const MIN_FRAMES = 10
const MAX_DRIFT = 1.5
// Page frames recorded after the last one the drive waits for.
const FRAMES_AFTER = 4
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Runs in the page: serialized, so it reads no module scope. Scores each image
// below the clock strip by the vertical distance between the centres of the
// blue (captured) and pink (native) markers, and the native marker's centre,
// both in CSS px; null when either marker is missing.
function createMarkerScorer(_reference, { clearY }) {
  return {
    inspect(image) {
      const scale = image.width / innerWidth
      if (Math.abs(image.height / innerHeight - scale) > 0.01) throw new Error(`A recorded image is ${image.width} x ${image.height} px on a ${innerWidth} x ${innerHeight} page`)
      const top = Math.ceil(clearY * scale)
      const { data, width, height } = image.ctx.getImageData(0, top, image.width, image.height - top)
      let blue = 0, blueY = 0, pink = 0, pinkY = 0
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        if (data[i + 2] > 220 && data[i] < 35 && data[i + 1] < 35) { blue++; blueY += y }
        if (data[i + 2] > 220 && data[i] > 220 && data[i + 1] < 35) { pink++; pinkY += y }
      }
      return blue >= 4 && pink >= 4 ? { distance: (blueY / blue - pinkY / pink) / scale, native: pinkY / pink / scale } : null
    },
    summarize: () => null,
  }
}

async function prepare(page, url, errors) {
  await setChromeViewport(page, { width: 1200, height: 900 })
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(url, { waitUntil: 'load' })
  if (!await page.evaluate(() => 'drawElementImage' in document.createElement('canvas').getContext('2d'))) throw new Error('HTML capture is required')
  await page.evaluate(() => document.fonts.ready)
  // The hold on the page copy starts once the scene has drawn the card.
  await page.waitForSelector('.place [data-munari-held]')
}

/**
 * Every page frame of one wheel scroll, with the marker distance of each image.
 * Throws IncompleteScreencastError when the recording skipped a page frame.
 */
async function scrollOnce(recorder, browser, url) {
  const opened = await recorder.openPage(browser)
  const { page } = opened
  const errors = []
  try {
    await prepare(page, url, errors)
    const recording = await recordPageFrames(opened, {
      framesAfter: FRAMES_AFTER,
      dropMiddlePageFrame: process.env.SCROLL_ANCHOR_FAULT === 'drop-frame',
      pageErrors: errors,
      async drive() {
        const startTop = await page.evaluate(() => document.querySelector('.scroller').scrollTop)
        await page.mouse.move(350, 600)
        for (let i = 0; i < WHEEL_STEPS; i++) { await page.mouse.wheel({ deltaY: WHEEL_DELTA_Y }); await sleep(WHEEL_GAP_MS) }
        return page.evaluate((start) => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.querySelector('.scroller').scrollTop - start)))), startTop)
      },
      scorerFor: () => ({ context: { clearY: CLOCK_CLEAR_Y }, createScorer: createMarkerScorer }),
    })
    return { recording, scrolled: recording.driven, errors }
  } finally {
    await opened.close()
  }
}

const server = await createServer({ configFile: false, root: import.meta.dirname, logLevel: 'warn', server: { host: '127.0.0.1', port: 0, fs: { allow: [path.resolve(import.meta.dirname, '../..')] } } })
await server.listen()
const url = `http://127.0.0.1:${server.httpServer.address().port}/${process.env.SCROLL_ANCHOR_CANVAS === 'fixed' ? '?canvas=fixed' : ''}`
const recorder = platformRecorder()
const browser = await recorder.launch([...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement'])
try {
  await mkdir(output, { recursive: true })
  const { value: { recording, scrolled, errors }, refusals } = await recordWithRetries('scroll-anchor', () => scrollOnce(recorder, browser, url))
  const [base, ...measured] = recording.rows
  if (base.value === null) throw new Error('Both markers must be visible before scrolling')
  if (measured.some((row) => row.value === null)) throw new Error('A recorded scroll frame lost a marker that should remain visible')
  const moved = measured.filter((row) => Math.abs(row.value.native - base.value.native) >= 1)
  if (moved.length <= MIN_FRAMES) throw new Error(`Only ${moved.length} recorded images show the page scrolled from the base; the scroll must span more than ${MIN_FRAMES}`)
  const samples = measured.map((row) => ({ frame: row.pageFrame, offset: row.value.distance - base.value.distance }))
  const maxRelativeDrift = Math.max(...samples.map((sample) => Math.abs(sample.offset)))
  const image = (index) => Buffer.from(recording.capture.frames.find((frame) => frame.index === index).data, 'base64')
  await writeFile(path.join(output, 'before.png'), image(base.index))
  for (const row of measured) await writeFile(path.join(output, `frame-${row.pageFrame}.png`), image(row.index))
  const pageFrames = [recording.startFrame, recording.endFrame]
  await writeFile(path.join(output, 'record.json'), JSON.stringify({ frames: measured.length, pageFrames, refusals, errors }, null, 2))
  await writeFile(path.join(output, 'pixels.json'), JSON.stringify({ framesMeasured: samples.length, maxRelativeDrift, samples }, null, 2))
  console.log(JSON.stringify({ frames: measured.length, pageFrames, refusals, errors }))
  console.log(JSON.stringify({ scrolled, framesMeasured: samples.length, framesMoved: moved.length, maxRelativeDrift }))
  if (scrolled < MIN_SCROLL) console.error('The wheel must actually scroll the page; drift without travel proves nothing')
  if (errors.length || scrolled < MIN_SCROLL || maxRelativeDrift > MAX_DRIFT) process.exitCode = 1
} finally {
  await browser.close()
  await server?.close()
}
