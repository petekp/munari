// finish-corners source patches — the edits the probe's Vite plugin makes for
// its deliberate faults (faults.mjs), named by FINISH_CORNERS_FAULT.
// sourcePatches.test.ts checks each marker against its file.

const when = (name) => (context) => context.fault === name

export const sourcePatches = [
  {
    probe: 'finish-corners',
    file: 'packages/react/src/primitives/surface/surfaceMeshMaterial.ts',
    edits: [
      {
        marker: "radius === 'auto' && alphaCoversCard(chrome) ? 1 : 0",
        replacement: "radius === 'auto' && chrome?.cornersCarried === true ? 1 : 0",
        when: when('finish-lights-shadow'),
      },
    ],
  },
  {
    probe: 'finish-corners',
    file: 'packages/react/src/primitives/surface/surfacePadMaterial.ts',
    edits: [
      {
        marker: 'const mask = surfaceRadiusMask(box, size, radii)',
        replacement: 'const mask = surfaceRadiusMask(box, size, radii).max(sample.a)',
        when: when('finish-lights-shadow'),
      },
    ],
  },
  {
    probe: 'finish-corners',
    file: 'packages/react/src/primitives/surface/surfacePadDraw.ts',
    edits: [
      {
        marker: 'const carried = flat ? chrome?.cornersCarried === true : alphaCoversCard(chrome)',
        replacement: 'const carried = chrome?.cornersCarried === true',
        when: when('geometry-keeps-shadow'),
      },
    ],
  },
]
