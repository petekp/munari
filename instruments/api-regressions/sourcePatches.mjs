// Api-regressions source patches — the library served with one part broken,
// so the case that catches each fault can be shown to fail.
// sourcePatches.test.ts checks each marker against its file.
export const faults = {
  'mixed-paints': { about: "useSurfaceAnchorSet pairs the drawn paint's anchors with the latest completed paint's size, read when the consumer reads it, as useSurfaceAnchorRects and useSurfacePaintedSize did" },
  'tilt-clears-set': { about: 'a drawn paint that measured no anchor set clears the committed one, as the scope did before decision #136 was met' },
}

const when = (fault) => (context) => context.fault === fault

export const sourcePatches = [{
  probe: 'api-regressions',
  file: 'packages/react/src/primitives/surface/SurfaceMesh.tsx',
  edits: [{
    marker: "    if (route !== 'warm-up') anchors.noteDrawn(runtime.uploadedPaint())\n",
    replacement: "    if (route !== 'warm-up') anchors.noteDrawn(runtime.uploadedPaint())\n    ;(globalThis as { __latestPaint?: () => unknown }).__latestPaint = () => runtime.currentPaint()\n",
    when: when('mixed-paints'),
  }],
}, {
  probe: 'api-regressions',
  file: 'packages/react/src/primitives/surface/SurfaceAnchor.tsx',
  edits: [{
    marker: '  return set\n}\n',
    replacement: '  return set && { anchors: set.anchors, get paintedSize() { return (globalThis as { __latestPaint?: () => { paintedSize: readonly [number, number] } | null }).__latestPaint?.()?.paintedSize ?? set.paintedSize } }\n}\n',
    when: when('mixed-paints'),
  }],
}, {
  probe: 'api-regressions',
  file: 'packages/react/src/primitives/surface/surfaceAnchorScope.ts',
  edits: [{
    marker: '        if (paint === null || paint.anchors !== null) measured.current = paint\n',
    replacement: '        measured.current = paint\n',
    when: when('tilt-clears-set'),
  }],
}]
