// Raster flush diagnostic — an extra CPU readback before source composition.
// It moves queued paint work; it does not remove it. The 2026-10-14 Controls
// probe moved 154.7 ms into readback while preserving all four screenshots
// (docs/performance-diagnosis.md). This plugin owns only the served experiment.
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { fullCacheFlushPatches } from './sourcePatches.mjs'

export function fullCacheFlushDiagnostic() {
  const patches = sourcePatchPlugin('munari-full-cache-flush-diagnostic', fullCacheFlushPatches)
  return {
    ...patches,
    transform(source, id) {
      if (new URLSearchParams(id.split('?')[1] ?? '').has('raw')) return null
      return patches.transform(source, id)
    },
  }
}
