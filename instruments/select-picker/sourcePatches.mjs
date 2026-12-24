// Select-picker source patches — the fault that puts the content back while the
// picker is still open. sourcePatches.test.ts checks the marker.
export const sourcePatches = [{
  probe: 'select-picker',
  file: 'packages/core/src/pointer/selectPicker.ts',
  edits: [{
    marker: 'if (isNeeded) requestAnimationFrame(check)',
    replacement: 'if (false) requestAnimationFrame(check)',
  }],
}]
