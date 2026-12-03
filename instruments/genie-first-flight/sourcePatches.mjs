// Genie-first-flight source patches — the marker the probe's Vite plugin replaces in the Genie scene.
// sourcePatches.test.ts checks it against its file.
export const sourcePatches = [{
  probe: 'genie-first-flight',
  file: 'apps/lab/src/scenes/genie/Genie.tsx',
  edits: [{
    marker: 'onCreated={(state) => state.gl.setClearAlpha(0)}',
    replacement: 'onCreated={(state) => { state.gl.setClearAlpha(0); window.__genieRenderer = state.gl; window.__genieState = state }}',
  }],
}]
