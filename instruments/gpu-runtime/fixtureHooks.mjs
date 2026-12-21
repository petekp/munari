// gate:gpu fixture hooks — served edits every gate page gets, with no fault
// set, so the fixture can see into and steer what a case needs: a landed
// Surface's teardown, each copy's arrival and the follower's state, and a
// copy build's yields and restarts. A page without the fixture's proof runs as it would.
// sourcePatches.mjs serves them with the faults.

// The gate's hold motion case defers a landed Surface's teardown through
// the fixture (elementSurfaceProof.deferTeardown); every other page has no
// proof and tears down as it would.
export const landedTeardownDeferred = {
  marker: 'if (idle()) surface.teardown();',
  replacement: 'if (idle()) (globalThis.elementSurfaceProof?.deferTeardown ?? ((teardown) => teardown()))(() => { if (idle()) surface.teardown(); });',
}

// The gate's hold motion case holds back or delays each copy's arrival
// through the fixture (elementSurfaceProof.delayCopy) while it asks, so a build queued behind
// another reads the page before the first copy arrives and arrives well after
// it; every other page takes each copy at once. copyQueued() says whether the
// follower still has a frame asked for, a build running or one queued, and
// copyShown() names the copy it last showed, which a landed Surface keeps
// out of the document until the next lift, and copyShownMotion() gives the
// poses that copy read. The lag cases read copyQueued() and copiesBuilt, the
// number of builds that finished, on both lag pages (copyLagProof is the
// capture page's).
export const copyArrivalDelayed = {
  marker: 'if (building === build) building = null;\n\t\t\tshow(copied);',
  replacement: 'if (building === build) building = null;\n\t\t\tconst builtProof = globalThis.elementSurfaceProof ?? globalThis.copyLagProof;\n\t\t\tif (builtProof) builtProof.copiesBuilt = (builtProof.copiesBuilt ?? 0) + 1;\n\t\t\t(globalThis.elementSurfaceProof?.delayCopy ?? ((arrive) => arrive()))(() => show(copied));',
}
export const copyQueueShown = {
  marker: '\tconst schedule = () => {\n\t\tif (alive && !frame) frame = requestAnimationFrame(() => void update());\n\t};',
  replacement: '\tconst schedule = () => {\n\t\tif (alive && !frame) frame = requestAnimationFrame(() => void update());\n\t};\n\tconst queueProof = globalThis.elementSurfaceProof ?? globalThis.copyLagProof;\n\tif (queueProof) queueProof.copyQueued = () => frame !== 0 || building !== null || again;\n\tif (globalThis.elementSurfaceProof) globalThis.elementSurfaceProof.copyShownMotion = () => shown?.motion ?? null;\n\tif (globalThis.elementSurfaceProof) globalThis.elementSurfaceProof.copyShown = () => [shown?.root, ...shown?.root.querySelectorAll(\'[data-api-snapshot$="-0"]\') ?? []].find((node) => node?.getAttribute(\'data-api-snapshot\')?.endsWith(\'-0\'))?.getAttribute(\'data-api-snapshot\') ?? \'\';',
}

// The gate's hold cases pause a copy build at one of its yields through the
// fixture (elementSurfaceProof.atBuildYield), so the hold begins while that
// build is between slices on any runner; a wait counted in frames let a slow
// runner finish the build, or read the page, after the hold instead. The
// build passes its job, whose copied() says how many elements it has copied,
// and its abort signal, which ends the pause, so an aborted build ends as it
// would. A case can end a slice after any element
// (elementSurfaceProof.endSlice), so the yield falls where it needs it on a
// fast runner too. Every other page has no such hook and builds as it would.
export const buildYieldShown = [
  {
    marker: 'run(deadline) {',
    replacement: 'copied: () => next,\n\t\trun(deadline) {',
  },
  {
    marker: 'if (performance.now() > deadline) break;',
    replacement: 'if (globalThis.elementSurfaceProof?.endSlice?.(next) || performance.now() > deadline) break;',
  },
  {
    marker: 'await yieldToBrowser();',
    replacement: 'await yieldToBrowser();\n\t\t\tconst paused = globalThis.elementSurfaceProof?.atBuildYield?.(job.current, options.signal);\n\t\t\tif (paused) await paused;',
  },
]

// The mixed-build case counts the builds that start over
// (elementSurfaceProof.buildRestarts), so it sees a restart before the hold,
// which would leave it testing nothing; every other page builds as it would.
export const buildRestartCounted = {
  marker: 'options.onRestart?.();',
  replacement: 'if (globalThis.elementSurfaceProof) globalThis.elementSurfaceProof.buildRestarts = (globalThis.elementSurfaceProof.buildRestarts ?? 0) + 1;\n\t\toptions.onRestart?.();',
}

// The turned-down case counts each focus look the follower measures from a
// blurred read (elementSurfaceProof.focusLooksMeasured), so it sees a
// measurement taken against a copy older than the page; every other page
// measures as it would.
export const focusLookMeasured = {
  marker: 'if (blurredRead && measureFocusLook(copying, copied)) return;',
  replacement: 'if (blurredRead && measureFocusLook(copying, copied)) {\n\t\t\t\tif (globalThis.elementSurfaceProof) globalThis.elementSurfaceProof.focusLooksMeasured = (globalThis.elementSurfaceProof.focusLooksMeasured ?? 0) + 1;\n\t\t\t\treturn;\n\t\t\t}',
}
