// Finish body recorders — the two ways probe:finish-body records the page
// frames of one handoff, picked by platform.
//
// The law: each recorder returns images whose clock strip names the page frame
// each one shows, and refuses a recording that misses a page frame, so the
// probe judges the band in every frame the page drew. Both recorders read the
// page frame before the action and after its settle time, and refuse a
// recording whose images do not show both and every frame between
// (coveredSpan). Until 2026-12-15 the BeginFrame recorder checked only that
// the images it got had no gap, so a case that lost its whole recording, or its
// first or last frames, passed.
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
import { installScreencastClock } from '../screencastCoverage.ts'
import { coveredSpan, pageFrameNow } from '../recordPageFrames.mjs'
import { createScreencastRecorder } from '../screencastRecording.ts'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { createFramePump, openBeginFrameTarget, shootWhile } from '../gpu-scroll-sync/scrollRecorders.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const FRAME_MS = 1000 / 60

/** The recorder this platform supports: BeginFrame on Linux, the screencast elsewhere. */
export function platformFinishRecorder() {
  return process.platform === 'linux' ? beginFrameRecorder : screencastRecorder
}

// record(action, settleMs, judge) records the action and settleMs after it,
// and calls judge(capture, selectedIndices, requireCoverage, span) while the
// page clock still reads the images. span names the page frames read before
// the action and after its settle time; requireCoverage(rows) throws
// IncompleteScreencastError unless the rows show each of them and every one
// between.

// ── screencast ─────────────────────────────────────────────────────────────

const screencastRecorder = {
  name: 'screencast',
  launch(args, headed) {
    return launchChrome({ executablePath: requireChrome(), headless: !headed, args })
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
          const startFrame = await pageFrameNow(page)
          await action()
          await sleep(settleMs)
          const endFrame = await pageFrameNow(page)
          const capture = await recorder.stop({ throughPageFrame: endFrame, timeoutMs: 5000 })
          return await judge(capture, capture.frames.map((frame) => frame.index), (rows) => coveredSpan(rows, startFrame, endFrame), { startFrame, endFrame })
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
    return launchChrome({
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
        let startFrame = null
        let endFrame = null
        try {
          // The first image can show no strip yet; coverage starts at the
          // last image showing startFrame or earlier.
          await shoot()
          await shoot()
          // The page runs requestAnimationFrame only on a BeginFrame, so the
          // page frames are read while shoot sends them.
          await shootWhile(shoot, async () => {
            startFrame = await pageFrameNow(page)
            await action()
            await sleep(settleMs)
            endFrame = await pageFrameNow(page)
          })
          return await judge({ encoding: 'png', frames }, frames.map((frame) => frame.index), (rows) => coveredSpan(rows, startFrame, endFrame), { startFrame, endFrame })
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
