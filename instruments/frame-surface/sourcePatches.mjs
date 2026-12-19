// Frame-surface source patches — the library served with one part broken,
// so the case that catches each fault can be shown to fail.
// sourcePatches.test.ts checks each marker against its file.
export const faults = {
  'held-draw-receipts': { about: "FrameSurface's draw hooks upload, label and receipt a draw the canvas holds back with a stand-in material" },
}

const when = (fault) => (context) => context.fault === fault

export const sourcePatches = [{
  probe: 'frame-surface',
  file: 'packages/react/src/primitives/FrameSurface.tsx',
  edits: [{
    marker: ' || drawnByStandIn(renderedMaterial)) return\n',
    replacement: ') return\n',
    count: 2,
    when: when('held-draw-receipts'),
  }],
}]
