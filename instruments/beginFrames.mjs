// BeginFrame control — a page target that draws a frame only when Node asks, and
// the pump that asks. gate:handoff-fidelity's and probe:finish-body's recorders
// use it on Linux.
//
// The law: each BeginFrame returns the screenshot of the frame it draws, so a
// recording skips a page frame only when a BeginFrame returns no image. On the
// hosted runner chrome-headless-shell 158 returned all 8,056 screenshots of 106
// recordings (2026-12-01). Chrome 159 refuses BeginFrame control on macOS
// ("BeginFrameControl is not supported on MacOS yet").
//
// Limit: it cannot show a canvas that trails a scroll. It refuses to run without
// --run-all-compositor-stages-before-draw, and with that flag every draw waits
// for the page's frame, so Chrome's scroll never gets ahead of the page. A
// canvas fixed to the window measured 0 px behind in 10 of 10 hosted recordings
// and with every wheel pacing tried (2026-12-27).

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const FRAME_MS = 1000 / 60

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
