// Scroll recorders — the two ways gate:gpu-scroll-sync records the page frames
// of one scroll, picked by platform.
//
// The law: each recorder returns images whose clock strip names the page frame
// each one shows. The gate judges both with one scorer and one page-frame span
// check (requirePageFrameSpan), so a recording that misses a page frame is
// refused and retried, whichever recorder made it. The fixed-canvas fault runs
// under whichever recorder ran, so a recorder or pacing that hides lag fails.
//
// The fault: on hosted Linux runners Chrome renders in software at about 10
// page frames a second, and its screencast missed a page frame in 6 of 143
// nested recordings (2026-12-01). Under BeginFrame control the page draws a
// frame only when the gate sends a BeginFrame, and the BeginFrame returns that
// frame's screenshot, so a recording skips a page frame only when a BeginFrame
// returns no image. On the hosted runner chrome-headless-shell 158 returned all
// 8,056 screenshots of 106 recordings (2026-12-01). Chrome 159 refuses
// BeginFrame control on macOS ("BeginFrameControl is not supported on MacOS
// yet"), so macOS keeps the screencast.
//
// Each recorder owns its browser launch, its page target and its recording.
// run.mjs owns the scene, the scorer and every verdict.

import { existsSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { installScreencastClock } from '../screencastCoverage.ts'
import { createScreencastRecorder } from '../screencastRecording.ts'
import { requireChrome } from '../findChrome.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const pageFrameNow = (page) => page.evaluate(() => window.__screencastClock.current())

/** The recorder this platform supports: BeginFrame on Linux, the screencast elsewhere. */
export function platformScrollRecorder() {
  return process.platform === 'linux' ? beginFrameRecorder : screencastRecorder
}

// ── screencast ─────────────────────────────────────────────────────────────

// Measured image timestamps ran 80+ ms ahead of their page frames (2026-12-01).
const END_SLACK_MS = 400

const screencastRecorder = {
  name: 'screencast',
  reason: 'the gate uses BeginFrame control only on Linux; Chrome 159 refuses it on macOS',
  launch(args) {
    return puppeteer.launch({ executablePath: requireChrome(), headless: true, args })
  },
  async openPage(browser) {
    const page = await browser.newPage()
    return {
      page,
      recordScroll: (scroll) => recordScrollWithScreencast(page, scroll),
      close: () => page.close(),
    }
  },
}

async function recordScrollWithScreencast(page, { steps, deltaY, score }) {
  const rec = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1, maxWidth: 1280, maxHeight: 800 })
  await rec.start()
  await page.waitForFunction(() => window.__screencastClock.current() !== null)
  const scrollStartFrame = await pageFrameNow(page)
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel({ deltaY })
    await sleep(16)
  }
  // The judged span is named by page frames, which no image timestamp can
  // shift: it must show every page frame from the first wheel to the one read
  // here, after the last wheel. The stop is by time with END_SLACK_MS of slack:
  // a stop by page frame decodes images inside this page, and an image that
  // precedes the end frame's image fails the span check instead of shortening
  // the judged scroll. After the last wheel the page re-anchors its canvas and
  // the screencast skipped 15 page frames on m2 (2026-12-01), which the span
  // does not claim.
  const { frame: scrollEndFrame, at: scrollEndAt } = await page.evaluate(() => ({
    frame: window.__screencastClock.current(),
    at: performance.timeOrigin + performance.now(),
  }))
  await sleep(120)
  const capture = await rec.stop({ through: scrollEndAt + END_SLACK_MS, timeoutMs: 3000 })
  const scored = await score(capture)
  await rec.dispose()
  return { scored, scrollStartFrame, scrollEndFrame }
}

// ── BeginFrame ─────────────────────────────────────────────────────────────

const HEADLESS_SHELL_ENV = 'CHROME_HEADLESS_SHELL'
const FRAME_MS = 1000 / 60
// One BeginFrame per wheel step measured the fixed-canvas fault at 0 px in 3 m2
// container recordings. Three measured 66 px in 3 of 3 container and 3 of 3
// hosted recordings, in the first frame after each step (2026-12-01).
const FRAMES_PER_WHEEL = 3
// About the 120 ms the screencast records after the last wheel, at 60 Hz.
const FRAMES_AFTER_SCROLL = 8

const beginFrameRecorder = {
  name: 'BeginFrame',
  reason: 'the screencast missed page frames on the hosted Linux runner, and each BeginFrame returns the screenshot of the frame it draws',
  launch(args) {
    const executablePath = process.env[HEADLESS_SHELL_ENV]
    if (!executablePath || !existsSync(executablePath)) {
      throw new Error(
        `gate:gpu-scroll-sync records with BeginFrame control on Linux, which only chrome-headless-shell offers. ` +
          `Set ${HEADLESS_SHELL_ENV} to its executable (got ${executablePath ? JSON.stringify(executablePath) : 'nothing'}). ` +
          'In CI the gpu-gates step "Install chrome-headless-shell for the BeginFrame recordings" sets it; locally, run ' +
          '`npx @puppeteer/browsers install chrome-headless-shell@<your Chrome version>`.',
      )
    }
    return puppeteer.launch({
      executablePath,
      headless: 'shell',
      // BeginFrame refuses to run without --run-all-compositor-stages-before-draw.
      // With the screencast that flag still measured the fault at 66 px (2026-12-01).
      args: [...args, '--enable-begin-frame-control', '--run-all-compositor-stages-before-draw'],
    })
  },
  async openPage(browser) {
    const page = await openBeginFrameTarget(browser)
    const client = await page.createCDPSession()
    const pump = createFramePump(client)
    pump.start()
    return {
      page,
      recordScroll: (scroll) => recordScrollWithBeginFrames(page, pump, scroll),
      async close() {
        await pump.stop()
        await page.close()
      },
    }
  },
}

// Puppeteer's newPage cannot ask for BeginFrame control, so the target is
// created over the protocol and found again by a URL no other target has.
let beginFrameTargets = 0
export async function openBeginFrameTarget(browser) {
  const url = `about:blank#begin-frame-target-${++beginFrameTargets}`
  const session = await browser.target().createCDPSession()
  try {
    const [target] = await Promise.all([
      browser.waitForTarget((candidate) => candidate.url() === url, { timeout: 10_000 }),
      session.send('Target.createTarget', { url, enableBeginFrameControl: true }),
    ])
    const page = await target.page()
    if (!page) throw new Error('The BeginFrame target has no page')
    return page
  } finally {
    await session.detach()
  }
}

// The page draws no frame, runs no requestAnimationFrame and acknowledges no
// input until it gets a BeginFrame. Outside a recording the pump sends one each
// frame interval. A failed BeginFrame ends the pump, and stop() throws it.
export function createFramePump(client) {
  let loop = null
  let running = false
  const idleFrame = () => client.send('HeadlessExperimental.beginFrame', { interval: FRAME_MS })
  return {
    screenshotFrame: () =>
      client.send('HeadlessExperimental.beginFrame', {
        interval: FRAME_MS,
        screenshot: { format: 'png', optimizeForSpeed: true },
      }),
    start() {
      if (loop !== null) return
      running = true
      loop = (async () => {
        try {
          while (running) {
            await idleFrame()
            await sleep(FRAME_MS)
          }
          return null
        } catch (error) {
          // Without BeginFrames the page's waits time out with their own message,
          // so the cause is logged when it happens.
          console.error('[scroll-probe] BeginFrame pump failed:', error)
          return error
        }
      })()
    },
    async stop() {
      running = false
      const stopped = loop
      loop = null
      const failure = stopped === null ? null : await stopped
      if (failure !== null) throw failure
    },
  }
}

// Shoots frames back to back while `work` runs. A failed shot ends the loop and is
// thrown once `work` has ended, and an error from `work` is thrown in its place.
// The loop's rejection is handled from the start: awaited only after `work`, a shot
// that failed mid-drive reached Node as an unhandled rejection and ended the run.
export async function shootWhile(shoot, work) {
  let working = true
  let shotFailure = null
  const shooting = (async () => {
    while (working) await shoot()
  })().catch((error) => {
    shotFailure = error
  })
  try {
    await work()
  } finally {
    working = false
    await shooting
  }
  if (shotFailure !== null) throw shotFailure
}

async function recordScrollWithBeginFrames(page, pump, { steps, deltaY, score }) {
  const clock = await page.evaluateHandle(installScreencastClock)
  await pump.stop()
  const frames = []
  let sent = 0
  // A BeginFrame that returns no screenshot leaves a gap in the page frames the
  // images show, and the span check refuses the recording.
  const shoot = async (count) => {
    for (let i = 0; i < count; i++) {
      const { screenshotData } = await pump.screenshotFrame()
      sent++
      if (screenshotData) frames.push({ index: sent - 1, t: sent * FRAME_MS, data: screenshotData })
    }
  }
  await shoot(2)
  const scrollStartFrame = await pageFrameNow(page)
  for (let i = 0; i < steps; i++) {
    // Chrome acknowledges a wheel only after a later BeginFrame, so awaiting the
    // wheel before its frames waits out the protocol timeout (2026-12-01).
    await Promise.all([page.mouse.wheel({ deltaY }), shoot(FRAMES_PER_WHEEL)])
  }
  const scrollEndFrame = await pageFrameNow(page)
  await shoot(FRAMES_AFTER_SCROLL)
  pump.start()
  const scored = await score({ encoding: 'png', frames })
  await clock.evaluate((scope) => scope.dispose())
  await clock.dispose()
  return { scored, scrollStartFrame, scrollEndFrame }
}
