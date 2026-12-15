// Root fixture checks — the removal, return and capture-scale cases probe:lift-cover
// runs once per root fixture run, before its switches. Each case reads the served
// fault's spec for what it must see under that fault, and hands its result to
// `report` as it finishes.
import { checkCanvasRemoved, checkRemovedAfterDraw, checkRemovedSurface, checkSplitReturn } from './removedSurface.mjs'
import { checkCaptureScale } from './captureScale.mjs'

export async function runRootChecks(removalCheck, spec, report) {
  const under = (...flags) => flags.some((flag) => Boolean(spec?.[flag]))
  for (const check of [checkRemovedSurface, checkRemovedAfterDraw]) {
    const removed = await check(removalCheck)
    report(removed)
  }
  const afterDraw = {
    frame: { expectStale: under('frameRemovalUnseen') },
    moved: { expectStale: under('removalUnseen') },
    unpresented: { expectStale: under('removalUnseen'), expectHeld: under('unpresentedHeld', 'presenterPassive', 'runtimeKept') },
  }
  for (const [subject, expected] of Object.entries(afterDraw)) {
    const changed = await checkRemovedAfterDraw({ ...removalCheck, subject, ...expected })
    report(changed)
  }
  const canvasRemoved = await checkCanvasRemoved({ ...removalCheck, expectHeld: under('runtimeKept') })
  report(canvasRemoved)
  const splitReturn = await checkSplitReturn({ ...removalCheck, expectUndrawn: under('returnUndrawn'), expectHeld: under('unpresentedHeld', 'runtimeKept') })
  report(splitReturn)
  const scaleFaults = { mounted: under('unplacedDensity'), resized: under('unplacedDensity', 'paintDrawDensity') }
  for (const subject of ['mounted', 'resized']) {
    const scale = await checkCaptureScale({ ...removalCheck, subject, expectOff: scaleFaults[subject] })
    report(scale)
  }
}
