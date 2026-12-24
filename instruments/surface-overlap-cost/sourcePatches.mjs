// Surface-overlap-cost source patches — a switch the page can turn on so that no
// Surface asks whether another one stands in front of it.
// sourcePatches.test.ts checks the marker.
const marker = 'if (overlapping.size < 2) return false'

export const sourcePatches = [{
  probe: 'surface-overlap-cost',
  file: 'packages/react/src/primitives/surface/surfaceOverlap.ts',
  edits: [{
    marker,
    replacement: `if ((globalThis as { __ignoreOverlap?: boolean }).__ignoreOverlap) return false
  ${marker}`,
  }],
}]
