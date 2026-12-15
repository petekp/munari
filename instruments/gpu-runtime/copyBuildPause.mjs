// Copy build pause — a gate case pauses a copy build between its slices,
// through the atBuildYield hook fixtureHooks.mjs serves, so the hold begins
// while that build runs on any runner. A wait counted in frames let a slow
// runner finish the build, or read the page, after the hold instead:
// 2 of 20 first-upload runs under a 3x CPU throttle on m2 and every slow
// hosted run failed that way (2026-12-15).

/**
 * Lets a case pause a copy build at one of its yields, through the served
 * atBuildYield hook. `proof.pauseBuild(when)` resumes a build it paused and
 * pauses the next build to reach a yield where `when(job)` holds, or any
 * yield with no `when`. From the pause to the next `pauseBuild()`,
 * `proof.pausedBuild` holds the build, how many elements it had copied, when
 * it paused, and `resume()`. An abort resumes it, and an aborted build does
 * not pause, so the build ends as an aborted build would. `proof.endSlice`, while set, ends a slice after
 * any element for which it returns true, given how many the build has copied.
 */
export function installBuildPause(page) {
  return page.evaluate(() => {
    const proof = window.elementSurfaceProof
    let pauseWhen = null
    proof.endSlice = null
    proof.pausedBuild = null
    proof.pauseBuild = (when = () => true) => {
      proof.pausedBuild?.resume()
      pauseWhen = when
      proof.pausedBuild = null
    }
    proof.atBuildYield = (job, signal) => {
      if (signal?.aborted || !pauseWhen || !pauseWhen(job)) return undefined
      pauseWhen = null
      return new Promise((resume) => {
        proof.pausedBuild = { job, copied: job.copied(), at: performance.now(), resume }
        signal?.addEventListener('abort', () => resume(), { once: true })
      })
    }
  })
}
