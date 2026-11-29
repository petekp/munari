// SurfaceCanvas diagnostics — the development messages for a reserved style
// field, an invalid `quality`, and renderer tone mapping.
//
// The law: production pages never print these, so their text loads through
// `import()` only once `isDevelopmentRuntime()` is true. Inline, the three
// messages cost the surface entry 148 B gzip on m2, and with `quality` added
// that entry measured 62 B over its budget on CI (2026-11-28). This module has no
// runtime imports, so loading it pulls in nothing else.
//
// Ownership: SurfaceCanvas decides when a message applies; this module only
// prints it.
import type { SurfaceCanvasId } from './surfaceHostRegistry'

function canvasTag(id: SurfaceCanvasId | undefined): string {
  return `<SurfaceCanvas${id ? ` id="${id}"` : ''}>`
}

export function reportReservedStyle(id: SurfaceCanvasId | undefined, field: string): void {
  console.error(
    `[munari] ${canvasTag(id)} reserves style.${field}. ` +
      'Several Surfaces composite in one Canvas, so a Canvas-level ' +
      'visibility change cannot describe one of them — use the Surface\'s ' +
      'own presentation instead.',
  )
}

export function reportInvalidQuality(id: SurfaceCanvasId | undefined, quality: string): void {
  console.error(
    `[munari] ${canvasTag(id)} quality=${quality} has a renderScale outside (0, 1]. ` +
      'The canvas draws at the high level.',
  )
}

export function reportToneMapping(): void {
  console.error(
    '[munari] <SurfaceCanvas> renderer tone mapping is on, which shifts every HTML pixel. ' +
      'Leave renderer.toneMapping at NoToneMapping and tone-map 3D materials instead: ' +
      'material.outputNode = toneMapping(mode, exposure, output).',
  )
}
