// API-contract source patches — the markers the capture-cost and sharpness probes replace in the package source.
// sourcePatches.test.ts checks each one against its file.

// Times each call of a copy function, under the name its callers use.
const measured = (name, kind) => `export function ${name}(...args: Parameters<typeof ${name}Measured>) {
  const started = performance.now()
  try { return ${name}Measured(...args) } finally {
    (window.__captureCost ??= []).push({ kind: '${kind}', ms: performance.now() - started, nodes: args[0].querySelectorAll('*').length + 1 })
  }
}
function ${name}Measured(`

// An element copy builds in slices across frames. What blocks a frame is one slice, so its cost is its longest slice.
const measuredElementCopy = `export async function buildElementCopy(...args: Parameters<typeof buildElementCopyMeasured>) {
  const slices = (window.__captureSlices = [])
  try { return await buildElementCopyMeasured(...args) } finally {
    (window.__captureCost ??= []).push({ kind: 'copy', ms: Math.max(0, ...slices), slices: slices.length, nodes: args[0].querySelectorAll('*').length + 1 })
  }
}
async function buildElementCopyMeasured(`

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
      { marker: 'export async function buildElementCopy(', replacement: measuredElementCopy },
      {
        marker: 'const copy = slice(element, options, job, budget)',
        replacement: 'const sliceStarted = performance.now(); const copy = slice(element, options, job, budget); (window.__captureSlices ??= []).push(performance.now() - sliceStarted)',
      },
    ],
  },
  {
    probe: 'capture-cost',
    file: 'packages/react/src/primitives/surface/surfacePageSnapshot.ts',
    edits: [{ marker: 'export function snapshotPageContent(', replacement: measured('snapshotPageContent', 'snapshot') }],
  },
  {
    probe: 'capture-cost',
    file: 'packages/react/src/primitives/surface/copyCounterBalance.ts',
    // The counter read follows each copy the capture root holds, in the same task, so it adds to that copy's block.
    edits: [{ marker: 'export function copyCounterSteps(', replacement: measured('copyCounterSteps', 'counters') }],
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
