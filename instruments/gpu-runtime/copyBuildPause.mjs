// Copy build pause — a gate case pauses a copy build between its slices,
// through the atBuildYield hook fixtureHooks.mjs serves, so the hold begins
// while that build runs on any runner. A wait counted in frames let a slow
// runner finish the build, or read the page, after the hold instead:
// 2 of 20 first-upload runs under a 3x CPU throttle on m2 and every slow
// hosted run failed that way (2026-12-15).

/**
 * Lets a case pause a copy build at one of its yields, through the served
 * atBuildYield hook. `proof.pauseBuild(when)` pauses the next build to reach
 * a yield where `when(job)` holds, or any yield with no `when`; while it
 * waits, `proof.pausedBuild` holds how many elements it had copied, when it
 * paused, and `resume()`. `proof.endSlice`, while set, ends a slice after
 * any element for which it returns true, given how many the build has copied.
 */
export function installBuildPause(page) {
  return page.evaluate(() => {
    const proof = window.elementSurfaceProof
    let pauseWhen = null
    proof.endSlice = null
    proof.pausedBuild = null
    proof.pauseBuild = (when = () => true) => {
      pauseWhen = when
      proof.pausedBuild = null
    }
    proof.atBuildYield = (job) => {
      if (!pauseWhen || !pauseWhen(job)) return undefined
      pauseWhen = null
      return new Promise((resume) => { proof.pausedBuild = { copied: job.copied(), at: performance.now(), resume } })
    }
  })
}
