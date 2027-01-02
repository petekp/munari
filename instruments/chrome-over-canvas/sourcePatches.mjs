// chrome-over-canvas source patches — the markers the gate's Vite plugin
// replaces for its two faults (faults.mjs). sourcePatches.test.ts checks each
// marker against its file.

const THREE_RULE = 'const canvasIsTopmost = (event: PointerEvent) => {'
const GPU_RULE = 'function canvasIsTopmostAt(canvas: HTMLCanvasElement, surface: RegisteredSurface, x: number, y: number): boolean {'

export const sourcePatches = [
  {
    probe: 'chrome-over-canvas',
    file: 'packages/react/src/primitives/CanvasPointerGate.tsx',
    edits: [
      {
        marker: THREE_RULE,
        replacement: `${THREE_RULE}\nreturn true;`,
        when: (context) => context.fault === 'three-canvas-always-topmost',
      },
    ],
  },
  {
    probe: 'chrome-over-canvas',
    file: 'packages/react/src/gpu/gpuPointerCanvas.ts',
    edits: [
      {
        marker: GPU_RULE,
        replacement: `${GPU_RULE}\nreturn true;`,
        when: (context) => context.fault === 'gpu-canvas-always-topmost',
      },
    ],
  },
]
