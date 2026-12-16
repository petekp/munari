// Postcard still patches — the markers that hold the lifted postcard flat at its page placement.
// The postcard probes check scroll anchoring, input through the canvas and texel sharpness
// against the page, which need the card where the page lays it out. The demo flies the card
// under every motion setting (the owner's call, 2026-12-15), so the hold is the probe's,
// served only to the probe. The phases still run, so a return lands and hands the card back.
// sourcePatches.test.ts checks each marker against its file.
const MESH = 'apps/lab/src/scenes/postcard/PostcardMesh.tsx'

export const postcardStillPatches = [{
  probe: 'postcard-still',
  file: MESH,
  edits: [
    {
      marker: '    updatePaperGeometry(mesh, st, a, modes, paper, delta)\n  })',
      replacement: `    group.position.set(sx, sy, 0)
    group.rotation.set(0, 0, 0)
    if (!st.flat) deformSurfaceGeometry(mesh.geometry, [HERO_W, HERO_H], (x, y) => ({ x, y }))
    st.flat = true
  })`,
    },
    { marker: 'liftProgress(flight.current)*FLY_HEIGHT', replacement: '0' },
  ],
}]

// The lamp drifts on its rest clock for five seconds after each input, so a probe that
// compares the page with the scene across a click holds the drift at its start.
export const lampStillPatches = [{
  probe: 'lamp-still',
  file: 'apps/lab/src/scenes/light/lightLampPosition.ts',
  edits: [{
    marker: '    offset: () => ellipseOffset(Math.max(0, lightLampRestClock.time(now()) - epoch) * 1000),',
    replacement: '    offset: () => ellipseOffset(0),',
  }],
}]

export const sourcePatches = [...postcardStillPatches, ...lampStillPatches]
