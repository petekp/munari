// Anchor-measure-cost source patches — times the anchor measurement each
// paint makes when it reads the DOM. sourcePatches.test.ts checks the marker.
//
// The served domTextureSource.ts records, per read, the main-thread ms the
// measurement took, how many anchors it found and how many elements the
// content holds. The element count is taken outside the timed span.
export const sourcePatches = [{
  probe: 'anchor-measure-cost',
  file: 'packages/core/src/paint/domTextureSource.ts',
  edits: [{
    marker: 'readAnchors = measureSurfaceAnchors(element, [width, height])',
    replacement: 'const measureStart = performance.now(); readAnchors = measureSurfaceAnchors(element, [width, height]); const measureMs = performance.now() - measureStart; ((globalThis as { __anchorCost?: unknown[] }).__anchorCost ??= []).push({ label, ms: measureMs, anchors: readAnchors.status === \'measured\' ? Object.keys(readAnchors.boxes).length : -1, elements: element.getElementsByTagName(\'*\').length })',
  }],
}]
