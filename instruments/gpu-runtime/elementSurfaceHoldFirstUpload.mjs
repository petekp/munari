// ElementSurface hold first-upload check — a native paint's first upload
// during a hold draws the new copy, and the held motion follows it at once
// (decisions.md #125). elementSurfaceHold.mjs runs it with the other hold
// cases; sourcePatches.mjs serves its faults.

import assert from 'node:assert/strict'
import { installBuildPause } from './copyBuildPause.mjs'
import { clipAround, formGeometry, openElementSurface } from './elementSurfaceCheck.mjs'
import { BAR_PERIOD_MS, BAR_SLACK_PX, BAR_TRAVEL_PX, barsIn, countCopyArrivals, loopOffset, sleep } from './elementSurfaceHoldMotion.mjs'

// Bounds the wait for the hold to stand the bar, so a hold that never does reaches the play-state check.
const BAR_STOP_WAIT_MS = 1_000

/**
 * Installed before the page loads. Once armed, the first scene upload of a
 * capture paint made after a copy came into the page during a hold stops the page's
 * animation frames, from the next one on, so the screen keeps the frame that
 * drew that upload; `release()` runs the frames it kept. The upload is
 * `copyExternalImageToTexture` from an HTML-in-canvas capture canvas, and the
 * paint is that canvas's `drawElementImage`.
 */
function installFirstUploadFreeze() {
  const requestFrame = window.requestAnimationFrame.bind(window)
  const freeze = { armed: false, copiesAtHold: null, paintArmed: false, frozen: false, kept: [], heldAtFreeze: false, stoppedLeft: null, barPlayState: null }
  window.firstUploadFreeze = freeze
  window.requestAnimationFrame = (callback) => requestFrame((time) => {
    if (freeze.frozen) freeze.kept.push(callback)
    else callback(time)
  })
  freeze.release = () => {
    freeze.frozen = false
    for (const callback of freeze.kept.splice(0)) requestFrame(callback)
  }
  const drawElementImage = CanvasRenderingContext2D.prototype.drawElementImage
  CanvasRenderingContext2D.prototype.drawElementImage = function (...args) {
    const copies = window.elementSurfaceProof?.copiesSet ?? 0
    if (freeze.armed && freeze.copiesAtHold !== null && copies > freeze.copiesAtHold) freeze.paintArmed = true
    return drawElementImage.apply(this, args)
  }
  const copyExternalImageToTexture = GPUQueue.prototype.copyExternalImageToTexture
  GPUQueue.prototype.copyExternalImageToTexture = function (source, ...rest) {
    const fromCapture = source.source instanceof HTMLCanvasElement && source.source.getAttribute('content') === 'drawable'
    if (fromCapture && freeze.paintArmed) {
      freeze.paintArmed = false
      freeze.armed = false
      freeze.frozen = true
      const form = document.getElementById('form')
      freeze.heldAtFreeze = form?.hasAttribute('data-munari-held') ?? false
      freeze.stoppedLeft = form?.lastElementChild?.getBoundingClientRect().left ?? null
      freeze.barPlayState = form?.lastElementChild?.getAnimations()[0]?.playState ?? null
    }
    return copyExternalImageToTexture.call(this, source, ...rest)
  }
}

/**
 * A native paint's first upload, drawn during a hold, and a landing in the
 * very next frame. The case sets the running bar half a loop from the pose
 * of the copy on show and changes the form, and the build that change sets
 * off pauses at its first yield, after it read the bar. The Surface lifts,
 * and the build resumes only once the hold has stopped the bar at the shown
 * copy's pose, so the copy arrives during the hold showing a pose the frame
 * before it did not. A lift a counted number of frames after the change
 * left that difference to the runner's speed: on m2 (2026-12-15) the copy
 * sometimes read the stopped bar, 0 px from the stop, and under a 3x CPU
 * throttle 2 of 20 runs drew it 4 px from the stop, as hosted runs did at
 * 2 to 4 px.
 * The page's frames stop after the tick that drew that copy's first upload,
 * so a screenshot shows that frame. The held bar must already stand where
 * that frame drew it, and so must the landed bar once the Surface lands,
 * since a landing can release the element in the very next frame. The case
 * also requires that frame to draw the new copy, apart from where the hold
 * stopped the bar; a first upload that held the paint before it fails it
 * (decisions.md #125). A hold whose own writes restart the paused build
 * reads the stopped bar again, and fails it the same way.
 */
export async function checkHoldMotionFirstUpload(browser, baseUrl, { engine, dpr, label, heldStillMs }) {
  const helper = await browser.newPage()
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&motion=1`, {
    beforeLoad: (target) => target.evaluateOnNewDocument(installFirstUploadFreeze),
  })
  const poll = { polling: 50, timeout: 10_000 }
  try {
    const clip = clipAround(await formGeometry(page))
    await countCopyArrivals(page)
    await installBuildPause(page)
    await page.waitForFunction(() => window.elementSurfaceProof.holdChanges.at(-1)?.held, poll)
      .catch(() => assert.fail(`${label}: the form was not held once the copy drew`))
    await page.evaluate(() => window.elementSurfaceProof.land())
    await page.waitForFunction(() => window.elementSurfaceProof.holdChanges.at(-1)?.held === false, poll)
      .catch(() => assert.fail(`${label}: the form stayed held after the first landing`))
    await sleep(heldStillMs)
    await page.waitForFunction(() => !window.elementSurfaceProof.copyQueued(), poll)
      .catch(() => assert.fail(`${label}: a copy stayed queued after the first landing`))
    const setup = await page.evaluate(async ({ period, travel, nearMs, timeout, barStopWaitMs }) => {
      const proof = window.elementSurfaceProof
      const freeze = window.firstUploadFreeze
      const form = document.getElementById('form')
      const motion = form.lastElementChild?.getAnimations()[0]
      const shownPose = motion && proof.copyShownMotion()?.get(motion)
      if (shownPose === undefined) return { failure: 'the copy on show recorded no pose for the bar' }
      if (proof.copyQueued()) return { failure: 'a copy was still on its way at the change' }
      // Half a loop from the shown pose, so the copy and the stop differ by the most they can.
      motion.currentTime = shownPose + period / 2
      const apartMs = (time) => (((time - shownPose) % period) + period) % period
      const until = async (ready, wait = timeout) => {
        const end = performance.now() + wait
        while (!ready()) {
          if (performance.now() > end) return false
          await new Promise((resolve) => requestAnimationFrame(resolve))
        }
        return true
      }
      new MutationObserver(() => {
        if (freeze.copiesAtHold === null && form.hasAttribute('data-munari-held')) freeze.copiesAtHold = proof.copiesSet
      }).observe(form, { attributes: true, attributeFilter: ['data-munari-held'] })
      freeze.armed = true
      // The first slice ends after the form's root, in the task in which the build read the bar.
      let readMs = null
      proof.endSlice = () => {
        readMs = Number(motion.currentTime)
        proof.endSlice = null
        return true
      }
      proof.pauseBuild()
      proof.touch()
      if (!await until(() => proof.pausedBuild)) return { failure: 'the build the change set off never yielded, so no build was running when the hold began' }
      if (readMs === null) return { failure: 'the paused build never ended its first slice through the case, so its read of the bar went unrecorded' }
      const readApartMs = apartMs(readMs)
      proof.lift()
      if (!await until(() => form.hasAttribute('data-munari-held'))) return { failure: 'the lift never held the form' }
      // The build resumes once the hold stands the bar, so it reads the stopped pose. A hold that never
      // stands it fails the play-state check below, so the wait is bounded and does not fail.
      await until(() => motion.playState === 'paused', barStopWaitMs)
      proof.pausedBuild.resume()
      const near = Math.min(readApartMs, period - readApartMs) < nearMs
      return { failure: near ? 'the paused build read the bar near the pose of the copy on show' : null, readApartPx: (Math.min(readApartMs, period - readApartMs) * travel) / period }
    }, { period: BAR_PERIOD_MS, travel: BAR_TRAVEL_PX, nearMs: (3 * BAR_SLACK_PX * BAR_PERIOD_MS) / BAR_TRAVEL_PX, timeout: 10_000, barStopWaitMs: BAR_STOP_WAIT_MS })
    assert.equal(setup.failure, null, `${label}: ${setup.failure}`)
    await page.waitForFunction(() => window.firstUploadFreeze.frozen, poll)
      .catch(() => assert.fail(`${label}: the lift's copy never uploaded`))
    const freeze = await page.evaluate(() => ({
      held: window.firstUploadFreeze.heldAtFreeze,
      barPlayState: window.firstUploadFreeze.barPlayState,
      stoppedLeft: window.firstUploadFreeze.stoppedLeft,
      followedLeft: document.getElementById('form').lastElementChild?.getBoundingClientRect().left ?? null,
    }))
    assert.ok(freeze.held, `${label}: the lift's copy uploaded before the hold began, so no held motion had to follow it`)
    assert.equal(freeze.barPlayState, 'paused', `${label}: the hold left the page's bar running at the copy's first upload`)
    const bars = await barsIn(helper, await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false }), clip, dpr)
    assert.ok(bars.red !== null, `${label}: the scene drew no red bar in the frame of the first upload`)
    const drawnApart = loopOffset(bars.red, freeze.stoppedLeft)
    assert.ok(Math.abs(drawnApart) > BAR_SLACK_PX, `${label}: the frame of the first upload drew the bar ${drawnApart.toFixed(1)} px from where the hold stood it, so it showed the paint before the new copy`)
    const followedOff = loopOffset(freeze.followedLeft, bars.red)
    assert.ok(Math.abs(followedOff) <= BAR_SLACK_PX, `${label}: after the frame of the copy's first upload, the held bar stood ${followedOff.toFixed(1)} px from where that frame drew it (${bars.red.toFixed(1)} px)`)
    const releasedBefore = (await page.evaluate(() => window.elementSurfaceProof.holdChanges)).length
    await page.evaluate(() => {
      window.elementSurfaceProof.land()
      window.firstUploadFreeze.release()
    })
    await page.waitForFunction((count) => window.elementSurfaceProof.holdChanges.length > count, poll, releasedBefore)
      .catch(() => assert.fail(`${label}: the form stayed held after the landing`))
    const release = (await page.evaluate(() => window.elementSurfaceProof.holdChanges))[releasedBefore]
    assert.equal(release.held, false, `${label}: the hold changed but did not release`)
    assert.notEqual(release.barLeft, null, `${label}: the page had no bar at the release`)
    const off = loopOffset(release.barLeft, bars.red)
    assert.ok(Math.abs(off) <= BAR_SLACK_PX, `${label}: the landing put the bar ${off.toFixed(1)} px from where the frame of the copy's first upload drew it (${bars.red.toFixed(1)} px)`)
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { readApartPx: Number(setup.readApartPx.toFixed(1)), drawnApartPx: Number(drawnApart.toFixed(1)), followedOffPx: Number(followedOff.toFixed(1)), landedOffPx: Number(off.toFixed(1)) }
  } finally {
    await page.evaluate(() => window.firstUploadFreeze?.release()).catch(() => {})
    await helper.close()
    await page.close()
  }
}
