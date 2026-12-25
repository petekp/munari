// Performance probe source patches — the exact text the probe's Vite plugins replace in package and lab source.
// Each patch adds measurement code to a served module and leaves the file on disk unchanged.
// sourcePatches.test.ts checks every marker against the file it targets, and the plugins apply
// this declaration at serve time, so the test and a run cannot disagree about a marker.
// The markers match the current source. A baseline ref or directory whose source lacks one
// stops the run at that marker.
// Owners: observer.mjs applies diagnosticsPatches and observerPatches, gpu-diagnostics.mjs
// applies gpuPatches, and raster-flush-diagnostic.mjs applies fullCacheFlushPatches.

import { diagnosticsPatches } from './patches/diagnosticsPatches.mjs'
import { observerCapturePatches } from './patches/observerCapturePatches.mjs'
import { observerSurfacePatches } from './patches/observerSurfacePatches.mjs'
import { probe, never, fullCacheDrawObservation } from './patches/patchHelpers.mjs'

export { diagnosticsPatches }
export const observerPatches = [...observerCapturePatches, ...observerSurfacePatches]

// ── GPU queue diagnostics ───────────────────────────────────────────

export const gpuPatches = [
  {
    probe,
    file: 'packages/react/src/primitives/surface/surfaceSourceRuntime.ts',
    edits: [
      {
        marker: 'texture.onUpdate = () => {',
        replacement: `texture.onUpdate = () => {
    window.__munariGpuDiagnostics.onUpload(source.canvas, {sourceId:source.sourceId,read:pendingUploadPaint?.read??-1,generation:pendingUploadPaint?.frame.generation??-1,version:texture?.version,width:source.canvas.width,height:source.canvas.height});`,
      },
    ],
  },
]

// ── raster flush diagnostic ─────────────────────────────────────────
// Its marker is the full-cache draw observation that observerPatches adds, so the
// patch lists that edit first. At run time the observer plugin has already applied
// it, and `never` skips it here; the test applies every edit, so it finds the marker.

export const fullCacheFlushPatches = [
  {
    probe,
    file: 'packages/react/src/snapdomInputRegions.ts',
    edits: [
      { ...fullCacheDrawObservation, when: never },
      {
        marker: "window.__munariPerf.record('captureStage',{...window.__munariPerf.identityFor(root),stage:'fullCacheDrawSync',ms:performance.now()-started}) }",
        replacement: `window.__munariPerf.record('captureStage',{...window.__munariPerf.identityFor(root),stage:'fullCacheDrawSync',ms:performance.now()-started}) }
      if (context.getContextAttributes().willReadFrequently === true) {
        const diagnosticFlushStarted=performance.now()
        const diagnosticPixels=context.getImageData(0,0,canvas.width,canvas.height)
        const diagnosticFlushMs=performance.now()-diagnosticFlushStarted
        window.__munariPerf.record('captureStage',{...window.__munariPerf.identityFor(root),stage:'diagnosticFlushReadbackSync',ms:diagnosticFlushMs,bytes:diagnosticPixels.data.byteLength,width:canvas.width,height:canvas.height})
      }`,
      },
    ],
  },
]

export const sourcePatches = [...diagnosticsPatches, ...observerPatches, ...gpuPatches, ...fullCacheFlushPatches]
