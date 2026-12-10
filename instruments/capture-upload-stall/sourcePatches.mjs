// Capture-upload-stall source patches — the storage arm the page asks for, the
// capture canvases it may time, and the Genie renderer whose device it uploads on.
// sourcePatches.test.ts checks each marker against its file.
//
// The served captureMemory.ts reads the arm from `window.__captureMemoryArm`
// in place of the adapter's `isFallbackAdapter`, so one server serves both arms
// and the library itself is unchanged. FAULT=arm-ignored leaves the choice to
// the adapter, and the run must then fail its storage check in one arm.
export const sourcePatches = [{
  probe: 'capture-upload-stall',
  file: 'packages/core/src/paint/captureMemory.ts',
  edits: [{
    marker: "captureMemory = adapter?.info?.isFallbackAdapter ? 'cpu' : 'gpu'",
    replacement: "captureMemory = (globalThis as { __captureMemoryArm?: CaptureCanvasMemory }).__captureMemoryArm ?? (adapter?.info?.isFallbackAdapter ? 'cpu' : 'gpu')",
    when: context => context.fault !== 'arm-ignored',
  }, {
    marker: 'export function captureContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {\n  if (captureMemoryChosen()) return null\n',
    replacement: 'export function captureContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {\n  if (captureMemoryChosen()) return null\n  ;(globalThis as { __captureCanvases?: WeakSet<HTMLCanvasElement> }).__captureCanvases?.add(canvas)\n',
  }, {
    marker: 'let captureMemory: CaptureCanvasMemory | null = null\n',
    replacement: 'let captureMemory: CaptureCanvasMemory | null = null\n;(globalThis as { __captureContext?: unknown }).__captureContext = (canvas: HTMLCanvasElement) => captureContext(canvas)\n',
  }],
}, {
  probe: 'capture-upload-stall',
  file: 'apps/lab/src/scenes/genie/Genie.tsx',
  edits: [{
    marker: 'state.gl.setClearAlpha(0)',
    replacement: 'state.gl.setClearAlpha(0); (window as { __stallRenderer?: unknown }).__stallRenderer = state.gl',
  }],
}]
