// API-contract source patches — the markers the capture-cost and sharpness probes replace in the package source.
// sourcePatches.test.ts checks each one against its file.
export const sourcePatches = [
  {
    probe: 'capture-cost',
    file: 'packages/react/src/primitives/capture.tsx',
    edits: [{
      marker: 'export function useCaptureFrame(handle:CaptureHandle) {',
      replacement: 'export function useCaptureFrame(handle:CaptureHandle) { window.__captureConsumerRenders=(window.__captureConsumerRenders??0)+1;',
    }],
  },
  {
    probe: 'capture-cost',
    file: 'packages/react/src/primitives/elementCopy.ts',
    edits: [
      { marker: 'export async function buildElementCopy(', replacement: 'async function buildElementCopyMeasured(' },
      {
        marker: 'const copy = slice(element, options, job, budget)',
        replacement: 'const sliceStarted = performance.now(); const copy = slice(element, options, job, budget); (window.__captureSlices ??= []).push(performance.now() - sliceStarted)',
      },
    ],
  },
  {
    probe: 'capture-cost',
    file: 'packages/react/src/primitives/surface/surfacePageSnapshot.ts',
    edits: [{ marker: 'export function snapshotPageContent(', replacement: 'function snapshotPageContentMeasured(' }],
  },
  {
    probe: 'capture-cost',
    file: 'packages/react/src/primitives/surface/copyCounterBalance.ts',
    edits: [{ marker: 'export function copyCounterSteps(', replacement: 'function copyCounterStepsMeasured(' }],
  },
  {
    probe: 'sharpness',
    file: 'packages/react/src/primitives/surface/surfaceRasterAlignment.ts',
    edits: [{
      marker: 'prepare(input:SurfaceRasterInput):(()=>void)|null {',
      replacement: 'prepare(input:SurfaceRasterInput):(()=>void)|null { return null;',
    }],
  },
]
