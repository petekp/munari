// Placeholder rebuild source patches — the deliberate fault the probe must show:
// an update that also copies the whole content nine times.
// sourcePatches.test.ts checks the marker against its file.
export const sourcePatches = [{
  probe: 'placeholder-rebuild',
  file: 'packages/react/src/primitives/surface/pageCopy.ts',
  edits: [{
    marker: '  let changed = force\n  const wrote',
    replacement: '  for (let extra = 0; extra < 9; extra++) copySubtree(new WeakMap(), page.live)\n  let changed = force\n  const wrote',
    when: context => context.fault,
  }],
}]
