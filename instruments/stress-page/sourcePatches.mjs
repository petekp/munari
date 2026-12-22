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
// unset-attribute-draws: a /gpu draw whose material declares an extra vertex
// location the scene never set draws anyway (surfacePlane.ts), with nothing
// bound at that slot or with what an earlier draw in the pass left there.
// The materials-gpu section's withheld-attributes cell must catch it.
//
// short-attribute-draws: a /gpu draw checks only that each extra vertex
// location is set, not that it holds one stride per vertex (surfacePlane.ts),
// so a draw reads past a buffer set one vertex short. The materials-gpu
// section's short-attributes cell must catch it.
//
// three-loss-before-page: a three.js canvas calls `onRendererLost` before it
// marks its renderer lost (surfaceHostBridge.tsx), so its Surfaces still
// report 'scene' inside the callback. The device-loss-three section must
// catch it.
//
// frame-left-undrawn: a /gpu canvas lets one animation frame pass before each
// draw, whatever the GPU is doing (SurfaceCanvas.tsx), so it draws every
// other frame while a rest clock holds its work claim. The motion section's
// /gpu rest clock check must catch it.
//
// sourcePatches.test.ts checks each marker against its file.

export const faults = {
  'landing-keeps-scene': 'a /gpu landing never hands the page its hold back',
  'extra-attributes-replace-plane': 'a /gpu draw binds extra attributes its material does not declare over position and uv',
  'finish-version-bump': 'a finish moves the version of the material it is replacing',
  'unset-attribute-draws': 'a /gpu draw whose material reads an extra attribute the scene never set draws anyway',
  'short-attribute-draws': 'a /gpu draw whose material reads an extra attribute set one vertex short draws anyway',
  'three-loss-before-page': 'a three.js canvas calls onRendererLost before its Surfaces return to the page',
  'frame-left-undrawn': 'a /gpu canvas lets a frame pass before each draw though the GPU has caught up',
}

export const sourcePatches = [
  {
    probe: 'stress-page',
    file: 'packages/react/src/gpu/SurfaceCanvas.tsx',
    edits: [
      {
        marker: 'rafId = requestAnimationFrame(drawWithinLimit)',
        replacement: 'rafId = requestAnimationFrame(() => { rafId = requestAnimationFrame(drawWithinLimit) })',
        when: (context) => context.fault === 'frame-left-undrawn',
      },
    ],
  },
  {
    probe: 'stress-page',
    file: 'packages/react/src/primitives/surface/surfaceHostBridge.tsx',
    edits: [
      {
        marker: '      host.setRendererLost(true)\n',
        replacement: '      onRendererLost()\n      host.setRendererLost(true)\n',
        when: (context) => context.fault === 'three-loss-before-page',
      },
      {
        marker: "      gl.domElement.style.visibility = 'hidden'\n      onRendererLost()\n",
        replacement: "      gl.domElement.style.visibility = 'hidden'\n",
        when: (context) => context.fault === 'three-loss-before-page',
      },
    ],
  },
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
        marker: '  bindExtraAttributes(pass, item.geometry, item.material.extraAttributes)\n',
        replacement: '  if (!item.material.extraAttributes) for (const [slot, buf] of item.geometry.extraBuffers) pass.setVertexBuffer(slot, buf)\n' +
          '  bindExtraAttributes(pass, item.geometry, item.material.extraAttributes)\n',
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
  {
    probe: 'stress-page',
    file: 'packages/react/src/gpu/surfacePlane.ts',
    edits: [
      {
        marker: '    if (geometry.extraBuffers.get(location - 2)?.size !== geometry.vertexCount * stride) return false\n',
        replacementFor: (context) => (context.fault === 'short-attribute-draws'
          ? '    if (!geometry.extraBuffers.has(location - 2)) return false\n'
          : '    const set = geometry.extraBuffers.get(location - 2)\n    if (set && set.size !== geometry.vertexCount * stride) return false\n'),
        when: (context) => context.fault === 'unset-attribute-draws' || context.fault === 'short-attribute-draws',
      },
      {
        marker: '  for (const { location } of attributes) pass.setVertexBuffer(buffer++, geometry.extraBuffers.get(location - 2) ?? null)\n',
        replacement: '  for (const { location } of attributes) {\n' +
          '    const set = geometry.extraBuffers.get(location - 2)\n' +
          '    if (set) pass.setVertexBuffer(buffer, set)\n' +
          '    buffer++\n' +
          '  }\n',
        when: (context) => context.fault === 'unset-attribute-draws',
      },
    ],
  },
]
