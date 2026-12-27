// Scroll recorder — records every page frame of one wheel scroll for
// gate:gpu-scroll-sync, on Linux and macOS alike.
//
// The law: while the scroll runs, each page frame waits until Node has the
// picture of the one before. Chrome keeps scrolling the page meanwhile, as it
// does on any page whose script is busy, so a canvas that depends on the script
// is seen trailing, and no page frame goes unrecorded.
//
// The fault: the hosted Linux runner starts a page frame before the last one is
// on screen, and then never shows some of them. The plain screencast missed a
// page frame in 10 of 45 recordings there, and in 5 of 60 and 9 of 60 with 40
// and 80 ms of work added to each frame. With the wait it missed none in 60: the
// fixed canvas trailed 66 px in 20 of 20, and the anchored ones 0 px in 40 of 40
// (2026-12-27). BeginFrame control cannot show a trailing canvas
// (../beginFrames.mjs).
//
// This file owns the browser launch, the page and the recording. run.mjs owns
// the scene, the scorer and every verdict.

import { IncompleteScreencastError } from '../screencastCoverage.ts'
import { createScreencastRecorder } from '../screencastRecording.ts'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { decodePng } from '../quality/png.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The page asks here, on its own origin, for the picture of a page frame. */
export const PICTURE_PATH = '/__picture-of-frame'
const IMAGE_SIZE = { maxWidth: 1280, maxHeight: 800 }
const WHEEL_GAP_MS = 16
// About the 120 ms after the last wheel in which the page moves its canvas, at 60 Hz.
const FRAMES_AFTER_SCROLL = 8
// The longest wait in 60 hosted recordings was 474 ms (2026-12-27). A wait that
// runs out lets the page go on, and the span check refuses what it missed.
const PICTURE_LIMIT_MS = 3000

export function createScrollRecorder() {
  const pictures = createPictureWaits()
  return {
    /** Middleware for PICTURE_PATH: answers once the picture of `frame` is here. */
    async answerPicture(request, response) {
      const frame = Number(new URL(request.url, 'http://localhost').searchParams.get('frame'))
      if (!await pictures.through(frame)) console.warn(`[scroll-probe] no picture of page frame ${frame} within ${PICTURE_LIMIT_MS} ms`)
      response.end()
    },
    launch(args) {
      return launchChrome({ executablePath: requireChrome(), headless: true, args })
    },
    async openPage(browser) {
      const page = await browser.newPage()
      return {
        page,
        recordScroll: (scroll) => recordScroll(page, pictures, scroll),
        close: () => page.close(),
      }
    },
  }
}

function createPictureWaits() {
  let newest = 0
  const waits = new Set()
  return {
    restart() { newest = 0 },
    received(frame) {
      newest = frame
      for (const wait of waits) if (newest >= wait.frame) wait.settle(true)
    },
    /** True once a picture shows `frame` or a later one, false when the limit passes first. */
    through(frame) {
      if (newest >= frame) return Promise.resolve(true)
      return new Promise((resolve) => {
        const wait = {
          frame,
          settle(arrived) {
            clearTimeout(timer)
            waits.delete(wait)
            resolve(arrived)
          },
        }
        const timer = setTimeout(() => wait.settle(false), PICTURE_LIMIT_MS)
        waits.add(wait)
      })
    },
  }
}

// The page frame a picture shows, or null when it shows no clock. Node reads the
// strip installScreencastClock draws, because the page is busy waiting. A strip
// that moved or changed reads as null, and no recording starts.
const STRIP = { left: 2, top: 10, cell: 4, preamble: [1, 0, 1, 0, 1, 1, 0, 0], frameBits: 24 }
function pageFrameIn(data) {
  const y = STRIP.top + STRIP.cell / 2
  const image = decodePng(Buffer.from(data, 'base64'), { rows: y + 1 })
  const bit = (i) => Number(image.data[(y * image.width + STRIP.left + i * STRIP.cell + STRIP.cell / 2) * 4] > 127)
  if (STRIP.preamble.some((expected, i) => bit(i) !== expected)) return null
  let frame = 0
  for (let i = 0; i < STRIP.frameBits; i++) frame |= bit(STRIP.preamble.length + i) << i
  return frame
}

// Runs in the page. Installed after the clock, so the clock has numbered this
// frame when `hold` runs, and the picture to wait for is the one before it.
// Resolves with a page frame whose picture Node has, after two waits.
function waitForEachPicture(path) {
  window.__pictureWaits = { on: true }
  return new Promise((resolve) => {
    let waited = 0
    const hold = () => {
      if (!window.__pictureWaits.on) return
      const before = window.__screencastClock.current() - 1
      const request = new XMLHttpRequest()
      request.open('GET', `${path}?frame=${before}`, false)
      request.send()
      waited++
      if (waited === 2) resolve(before)
      requestAnimationFrame(hold)
    }
    requestAnimationFrame(hold)
  })
}

async function recordScroll(page, pictures, { steps, deltaY, score }) {
  pictures.restart()
  const rec = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1, ...IMAGE_SIZE }, {
    onImage(data) {
      const frame = pageFrameIn(data)
      if (frame !== null) pictures.received(frame)
    },
  })
  await rec.start()
  if (!await pictures.through(1)) throw new IncompleteScreencastError('No picture showed the page clock')
  const scrollStartFrame = await page.evaluate(waitForEachPicture, PICTURE_PATH)
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel({ deltaY })
    // fixed-wait: the time between two wheel events of one scroll
    await sleep(WHEEL_GAP_MS)
  }
  const scrollEndFrame = await page.evaluate(() => window.__screencastClock.current())
  await pictures.through(scrollEndFrame + FRAMES_AFTER_SCROLL)
  await page.evaluate(() => { window.__pictureWaits.on = false })
  const capture = await rec.stop({ throughPageFrame: scrollEndFrame, timeoutMs: PICTURE_LIMIT_MS })
  const scored = await score(capture)
  await rec.dispose()
  return { scored, scrollStartFrame, scrollEndFrame }
}
