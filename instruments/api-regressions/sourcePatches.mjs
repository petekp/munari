// Api-regressions source patches — the library served with one part broken,
// so the case that catches each fault can be shown to fail.
// sourcePatches.test.ts checks each marker against its file.
export const faults = {
  'mixed-paints': { about: "useSurfaceAnchorSet pairs the drawn paint's anchors with the latest completed paint's size, read when the consumer reads it, as useSurfaceAnchorRects and useSurfacePaintedSize did" },
  'tilt-clears-set': { about: 'a drawn paint that could not place its anchors clears the committed set, as the scope did before decision #136 was met' },
  'invalid-held': { about: 'a drawn paint whose content yields no anchor set keeps the committed one, as if the paint had only failed to place the boxes' },
  'svg-window-handlers': { about: "a copy takes an svg whose event attributes set the window's handlers, so its clone and strip replace the page's window.onresize" },
  'clonable-shadow': { about: 'a copy takes a clonable closed shadow tree, which every clone copies unstripped, so its inline onload runs again' },
  'snapdom-clones-refused': { about: "snapDOM's capture clones content a copy refuses, so a clonable closed shadow host it reaches before the binding's refusal runs its inline onload again" },
  'press-places-nothing': { about: 'the relay reports no press to the code that places a caret, as before decision #141' },
  'drag-changes-page': { about: "a press does not hold the private shadow root, so each move of a drag in a field adds it to the page and removes it" },
  'no-dblclick': { about: 'the relay ends a double press with its second click, as before decision #142' },
  'count-stays-one': { about: 'the relay counts every press as the first' },
  'element-not-adopted': { about: "SceneSurface.HTML drops its element, so the source mounts without the content it was given" },
}

const when = (fault) => (context) => context.fault === fault

export const sourcePatches = [{
  probe: 'api-regressions',
  file: 'packages/react/src/primitives/Surface.tsx',
  edits: [{
    marker: 'source={children} adopt={element} {...props}',
    replacement: 'source={children} {...props}',
    when: when('element-not-adopted'),
  }],
}, {
  probe: 'api-regressions',
  file: 'packages/core/src/pointer/pressMouse.ts',
  edits: [{
    marker: '  if (press.count === 2) relay(',
    replacement: '  if (press.count === 0) relay(',
    when: when('no-dblclick'),
  }],
}, {
  probe: 'api-regressions',
  file: 'packages/core/src/pointer/pressCount.ts',
  edits: [{
    marker: '  return last.count\n',
    replacement: '  return 1\n',
    when: when('count-stays-one'),
  }],
}, {
  probe: 'api-regressions',
  file: 'packages/core/src/pointer/pressCode.ts',
  edits: [{
    marker: '  if (!press) return\n',
    replacement: '  if (press) return\n',
    when: when('press-places-nothing'),
  }],
}, {
  probe: 'api-regressions',
  file: 'packages/core/src/pointer/textPlacement.ts',
  edits: [{
    marker: '  const release = holdPrivateRoot(document)\n',
    replacement: '  const release = () => {}\n',
    when: when('drag-changes-page'),
  }],
}, {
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
    marker: "        const holdsLastSet = paint !== null && paint.anchors.status === 'unmeasured'\n",
    replacementFor: (context) => context.fault === 'invalid-held'
      ? "        const holdsLastSet = paint !== null && paint.anchors.status !== 'measured'\n"
      : '        const holdsLastSet = false && paint !== null\n',
    when: (context) => context.fault === 'tilt-clears-set' || context.fault === 'invalid-held',
  }],
}, {
  probe: 'api-regressions',
  file: 'packages/react/src/primitives/copyContentKind.ts',
  edits: [{
    marker: " || isComponent(element) || setsWindowHandlers(element)) return 'opaque'\n",
    replacement: " || isComponent(element)) return 'opaque'\n",
    when: when('svg-window-handlers'),
  }, {
    marker: ' || hasClonableClosedShadow(element)\n',
    replacement: '\n',
    when: when('clonable-shadow'),
  }],
}, {
  probe: 'api-regressions',
  file: 'packages/react/src/snapdom.ts',
  edits: [{
    marker: 'const capturePlugins = [rangeInputsPlugin, refusedContentPlugin, ',
    replacement: 'const capturePlugins = [rangeInputsPlugin, ',
    when: when('snapdom-clones-refused'),
  }],
}]
