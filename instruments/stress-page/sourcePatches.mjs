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
// finish-version-bump: a finish writes its coat amount into three's own
// `clearcoat` as well as its uniform (finishUniforms.ts), so the material it
// is replacing moves its version when the amount crosses zero, and a finish
// change changes the tile's material twice. The materials-three section's
// material-change check must catch it.
//
// sourcePatches.test.ts checks each marker against its file.

export const faults = {
  'landing-keeps-scene': 'a /gpu landing never hands the page its hold back',
  'extra-attributes-replace-plane': 'a /gpu draw binds extra attributes its material does not declare over position and uv',
  'finish-version-bump': 'a finish moves the version of the material it is replacing',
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
  {
    probe: 'stress-page',
    file: 'packages/react/src/primitives/surface/finishUniforms.ts',
    edits: [
      {
        marker: 'uniforms.coat.value = coat?.amount ?? 0',
        replacement: 'uniforms.coat.value = material.clearcoat = coat?.amount ?? 0',
        when: (context) => context.fault === 'finish-version-bump',
      },
    ],
  },
]
