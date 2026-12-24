// Select-picker source patches — faults that put the content back while the
// picker is still open, and that keep from the canvas what a select under the mouse
// took from it (WEBKIT=1). sourcePatches.test.ts checks the markers.
export const sourcePatches = [{
  probe: 'select-picker',
  file: 'packages/core/src/pointer/selectPicker.ts',
  edits: [{
    marker: 'if (isNeeded) requestAnimationFrame(check)',
    replacement: 'if (false) requestAnimationFrame(check)',
  }],
}, {
  probe: 'select-picker',
  file: 'packages/core/src/pointer/selectUnderMouse.ts',
  edits: [{
    marker: 'tools.resend(canvas, copy)',
    replacement: 'void copy',
  }],
}]
