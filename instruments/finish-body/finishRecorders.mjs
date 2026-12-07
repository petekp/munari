// Finish body recorders — the two ways probe:finish-body records the page
// frames of one handoff, picked by platform.
//
// The law: each recorder returns images whose clock strip names the page frame
// each one shows, and refuses a recording that misses a page frame, so the
// probe judges the band in every frame the page drew.
//
// The fault: on the hosted Linux runner Chrome renders in software, and the
// screencast skipped a page frame in 18 of 114 recording attempts on main from
// 04892320 to 6b31f7f2, so 2 of those 8 runs failed with no recording verified
// in 3 attempts (2026-12-07). Before 04892320 it skipped 7 of 535. Under
// BeginFrame control the page draws a frame only when the probe sends a
// BeginFrame, and the BeginFrame returns that frame's screenshot, as
// gate:gpu-scroll-sync measured (scrollRecorders.mjs). Chrome refuses
// BeginFrame control on macOS, so macOS keeps the screencast.
//
// Each recorder owns its browser launch, its page target and its recording.
// run.mjs owns the scene, the scorer and every verdict.

import { existsSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { installScreencastClock, leadingLeftoverCount, requireConsecutivePageFrames, requirePageFrameCoverage } from '../screencastCoverage.ts'
import { createScreencastRecorder } from '../screencastRecording.ts'
import { requireChrome } from '../findChrome.mjs'
import { createFramePump, openBeginFrameTarget } from '../gpu-scroll-sync/scrollRecorders.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const now = (page) => page.evaluate(() => performance.timeOrigin + performance.now())
const FRAME_MS = 1000 / 60

/** The recorder this platform supports: BeginFrame on Linux, the screencast elsewhere. */
export function platformFinishRecorder() {
  return process.platform === 'linux' ? beginFrameRecorder : screencastRecorder
}

// record(action, settleMs, judge) records the action and settleMs after it,
// and calls judge(capture, selectedIndices, requireCoverage) while the page
// clock still reads the images. requireCoverage(rows) throws
// IncompleteScreencastError when the judged images miss a page frame.

// ── screencast ─────────────────────────────────────────────────────────────

const screencastRecorder = {
  name: 'screencast',
  launch(args, headed) {
    return puppeteer.launch({ executablePath: requireChrome(), headless: !headed, args })
  },
  async openPage(browser) {
    const page = await browser.newPage()
    return {
      page,
      async record(action, settleMs, judge) {
        const recorder = await createScreencastRecorder(page, { format: 'jpeg', quality: 100, everyNthFrame: 1, maxWidth: 1440, maxHeight: 900 })
        try {
          await recorder.start()
          await sleep(250)
          const start = await now(page)
          await action()
          await sleep(settleMs)
          const end = await now(page)
          const capture = await recorder.stop({ through: end, timeoutMs: 5000 })
          const firstBefore = capture.frames.findLast((frame) => frame.t <= start)
          const selected = capture.frames.filter((frame) => frame.t >= (firstBefore?.t ?? start))
          return await judge(capture, selected.map((frame) => frame.index), (rows) => requirePageFrameCoverage(rows, start, end))
        } finally {
          await recorder.dispose()
        }
      },
      close: () => page.close(),
    }
  },
}

// ── BeginFrame ─────────────────────────────────────────────────────────────

const HEADLESS_SHELL_ENV = 'CHROME_HEADLESS_SHELL'

const beginFrameRecorder = {
  name: 'BeginFrame',
  launch(args) {
    const executablePath = process.env[HEADLESS_SHELL_ENV]
    if (!executablePath || !existsSync(executablePath)) {
      throw new Error(
        `probe:finish-body records with BeginFrame control on Linux, which only chrome-headless-shell offers. ` +
          `Set ${HEADLESS_SHELL_ENV} to its executable (got ${executablePath ? JSON.stringify(executablePath) : 'nothing'}).`,
      )
    }
    return puppeteer.launch({
      executablePath,
      headless: 'shell',
      args: [...args, '--enable-begin-frame-control', '--run-all-compositor-stages-before-draw'],
    })
  },
  async openPage(browser) {
    const page = await openBeginFrameTarget(browser)
    const pump = createFramePump(await page.createCDPSession())
    pump.start()
    return {
      page,
      async record(action, settleMs, judge) {
        const clock = await page.evaluateHandle(installScreencastClock)
        await pump.stop()
        const frames = []
        let sent = 0
        const shoot = async () => {
          const { screenshotData } = await pump.screenshotFrame()
          sent++
          if (screenshotData) frames.push({ index: sent - 1, t: sent * FRAME_MS, data: screenshotData })
        }
        try {
          // Two frames show the page before the action; the first can show
          // no strip yet, and is left out of the page-frame check.
          await shoot()
          await shoot()
          let acting = true
          const shooting = (async () => {
            while (acting) await shoot()
          })()
          try {
            await action()
            await sleep(settleMs)
          } finally {
            acting = false
            await shooting
          }
          const requireCoverage = (rows) => {
            const shown = rows.map((row) => row.pageFrame)
            requireConsecutivePageFrames(shown.slice(leadingLeftoverCount(shown)))
          }
          return await judge({ encoding: 'png', frames }, frames.map((frame) => frame.index), requireCoverage)
        } finally {
          pump.start()
          await clock.evaluate((scope) => scope.dispose())
          await clock.dispose()
        }
      },
      async close() {
        await pump.stop()
        await page.close()
      },
    }
  },
}
