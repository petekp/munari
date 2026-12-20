// stress-page source patches — the lab served with one library behavior
// broken, so gate:stress-page shows it catches that behavior's failure.
//
// landing-keeps-scene: a /gpu landing reaches the 'page' phase without
// handing the page its hold back (surfaceTick.ts), so an exclusive Surface
// keeps reporting 'scene' after its request returned it. The handoff-gpu
// section's landing check must catch it. sourcePatches.test.ts checks the
// marker against its file.

export const faults = {
  'landing-keeps-scene': 'a /gpu landing never hands the page its hold back',
}

export const sourcePatches = [
  {
    probe: 'stress-page',
    file: 'packages/react/src/gpu/surfaceTick.ts',
    edits: [
      {
        marker: "if (nextCrossing.phase === 'page' && prevPhase === 'landing') {",
        replacement: 'if (false) {',
        when: (context) => context.fault === 'landing-keeps-scene',
      },
    ],
  },
]
