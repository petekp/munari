// Idle-render source patches — the markers the probe's Vite plugin replaces so the frame loop mode and
// timestamp queries come from page globals. sourcePatches.test.ts checks each one against its file.
// The helpers sit in the file's prefix so every edit is a marker replacement.
const lightRenderer = {
  marker: 'new WebGPURenderer(',
  replacement: 'new IdleRenderTrackedRenderer(',
}

const lightPrefix = `
const IdleRenderTrackedRenderer = class extends WebGPURenderer {
  constructor(parameters) {
    super({ ...parameters, trackTimestamp: globalThis.__idleRenderTimestamps === true })
    ;(globalThis.__idleRenderers ??= []).push(this)
  }
}
`

const frameloopPrefix = `
function idleRenderFrameloop(authored: CanvasProps["frameloop"]): NonNullable<CanvasProps["frameloop"]> {
  const mode = (globalThis as { __idleRenderMode?: string }).__idleRenderMode
  if (mode === "all-demand") return "demand"
  if (mode === "all-always") return "always"
  if (mode === "default-always") return authored ?? "always"
  return authored ?? "demand"
}
`

export const sourcePatches = [
  {
    // frame mode prices the shared placement loop: `placement=once` stops it after its first read.
    probe: 'idle-render',
    file: 'packages/react/src/primitives/surface/surfacePlacement.ts',
    edits: [{
      marker: '  if (watches.size > 0 && frame === null) frame = requestAnimationFrame(sample)\n',
      replacement: "  if (watches.size > 0 && frame === null && (globalThis as { __idleRenderPlacement?: string | null }).__idleRenderPlacement !== 'once') frame = requestAnimationFrame(sample)\n",
    }],
  },
  {
    // grid mode loads each page with and without the page slot's device-grid hook.
    probe: 'idle-render',
    file: 'packages/react/src/primitives/surface/surfacePageSlotDeviceGrid.ts',
    edits: [{
      marker: '    if (!slot) return\n',
      replacement: "    if (!slot || (globalThis as { __idleRenderGrid?: string | null }).__idleRenderGrid === 'off') return\n",
    }, {
      // logo mode times each read of the slot's ancestors.
      marker: '      const { offset, moving } = readDeviceGrid(slot, readSurfaceDevicePixelRatio())\n',
      replacement: "      const readStart = performance.now()\n      const { offset, moving } = readDeviceGrid(slot, readSurfaceDevicePixelRatio())\n      const reads = ((globalThis as { __idleGridReads?: { calls: number; ms: number } }).__idleGridReads ??= { calls: 0, ms: 0 })\n      reads.calls++\n      reads.ms += performance.now() - readStart\n",
    }, {
      // logo mode turns off the sharing of ancestor reads within a pass (`__idleGridShared`).
      marker: 'const known = passTerms?.get(element)',
      replacement: "const known = (globalThis as { __idleGridShared?: string }).__idleGridShared === 'off' ? undefined : passTerms?.get(element)",
    }],
  },
  {
    // logo mode loads the scene view with the logo writing its ancestor styles while the scene presents, as before it skipped them.
    probe: 'idle-render',
    file: 'apps/lab/src/scenes/logo/Logo.tsx',
    edits: [{
      marker: "if (presentedRef.current !== 'scene') writeSample(sample)",
      replacement: "if (presentedRef.current !== 'scene' || (globalThis as { __idleLogoWrites?: string }).__idleLogoWrites === 'always') writeSample(sample)",
    }],
  },
  {
    // The Light scene draws with its own WebGPURenderers, not a SurfaceCanvas.
    probe: 'idle-render',
    file: 'apps/lab/src/scenes/light/lightHeadlineTreatments.ts',
    prefix: lightPrefix,
    edits: [lightRenderer],
  },
  {
    probe: 'idle-render',
    file: 'apps/lab/src/scenes/light/LightLamp.tsx',
    prefix: lightPrefix,
    edits: [{ ...lightRenderer, count: 2 }],
  },
  {
    probe: 'idle-render',
    file: 'packages/react/src/primitives/surface/surfaceRendererFactory.ts',
    edits: [{
      marker: 'const renderer = new WebGPURenderer(options)',
      replacement: 'const renderer = new WebGPURenderer({ ...options, trackTimestamp: (globalThis as { __idleRenderTimestamps?: boolean }).__idleRenderTimestamps === true }); ((globalThis as { __idleRenderers?: WebGPURenderer[] }).__idleRenderers ??= []).push(renderer)',
    }],
  },
  {
    probe: 'idle-render',
    file: 'packages/react/src/primitives/surface/SurfaceCanvas.tsx',
    prefix: frameloopPrefix,
    edits: [
      { marker: "\n  frameloop = 'demand',\n", replacement: '\n  frameloop: authoredFrameloop,\n' },
      {
        marker: '}: SurfaceCanvasProps) {\n',
        replacement: '}: SurfaceCanvasProps) {\n  const frameloop = idleRenderFrameloop(authoredFrameloop)\n',
      },
    ],
  },
]
