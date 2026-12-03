// DOM-surface-demand source patches — the markers the stale-upload control replaces in the surface source runtime.
// sourcePatches.test.ts checks each one against its file.
const holdUpload = '\n    const held = globalThis.__domDemandStaleUpload;\n    if (held?.active && held.label === label) { held.blocked++; return; }'

export const sourcePatches = [{
  probe: 'dom-surface-demand',
  file: 'packages/react/src/primitives/surface/surfaceSourceRuntime.ts',
  edits: ['syncStorage', 'upload'].map(name => {
    const marker = `  const ${name} = () => {`
    return { marker, replacement: marker + holdUpload }
  }),
}]
