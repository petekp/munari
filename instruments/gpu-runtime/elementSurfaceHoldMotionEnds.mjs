// ElementSurface hold motion-ends check — the page hold's stop and release
// keep script animations a copy read at their ends where the copy showed
// them (decisions.md #125). elementSurfaceHold.mjs runs it with the other
// hold cases; sourcePatches.mjs serves its faults.

import assert from 'node:assert/strict'
import { openElementSurface } from './elementSurfaceCheck.mjs'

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
