// gate:gpu-scroll-sync source patches — the served edits behind the gate's two
// deliberate faults. `camera-over-canvas` (faults.mjs) keeps the camera over
// the middle of the canvas while every step still draws. The other belongs to
// the element layouts. The `element-fixed` page sets
// `__scrollSyncPlacementFault`, and while it is set the placement refusal
// lets a canvas fixed over the page draw copies of elements that scroll under
// it (decisions.md #124). The copies must then trail the page, or the stripe
// check cannot see an ElementSurface fall behind a scroll. Every other page
// leaves the flag unset and runs the shipped refusal.

export const sourcePatches = [
  {
    probe: 'gpu-scroll-sync',
    file: 'packages/react/src/primitives/elementPlacement.ts',
    served: true,
    edits: [{
      marker: 'export function elementPlacementRefusal(element, canvas) {',
      replacement: 'export function elementPlacementRefusal(element, canvas) {\n\tif (globalThis.__scrollSyncPlacementFault) return null;',
    }],
  },
  {
    probe: 'gpu-scroll-sync',
    file: 'packages/react/src/gpu/canvasCamera.ts',
    served: true,
    edits: [{
      marker: 'if (length <= shown + FITS_SLACK_PX) return 0;',
      replacement: 'return 0;',
      when: (context) => context.fault === 'camera-over-canvas',
    }],
  },
]
