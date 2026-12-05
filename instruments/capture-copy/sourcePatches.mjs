// Capture-copy source patch — hands the probe every capture canvas the page
// makes, with the element it captures. The library keeps no registry a page
// can read (domTextureSource.ts keeps none on purpose), so the probe wraps the
// one constructor every engine calls.

export const sourcePatches = [
  {
    probe: 'capture-copy',
    file: 'packages/core/src/paint/domTextureSource.ts',
    edits: [{
      marker: 'export function createCaptureCanvas(',
      replacement: 'export function createCaptureCanvas(...args: Parameters<typeof captureCanvasBody>): CaptureCanvas {\n'
        + '  const body = captureCanvasBody(...args)\n'
        + '  ;((globalThis as { __captureCopies?: CaptureCanvas[] }).__captureCopies ??= []).push(body)\n'
        + '  return body\n'
        + '}\n'
        + 'function captureCanvasBody(',
    }],
  },
]
