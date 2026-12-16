// Placeholder rebuild source patches — the deliberate fault the probe must show:
// a placeholderCopy that clones the live content nine more times.
// sourcePatches.test.ts checks the marker against its file.
export const sourcePatches = [{
  probe: 'placeholder-rebuild',
  file: 'packages/react/src/primitives/surface/surfacePageSnapshot.ts',
  edits: [{
    marker: '  const { node: copy, keyWithoutScroll } = snapshotPageContent(liveRoot, unsupported)\n',
    replacement: '  for (let extra = 0; extra < 9; extra++) snapshotPageContent(liveRoot, unsupported)\n  const { node: copy, keyWithoutScroll } = snapshotPageContent(liveRoot, unsupported)\n',
    when: context => context.fault,
  }],
}]
