// stress-page source patches — the lab served with one library behavior
// broken, so gate:stress-page shows it catches that behavior's failure.
//
// landing-keeps-scene: a /gpu landing reaches the 'page' phase without
// handing the page its hold back (surfaceTick.ts), so an exclusive Surface
// keeps reporting 'scene' after its request returned it. The handoff-gpu
// section's landing check must catch it.
//
// extra-attributes-replace-plane: a /gpu draw whose material declares no
// extra vertex location binds the plane's extra attribute buffers at their
// slot numbers (webgpuDraws.ts), so a finish on a Surface that drew
// fisheyeLens reads them as its position and uv and draws nothing. The
// materials-gpu section must catch it.
//
// sourcePatches.test.ts checks each marker against its file.

export const faults = {
  'landing-keeps-scene': 'a /gpu landing never hands the page its hold back',
  'extra-attributes-replace-plane': 'a /gpu draw binds extra attributes its material does not declare over position and uv',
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
  {
    probe: 'stress-page',
    file: 'packages/react/src/gpu/webgpuDraws.ts',
    edits: [
      {
        marker: '  const locations = item.material.extraLocations\n',
        replacement: '  const locations = item.material.extraLocations\n' +
          '  if (!locations) for (const [slot, buf] of item.geometry.extraBuffers) pass.setVertexBuffer(slot, buf)\n',
        when: (context) => context.fault === 'extra-attributes-replace-plane',
      },
    ],
  },
]
