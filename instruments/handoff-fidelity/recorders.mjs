// Handoff recorders — record every page frame while a driver runs handoffs,
// for gate:handoff-fidelity and gate:gpu's capture fidelity check.
//
// The law: each recorder returns images whose clock strip and hold marker name
// the page frame and the hold state each shows, so handoffPlan.ts can refuse a
// recording that misses a frame. On Linux the page draws a frame only when the
// gate sends a BeginFrame, and each BeginFrame returns that frame's screenshot;
// the screencast missed page frames on the hosted runner's software renderer
// (gpu-scroll-sync/scrollRecorders.mjs has the measurement). macOS Chrome
// refuses BeginFrame control, so macOS records with the screencast.
//
// record(drive, framesAfter, score) runs drive, records framesAfter more page
// frames, and calls score with the images while the page clock still reads them.

import { existsSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { installScreencastClock } from '../screencastCoverage.ts'
import { createScreencastRecorder } from '../screencastRecording.ts'
import { requireChrome } from '../findChrome.mjs'
import { createFramePump, openBeginFrameTarget } from '../gpu-scroll-sync/scrollRecorders.mjs'
import { pageClockNow } from './pageClock.ts'

const FRAME_MS = 1000 / 60
// Screencast image timestamps ran 80+ ms ahead of their page frames (2026-12-01).
const END_SLACK_MS = 400
// A page call lasts as long as the frame budgets in cases.mjs, so Puppeteer's
// 180 s default must not end it first. On the hosted runner, postcard and
// controls at DPR 2 drew 1.2 to 1.6 s frames while the scene held them. The
// default ended postcard and native controls there, and snapDOM controls
// finished at 179 s (run 48640347433, 2026-12-10).
const PROTOCOL_TIMEOUT_MS = 600_000

export function platformRecorder() {
  return process.platform === 'linux' ? beginFrameRecorder : screencastRecorder
}

const screencastRecorder = {
  name: 'screencast',
  launch(args) {
    return puppeteer.launch({ executablePath: requireChrome(), headless: true, defaultViewport: null, protocolTimeout: PROTOCOL_TIMEOUT_MS, args })
  },
  async openPage(browser) {
    const page = await browser.newPage()
    const throttle = Number(process.env.HANDOFF_FIDELITY_CPU_THROTTLE ?? 1)
    if (throttle > 1) await (await page.createCDPSession()).send('Emulation.setCPUThrottlingRate', { rate: throttle })
    return {
      page,
      async record(drive, framesAfter, score) {
        const recorder = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1 })
        try {
          await recorder.start()
          await page.waitForFunction(() => window.__screencastClock?.current() != null)
          await drive()
          await page.evaluate((count) => new Promise((resolve) => {
            let left = count
            const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
            requestAnimationFrame(step)
          }), framesAfter)
          const end = await page.evaluate(pageClockNow)
          return await score(await recorder.stop({ through: end + END_SLACK_MS, timeoutMs: 5000 }))
        } finally {
          await recorder.dispose()
        }
      },
      close: () => page.close(),
    }
  },
}

const HEADLESS_SHELL_ENV = 'CHROME_HEADLESS_SHELL'

const beginFrameRecorder = {
  name: 'BeginFrame',
  launch(args) {
    const executablePath = process.env[HEADLESS_SHELL_ENV]
    if (!executablePath || !existsSync(executablePath)) {
      throw new Error(
        `This recorder uses BeginFrame control on Linux, which only chrome-headless-shell offers. ` +
          `Set ${HEADLESS_SHELL_ENV} to its executable (got ${executablePath ? JSON.stringify(executablePath) : 'nothing'}).`,
      )
    }
    return puppeteer.launch({
      executablePath,
      headless: 'shell',
      defaultViewport: null,
      protocolTimeout: PROTOCOL_TIMEOUT_MS,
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
      async record(drive, framesAfter, score) {
        const clock = await page.evaluateHandle(installScreencastClock)
        await pump.stop()
        const frames = []
        let sent = 0
        let driving = true
        const shoot = async () => {
          const { screenshotData } = await pump.screenshotFrame()
          sent++
          if (screenshotData) frames.push({ index: sent - 1, t: sent * FRAME_MS, data: screenshotData })
        }
        try {
          const shooting = (async () => {
            while (driving) await shoot()
          })()
          try {
            await drive()
          } finally {
            driving = false
            await shooting
          }
          for (let i = 0; i < framesAfter; i++) await shoot()
          return await score({ encoding: 'png', frames })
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

