// ElementSurface hold motion check — CSS motion in a held element lands where
// the scene's copy showed it (decisions.md #125), read from the scene's
// pixels and the page's bar at each release. elementSurfaceHold.mjs runs it
// with the other hold cases; sourcePatches.mjs serves its faults.

import assert from 'node:assert/strict'
import { clipAround, formGeometry, openElementSurface } from './elementSurfaceCheck.mjs'

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The fixture's bar travels this far in one cycle of this many ms (elementSurfaceFixture.tsx).
export const BAR_TRAVEL_PX = 240
export const BAR_PERIOD_MS = 2000
// A landed bar more than this from where the scene drew it: the pause lands
// on the frame after the hold (decisions.md #66), and two more frames cover a
// frame the headless compositor drops, 50 ms of the bar's travel. The faults
// miss by the bar's travel in a held-still wait or in the copy's age.
export const BAR_SLACK_PX = (50 * BAR_TRAVEL_PX) / BAR_PERIOD_MS
// The two bars of one copy run one animation, so they differ only by the
// edge pixel each rounds to at the device's scale.
const COPY_BARS_SLACK_PX = 1.5
// The lift whose hold refreshes the copy; checkHoldMotion says why only one does.
const REFRESHED_LIFT = 2
// A Surface claims the host's work when its source paints a copy, which can come
// frames after the copy enters the page (surfaceRuntime's subscribePaint), so
// the scene counts as done drawing only after this many idle frames.
const SETTLED_FRAMES = 3
// How far apart the lift's copy and the refreshed copy arrive. CI's
// SwiftShader runner set the refreshed copy about 300 ms after the lift's own
// (run 49242187305, 2026-12-14), and a screenshot taken between the two
// missed by 96 to 100 px; 400 ms makes that gap certain.
const COPY_ARRIVAL_DELAY_MS = 400
// The lift's copy and the stop the refreshed copy reads must stand at least
// three landing slacks apart, so a landing at the wrong one of the two misses.
const LIFT_COPY_APART_MS = (3 * BAR_SLACK_PX * BAR_PERIOD_MS) / BAR_TRAVEL_PX
// The refreshed copy reads the stopped motion, so it must stand within one landing slack of the stop.
const REFRESHED_SLACK_MS = (BAR_SLACK_PX * BAR_PERIOD_MS) / BAR_TRAVEL_PX

/** The left edges, in CSS px of the page, of the fixture's red and magenta bars in a screenshot of `clip`; null for one that does not show. */
export function barsIn(helper, png, clip, dpr) {
  return helper.evaluate(async (data, clip, dpr) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const canvas = new OffscreenCanvas(image.width, image.height)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    const { data: pixels } = ctx.getImageData(0, 0, image.width, image.height)
    let red = Infinity
    let magenta = Infinity
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 150 || pixels[i + 1] > 100) continue
      const column = (i / 4) % image.width
      if (pixels[i + 2] < 100) red = Math.min(red, column)
      else if (pixels[i + 2] > 150) magenta = Math.min(magenta, column)
    }
    const left = (column) => column === Infinity ? null : clip.x + column / dpr
    return { red: left(red), magenta: left(magenta) }
  }, png, clip, dpr)
}

/**
 * Counts each copy that comes into the page (`copiesSet`) and records the
 * red bar's pose that copy read (`copyPoses`). While `copiesHeld` is set,
 * each copy waits; `releaseCopies()` clears it and sends those on.
 * While `copiesDelayed` is set, each copy sent on arrives
 * COPY_ARRIVAL_DELAY_MS later. `copiesArriving` counts the copies waiting or on their way.
 */
export function countCopyArrivals(page) {
  return page.evaluate((delay) => {
    const proof = window.elementSurfaceProof
    proof.copiesArriving = 0
    const waiting = []
    const sendOn = (arrive) => setTimeout(() => {
      proof.copiesArriving -= 1
      arrive()
    }, delay)
    proof.delayCopy = (arrive) => {
      if (!proof.copiesDelayed && !proof.copiesHeld) return arrive()
      proof.copiesArriving += 1
      if (proof.copiesHeld) waiting.push(arrive)
      else sendOn(arrive)
    }
    proof.releaseCopies = () => {
      proof.copiesHeld = false
      for (const arrive of waiting.splice(0)) sendOn(arrive)
    }
    proof.copiesSet = 0
    proof.copyPoses = []
    const seen = new Set(proof.copyBuilds().split(' '))
    new MutationObserver(() => {
      for (const id of proof.copyBuilds().split(' ')) {
        if (id === '' || seen.has(id)) continue
        seen.add(id)
        proof.copiesSet += 1
        const motion = document.getElementById('form')?.lastElementChild?.getAnimations()[0]
        proof.copyPoses.push(proof.copyShownMotion()?.get(motion) ?? null)
      }
    }).observe(document.body, { subtree: true, childList: true, attributeFilter: ['data-api-snapshot'] })
  }, COPY_ARRIVAL_DELAY_MS)
}

/** How far apart two times of the bar's loop are, in ms, between 0 and half its period. */
const loopApartMs = (a, b) => {
  const apart = (((a - b) % BAR_PERIOD_MS) + BAR_PERIOD_MS) % BAR_PERIOD_MS
  return Math.min(apart, BAR_PERIOD_MS - apart)
}

/** The offset of `released` from `drawn` along the bar's endless loop, in CSS px, between minus and plus half its travel. */
export function loopOffset(released, drawn) {
  const ahead = (((released - drawn) % BAR_TRAVEL_PX) + BAR_TRAVEL_PX) % BAR_TRAVEL_PX
  return ahead > BAR_TRAVEL_PX / 2 ? ahead - BAR_TRAVEL_PX : ahead
}

/**
 * A form with two bars sliding inside it, one at its start and one after
 * hundreds of elements at its end, held once its copy draws in the scene,
 * then landed, changed and lifted, and landed again twice, `heldStillMs`
 * apart. The scene must draw both bars at one pose. Each landed bar must stand where the scene drew it
 * during that hold, and not where the page's bar ran on to while held. The
 * copy built for each lift uploads after the hold began. On the last lift,
 * a refresh as the hold begins, which changes nothing in the page and so does
 * not discard that build, queues a copy that reads the stopped motion before
 * that upload moves it on: that copy shows the older pose, and the landing
 * must move back to it. Left to chance, that order failed 1 of 3 runs on m2
 * and one CI run (2026-12-13, decisions.md #125). The other lifts refresh
 * nothing, because a copy read from the stopped motion and drawn last shows
 * whatever pose the stop chose, which would hide a stop at the wrong pose.
 * The screenshot waits until the follower has no copy asked for, building
 * or on its way, and the host has no work or frame pending, so it shows the
 * last frame before the release: a copy drawn after it moves the motion to a
 * pose the screenshot never saw. Waiting on the host alone, the screenshot
 * caught the copy before the lift's in 9 of 16 runs under a 3x CPU throttle
 * on m2 (2026-12-15). From that lift to the refresh, the case holds back
 * each finished copy, so the lift's copy is still building or held back
 * when the refresh lands, and the follower builds the refreshed copy after
 * it. From the refresh on, each copy arrives COPY_ARRIVAL_DELAY_MS late, so
 * the refreshed build reads the stopped motion before the lift's copy moves
 * it and arrives well after that copy. Released on a timer, the lift's copy
 * could arrive before a slow hold began. That lift also comes two frames after the change that
 * sets off its copy, so the copy reads the bar running, at a pose the stop
 * does not keep. Lifted at once, the hold could stop the bar first, so both
 * copies read one pose and the landing could not tell them apart: under
 * copy-poses-running-only, the snapDOM case at DPR 2 failed only 4 of 23
 * runs on m2 (2026-12-14). Before that lift the case waits for the follower
 * to go idle and moves both bars half a loop from the pose the copy on show
 * read, and after its landing it checks the order the faults need: the
 * lift's copy was still building or on its way at the refresh, a second copy
 * came after it, the lift's copy read the bar at least LIFT_COPY_APART_MS
 * from the stopped pose, and the second read the stopped pose. A hold that
 * starts the lift's build over has it read the stopped pose too, so
 * hold-restarts-build fails the third. A run without
 * that order would pass under both faults. The motion must stand paused
 * through each hold. A lift reads from a
 * new source counting from 1 again, while the copy history can still hold
 * copies the landed source numbered: those set during the hold, when no copy
 * comes between the landing and the next lift. The case makes that certain
 * by changing the form after each landing, which sets off a copy, and by
 * deferring the landing's teardown, which the page runs in the landing's own
 * frame, until that copy is set.
 */
export async function checkHoldMotion(browser, baseUrl, { engine, dpr, label, heldStillMs }) {
  const helper = await browser.newPage()
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&motion=1`)
  try {
    const clip = clipAround(await formGeometry(page))
    await page.evaluate(() => window.elementSurfaceProof.holdTeardowns(true))
    await countCopyArrivals(page)
    const landings = []
    let copiesAtLanding = ''
    for (const lift of [0, 1, 2]) {
      if (lift > 0) {
        await page.waitForFunction((before) => {
          const proof = window.elementSurfaceProof
          return proof.heldTeardownCount() > 0 && proof.copyBuilds() !== '' && proof.copyBuilds() !== before
        }, { timeout: 10_000 }, copiesAtLanding)
          .catch(() => assert.fail(`${label}: landing ${lift - 1} set no copy before its teardown`))
        await page.evaluate(() => window.elementSurfaceProof.releaseTeardowns())
        await sleep(heldStillMs)
        const refreshed = lift === REFRESHED_LIFT
        if (refreshed) {
          await page.waitForFunction(() => !window.elementSurfaceProof.copyQueued(), { timeout: 10_000 })
            .catch(() => assert.fail(`${label}: a copy was still on its way before lift ${lift}`))
        }
        const failure = await page.evaluate(async ({ refreshed, period }) => {
          const proof = window.elementSurfaceProof
          proof.copiesDelayed = refreshed
          proof.copiesHeld = refreshed
          if (refreshed) {
            const form = document.getElementById('form')
            const bars = [form.firstElementChild, form.lastElementChild].map((bar) => bar?.getAnimations()[0])
            const shownPose = proof.copyShownMotion()?.get(bars[1])
            if (shownPose === undefined || bars.includes(undefined)) return 'the copy on show recorded no pose for the bar'
            // Half a loop from the shown pose, so the lift's copy and the stop differ by the most they can.
            for (const motion of bars) motion.currentTime = shownPose + period / 2
          }
          proof.touch()
          if (refreshed) for (let frame = 0; frame < 2; frame++) await new Promise((resolve) => requestAnimationFrame(resolve))
          proof.lift()
          return null
        }, { refreshed, period: BAR_PERIOD_MS })
        assert.equal(failure, null, `${label}: ${failure}`)
      }
      await page.waitForFunction(() => window.elementSurfaceProof.holdChanges.at(-1)?.held, { timeout: 10_000 })
        .catch(() => assert.fail(`${label}: the form was not held once the copy drew (lift ${lift})`))
      const refresh = lift === REFRESHED_LIFT
        ? await page.evaluate(() => {
          const proof = window.elementSurfaceProof
          const liftCopyPending = proof.copyQueued() || proof.copiesArriving > 0
          const stoppedPose = Number(document.getElementById('form').lastElementChild?.getAnimations()[0]?.currentTime)
          proof.refresh()
          proof.releaseCopies()
          return { copiesBefore: proof.copiesSet, liftCopyPending, stoppedPose }
        })
        : null
      await sleep(heldStillMs)
      if (refresh !== null) {
        await page.waitForFunction((before) => {
          const proof = window.elementSurfaceProof
          return proof.copiesSet > before
        }, { timeout: 10_000 }, refresh.copiesBefore)
          .catch(() => assert.fail(`${label}: the refresh during hold ${lift} set no copy`))
      }
      await page.evaluate(() => { window.elementSurfaceProof.settledFrames = 0 })
      await page.waitForFunction((frames) => {
        const proof = window.elementSurfaceProof
        proof.settledFrames = proof.settled() && !proof.copyQueued() && proof.copiesArriving === 0 ? proof.settledFrames + 1 : 0
        return proof.settledFrames >= frames
      }, { polling: 'raf', timeout: 10_000 }, SETTLED_FRAMES)
        .catch(() => assert.fail(`${label}: the scene or its copy kept changing through hold ${lift}`))
      const playState = await page.evaluate(() => window.elementSurfaceProof.barPlayState())
      assert.equal(playState, 'paused', `${label}: hold ${lift} left the page's bar ${playState}, so its motion ran on behind the scene's copy`)
      const bars = await barsIn(helper, await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false }), clip, dpr)
      assert.ok(bars.red !== null && bars.magenta !== null, `${label}: the scene drew ${bars.red === null ? 'no red' : 'no magenta'} bar during hold ${lift}`)
      const rests = await page.evaluate(() => window.elementSurfaceProof.barRests())
      const apart = (bars.red - rests.last) - (bars.magenta - rests.first)
      assert.ok(Math.abs(apart) <= COPY_BARS_SLACK_PX, `${label}: hold ${lift} drew the last bar ${apart.toFixed(1)} px from the first, so the copy read them at different poses`)
      const drawn = bars.red
      copiesAtLanding = await page.evaluate(() => window.elementSurfaceProof.copyBuilds())
      await page.evaluate(() => window.elementSurfaceProof.land())
      await page.waitForFunction(() => window.elementSurfaceProof.holdChanges.at(-1)?.held === false, { timeout: 10_000 })
        .catch(() => assert.fail(`${label}: the form stayed held after landing (lift ${lift})`))
      const released = (await page.evaluate(() => window.elementSurfaceProof.holdChanges)).at(-1).barLeft
      await page.evaluate(() => window.elementSurfaceProof.touch())
      assert.notEqual(released, null, `${label}: the page had no bar at release ${lift}`)
      const off = loopOffset(released, drawn)
      assert.ok(Math.abs(off) <= BAR_SLACK_PX, `${label}: landing ${lift} put the bar ${off.toFixed(1)} px from where the scene drew it (${drawn.toFixed(1)} px)`)
      landings.push(Number(off.toFixed(1)))
      // Checked after the landing, so a fault the landing catches fails with its own message.
      if (refresh !== null) {
        assert.ok(refresh.liftCopyPending, `${label}: the lift's copy came before the refresh during hold ${lift}, so the refreshed copy read the pose that copy set`)
        const poses = await page.evaluate(() => window.elementSurfaceProof.copyPoses)
        assert.ok(poses.length >= refresh.copiesBefore + 2, `${label}: ${poses.length - refresh.copiesBefore} copies came after the refresh during hold ${lift}, not the lift's and the refreshed one`)
        const liftPose = poses[refresh.copiesBefore] ?? null
        assert.notEqual(liftPose, null, `${label}: the lift's copy recorded no pose for the bar during hold ${lift}`)
        const apartMs = loopApartMs(liftPose, refresh.stoppedPose)
        assert.ok(apartMs >= LIFT_COPY_APART_MS, `${label}: the lift's copy read the bar ${apartMs.toFixed(0)} ms of its loop from the stopped pose during hold ${lift}, too near for the landing to tell the two copies apart`)
        const refreshedPose = poses[refresh.copiesBefore + 1] ?? null
        const refreshedApartMs = refreshedPose === null ? null : loopApartMs(refreshedPose, refresh.stoppedPose)
        assert.ok(refreshedApartMs !== null && refreshedApartMs <= REFRESHED_SLACK_MS, `${label}: the refreshed copy read the bar ${refreshedApartMs?.toFixed(0) ?? 'nowhere'} ms of its loop from the stopped pose during hold ${lift}, so it did not read the stopped motion`)
      }
    }
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { landedOffPx: landings }
  } finally {
    await helper.close()
    await page.close()
  }
}
