// gate:gpu-scroll-sync source patches — the served edit behind the element
// layouts' deliberate fault. The `element-fixed` page sets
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
]
