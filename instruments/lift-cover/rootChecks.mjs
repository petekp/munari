// Root fixture checks — the removal, return and capture-scale cases probe:lift-cover
// runs once per root fixture run, before its switches. Each case reads the served
// fault's spec for what it must see under that fault, and hands its result to
// `report` as it finishes.
import { checkCanvasRemoved, checkRemovedAfterDraw, checkRemovedSurface } from './removedSurface.mjs'
import { checkSplitReturn } from './splitReturn.mjs'
import { checkCaptureScale } from './captureScale.mjs'

export async function runRootChecks(removalCheck, spec, report) {
  const under = (...flags) => flags.some((flag) => Boolean(spec?.[flag]))
  for (const check of [checkRemovedSurface, checkRemovedAfterDraw]) {
    const removed = await check(removalCheck)
    report(removed)
  }
  const afterDraw = {
    frame: { expectStale: under('frameRemovalUnseen') },
    // A move returns the page outside a frame, so the mesh's return redraw also clears it.
    moved: { expectStale: under('removalUnseen') && under('returnUndrawn') },
    unpresented: { expectStale: under('removalUnseen'), expectHeld: under('unpresentedHeld', 'runtimeKept') },
    retargeted: { expectStale: under('retargetUndrawn'), expectHeld: under('unpresentedHeld', 'runtimeKept'), expectColor: under('retargetUnplaced') },
  }
  for (const [subject, expected] of Object.entries(afterDraw)) {
    const changed = await checkRemovedAfterDraw({ ...removalCheck, subject, ...expected })
    report(changed)
  }
  const canvasRemoved = await checkCanvasRemoved({ ...removalCheck, expectHeld: under('runtimeKept') })
  report(canvasRemoved)
  const splitHeld = under('unpresentedHeld', 'runtimeKept')
  report(await checkSplitReturn({ ...removalCheck, presenter: 'manual', behind: false, expectUndrawn: under('returnUndrawn'), expectHeld: splitHeld }))
  // Removed Card's removal draw is the one draw a canvas with every frame queued may make
  // before the paint. It shows Split Card's return because it settles the presenter
  // check first. Without the removal draws, the return's own redraw has that room.
  const behindUndrawn = under('settleSkipped') || (under('removalUnseen') && under('returnUndrawn'))
  report(await checkSplitReturn({ ...removalCheck, presenter: 'mesh', behind: 'behind', expectUndrawn: behindUndrawn, expectHeld: splitHeld }))
  report(await checkSplitReturn({ ...removalCheck, presenter: 'mesh', behind: 'held', expectUndrawn: behindUndrawn || under('heldUndrawn'), expectHeld: splitHeld }))
  const scaleFaults = { mounted: under('unplacedDensity'), resized: under('unplacedDensity', 'paintDrawDensity') }
  for (const subject of ['mounted', 'resized']) {
    const scale = await checkCaptureScale({ ...removalCheck, subject, expectOff: scaleFaults[subject] })
    report(scale)
  }
}
