// ElementSurface hold motion check — CSS motion in a held element lands where
// the scene's copy showed it (decisions.md #125), read from the scene's
// pixels and the page's bar at each release. elementSurfaceHold.mjs runs it
// with the other hold cases; sourcePatches.mjs serves its faults.

import assert from 'node:assert/strict'
import { clipAround, formGeometry, openElementSurface } from './elementSurfaceCheck.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The fixture's bar travels this far in one cycle of this many ms (elementSurfaceFixture.tsx).
const BAR_TRAVEL_PX = 240
const BAR_PERIOD_MS = 2000
// A landed bar more than this from where the scene drew it: the pause lands
// on the frame after the hold (decisions.md #66), and two more frames cover a
// frame the headless compositor drops, 50 ms of the bar's travel. The faults
// miss by the bar's travel in a held-still wait or in the copy's age.
const BAR_SLACK_PX = (50 * BAR_TRAVEL_PX) / BAR_PERIOD_MS
// The two bars of one copy run one animation, so they differ only by the
// edge pixel each rounds to at the device's scale.
const COPY_BARS_SLACK_PX = 1.5
// The lift whose hold refreshes the copy; checkHoldMotion says why only one does.
const REFRESHED_LIFT = 2
// A Surface claims the host's work when its source paints a copy, which can come
// frames after the copy enters the page (surfaceRuntime's subscribePaint), so
// the scene counts as done drawing only after this many idle frames.
const SETTLED_FRAMES = 3
// How long each copy takes to arrive from the refreshed hold's lift on. CI's
// SwiftShader runner set the refreshed copy about 300 ms after the lift's own
// (run 49242187305, 2026-12-14), and a screenshot taken between the two
// missed by 96 to 100 px; 400 ms makes that gap certain.
const COPY_ARRIVAL_DELAY_MS = 400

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
 * A form with two bars sliding inside it, one at its start and one after
 * hundreds of elements at its end, held once its copy draws in the scene,
 * then landed, changed and lifted, and landed again twice, `heldStillMs`
 * apart. The scene must draw both bars at one pose, though the copy reads
 * them slices apart. Each landed bar must stand where the scene drew it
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
 * pose the screenshot never saw. The refresh lands while the lift's own copy
 * builds, so the follower builds the refreshed copy after it. From that
 * lift on, the case delays each copy's arrival, so the refreshed build
 * reads the stopped motion before the lift's copy moves it and arrives well
 * after that copy. The motion must stand paused through each hold. A lift reads from a
 * new source counting from 1 again, while the copy history can still hold
 * copies the landed source numbered: those set during the hold, when no copy
 * comes between the landing and the next lift. The case makes that certain
 * by deferring each landing's teardown, which the page runs in the landing's
 * own frame, until the copy built after the landing is set.
 */
export async function checkHoldMotion(browser, baseUrl, { engine, dpr, label, heldStillMs }) {
  const helper = await browser.newPage()
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&motion=1`)
  try {
    const clip = clipAround(await formGeometry(page))
    await page.evaluate((delay) => {
      const proof = window.elementSurfaceProof
      proof.holdTeardowns(true)
      proof.copiesArriving = 0
      proof.delayCopy = (arrive) => {
        if (!proof.copiesDelayed) return arrive()
        proof.copiesArriving += 1
        setTimeout(() => {
          proof.copiesArriving -= 1
          arrive()
        }, delay)
      }
      // Each copy that comes into the page, once.
      proof.copiesSet = 0
      const seen = new Set(proof.copyBuilds().split(' '))
      new MutationObserver(() => {
        for (const id of proof.copyBuilds().split(' ')) {
          if (id === '' || seen.has(id)) continue
          seen.add(id)
          proof.copiesSet += 1
        }
      }).observe(document.body, { subtree: true, childList: true })
    }, COPY_ARRIVAL_DELAY_MS)
    }, QUEUED_BUILD_DELAY_MS)
    await page.evaluate(() => {
      const proof = window.elementSurfaceProof
      // Diagnostic: the served trace hooks call proof.trace; the red bar's animation keys the poses.
      const redBar = () => [...document.getElementById('form').querySelectorAll('div')].find((element) => getComputedStyle(element).backgroundColor === 'rgb(204, 34, 34)')
      proof.traceLog = []
      proof.trace = (kind, data = {}) => {
        const animation = redBar()?.getAnimations()[0]
        const entry = { kind, t: Math.round(performance.now()), bar: animation?.currentTime == null ? null : Math.round(Number(animation.currentTime)), play: animation?.playState ?? null }
        for (const [key, value] of Object.entries(data)) {
          if (value instanceof WeakMap) {
            const time = animation ? value.get(animation) : undefined
            entry[key] = time === undefined ? 'none' : Math.round(Number(time))
          } else entry[key] = value
        }
        proof.traceLog.push(entry)
      }
    })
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
        await page.evaluate((delayed) => {
          const proof = window.elementSurfaceProof
          proof.copiesDelayed = delayed
          proof.touch()
          proof.lift()
        }, lift === REFRESHED_LIFT)
      }
      await page.waitForFunction(() => window.elementSurfaceProof.holdChanges.at(-1)?.held, { timeout: 10_000 })
        .catch(() => assert.fail(`${label}: the form was not held once the copy drew (lift ${lift})`))
      const copiesBeforeRefresh = lift === REFRESHED_LIFT
        ? await page.evaluate(() => {
          const proof = window.elementSurfaceProof
          proof.refresh()
          return proof.copiesSet
        })
        : null
      await sleep(heldStillMs)
      if (copiesBeforeRefresh !== null) {
        await page.waitForFunction((before) => {
          const proof = window.elementSurfaceProof
          return proof.copiesSet > before && !proof.copyQueued() && proof.copiesArriving === 0
        }, { timeout: 10_000 }, copiesBeforeRefresh)
          .catch(() => assert.fail(`${label}: the refresh during hold ${lift} left a copy queued or set none`))
      }
      await page.evaluate(() => { window.elementSurfaceProof.settledFrames = 0 })
      await page.waitForFunction((frames) => {
        const proof = window.elementSurfaceProof
        proof.settledFrames = proof.settled() ? proof.settledFrames + 1 : 0
        return proof.settledFrames >= frames
      }, { polling: 'raf', timeout: 10_000 }, SETTLED_FRAMES)
        .catch(() => assert.fail(`${label}: the scene kept drawing through hold ${lift}`))
      const playState = await page.evaluate(() => window.elementSurfaceProof.barPlayState())
      assert.equal(playState, 'paused', `${label}: hold ${lift} left the page's bar ${playState}, so its motion ran on behind the scene's copy`)
      const bars = await barsIn(helper, await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false }), clip, dpr)
      assert.ok(bars.red !== null && bars.magenta !== null, `${label}: the scene drew ${bars.red === null ? 'no red' : 'no magenta'} bar during hold ${lift}`)
      const rests = await page.evaluate(() => window.elementSurfaceProof.barRests())
      const apart = (bars.red - rests.last) - (bars.magenta - rests.first)
      assert.ok(Math.abs(apart) <= COPY_BARS_SLACK_PX, `${label}: hold ${lift} drew the last bar ${apart.toFixed(1)} px from the first, so the copy read them at different poses`)
      const drawn = bars.red
      await page.evaluate((drawn, rest) => window.elementSurfaceProof.trace('screenshot', { drawnPx: drawn, restPx: rest }), drawn, rests.last)
      copiesAtLanding = await page.evaluate(() => window.elementSurfaceProof.copyBuilds())
      await page.evaluate(() => { window.elementSurfaceProof.trace('land'); window.elementSurfaceProof.land() })
      await page.waitForFunction(() => window.elementSurfaceProof.holdChanges.at(-1)?.held === false, { timeout: 10_000 })
        .catch(() => assert.fail(`${label}: the form stayed held after landing (lift ${lift})`))
      const released = (await page.evaluate(() => window.elementSurfaceProof.holdChanges)).at(-1).barLeft
      assert.notEqual(released, null, `${label}: the page had no bar at release ${lift}`)
      const ahead = (((released - drawn) % BAR_TRAVEL_PX) + BAR_TRAVEL_PX) % BAR_TRAVEL_PX
      const off = ahead > BAR_TRAVEL_PX / 2 ? ahead - BAR_TRAVEL_PX : ahead
      await page.evaluate((released) => window.elementSurfaceProof.trace('released', { releasedPx: released }), released)
      if (Math.abs(off) > BAR_SLACK_PX || !label.includes(' run ')) console.error(`HOLD-TRACE ${JSON.stringify({ label, lift, drawn, released, off, trace: await page.evaluate(() => window.elementSurfaceProof.traceLog) })}`)
      assert.ok(Math.abs(off) <= BAR_SLACK_PX, `${label}: landing ${lift} put the bar ${off.toFixed(1)} px from where the scene drew it (${drawn.toFixed(1)} px)`)
      landings.push(Number(off.toFixed(1)))
    }
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { landedOffPx: landings }
  } finally {
    await helper.close()
    await page.close()
  }
}

// The fixture's ended animations: the finite one ends at its duration, the reversed one at zero.
const ENDING_DURATION_MS = 2000
const ENDED_POSES = { finite: ENDING_DURATION_MS, reversed: 0 }
// A reversed animation at its start reads -0, which equals its pose.
const standsAt = (motion, playState, pose) => motion?.playState === playState && motion.currentTime === pose

/**
 * The page hold's motion stop and release (core's stopMotionAt) on two
 * script animations a copy read at their ends, a finite one and an endless
 * one played in reverse, each started again after the read. The hold stops
 * each at the end the copy shows. The release must keep each there,
 * finished: play() would start the finite one over and throws for the
 * reversed one, which has no end to go to. Through an ElementSurface this
 * takes a restart after the read of the copy the hold begins on and before
 * that copy draws, a race the gate cannot set up on demand, so the case
 * drives the stop the hold calls, in Chrome's own Web Animations.
 */
export async function checkHoldMotionEnds(browser, baseUrl, { engine, dpr, label }) {
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}`)
  try {
    const { held, released, threw } = await page.evaluate(() => window.elementSurfaceProof.stopAtEnds())
    const failures = []
    for (const [name, pose] of Object.entries(ENDED_POSES)) {
      if (!standsAt(held[name], 'paused', pose)) failures.push(`the stop left the ${name} animation ${JSON.stringify(held[name])}, not paused at the end the copy read (${pose} ms)`)
      if (!standsAt(released[name], 'finished', pose)) failures.push(`two frames after the release the ${name} animation was ${JSON.stringify(released[name])}, not finished where the copy showed it (${pose} ms)`)
    }
    if (threw) failures.push(`the release threw ${threw}`)
    failures.push(...errors)
    assert.deepEqual(failures, [], `${label}: ${failures.join('; ')}`)
    return { released }
  } finally {
    await page.close()
  }
}
