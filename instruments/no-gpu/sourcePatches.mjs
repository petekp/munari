// gate:no-gpu source patches — the edits that make each deliberate fault of
// the gate. A run with NO_GPU_FAULT=<name> serves the lab with that edit, and
// faults.mjs names the demos whose check must then fail.
//
// Ownership: run.mjs serves these patches; faults.mjs declares what each
// must fail.

export const faults = {
  'start-refusal-unreported': {
    about: 'A three.js SurfaceCanvas whose renderer could not start reports nothing, so its <Loading> waits on the renderer and the page names no reason',
  },
  'canvas-refusal-unregistered': {
    about: "A three.js SurfaceCanvas keeps its refusal from the page's browser refusal, so a demo that captures with no Surface names no reason",
  },
  'refused-canvas-covers-page': {
    about: 'A three.js SurfaceCanvas whose renderer could not start leaves an opaque layer in its place, so the page HTML sits under a blank stage',
  },
  'renderer-picker-shown': {
    about: "Logo shows its HTML and 3D buttons whenever capture is supported, though its renderer cannot start",
  },
}

const when = (name) => (context) => context.fault === name

export const sourcePatches = [
  {
    probe: 'no-gpu',
    file: 'packages/react/src/primitives/surface/SurfaceCanvas.tsx',
    edits: [
      { marker: '<RendererStartBoundary key={startKey} onRefused={onRefused}>', replacement: '<RendererStartBoundary key={startKey} onRefused={() => {}}>', when: when('start-refusal-unreported') },
      { marker: 'registerBrowserRefusal(() => unavailableRef.current)', replacement: 'registerBrowserRefusal(() => null)', when: when('canvas-refusal-unregistered') },
    ],
  },
  {
    probe: 'no-gpu',
    file: 'packages/react/src/primitives/surface/surfaceRendererStart.tsx',
    edits: [
      { marker: 'if (error instanceof RendererStartError) return null', replacement: "if (error instanceof RendererStartError) return <div style={{ position: 'fixed', inset: 0, zIndex: 2147483647, background: '#16181b' }} />", when: when('refused-canvas-covers-page') },
    ],
  },
  {
    probe: 'no-gpu',
    file: 'apps/lab/src/scenes/logo/Logo.tsx',
    edits: [
      { marker: '{sceneReachable && (', replacement: '{supported && (', when: when('renderer-picker-shown') },
    ],
  },
]
