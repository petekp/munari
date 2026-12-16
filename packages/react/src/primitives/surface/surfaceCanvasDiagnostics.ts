// SurfaceCanvas diagnostics — the development messages for a reserved style
// field, an invalid `quality`, renderer tone mapping, and presentations no
// screen draw closed.
//
// The law: production pages never print these, so their text loads through
// `import()` only once `isDevelopmentRuntime()` is true. Inline, the first
// three messages cost the surface entry 148 B gzip on m2, and with `quality`
// added that entry measured 62 B over its budget on CI (2026-11-28). This
// module has no runtime imports, so loading it pulls in nothing else.
//
// A Surface drawn into a render target presents only when the screen draw
// that carries the target's pixels closes it with useSurfaceOutput
// (docs/compositor-output.md). Each frame starts by dropping what the last one
// left open, silently, because a post-processed frame's last draw is known
// only as it runs. Glass drew its wall into a render target that its
// compositor sampled but never closed: 166 of 167 frames dropped the wall's
// presentation, and the room revealed only at its late notice, 4.1 s after
// the stage's code, with nothing printed (m2, 2026-12-13).
//
// Ownership: SurfaceCanvas and its bridge decide when a message applies, and
// this module prints it. The bridge reports each frame's dropped count, and
// the dropped-tail watch decides when a run of drops warrants its message.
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

export function reportReleasedTextureInUse(): void {
  console.warn(
    '[munari] A texture released to a <SurfaceCanvas> is still a scene\'s environment or background, or a material in a drawn scene samples it. ' +
      'It stays in GPU memory until nothing shows it.',
  )
}

// Above the longest run measured in healthy scenes, 0 frames across 11
// three.js lab scenes and about 4,800 frames, with room for an occasional
// frame whose compositor draw is skipped. Glass without useSurfaceOutput ran
// 363 frames before its demand canvas went idle (m2, 2026-12-13), so a time
// limit, which a demand canvas can stop short of, would miss it.
const DROPPED_TAIL_RUN_FRAMES = 10

/** Returns the per-frame report of how many presentations this frame's start dropped. */
export function createDroppedTailWatch(warn: (message: string) => void = console.warn): (dropped: number) => void {
  let run = 0
  let warned = false
  return (dropped) => {
    if (warned) return
    run = dropped === 0 ? 0 : run + 1
    if (run < DROPPED_TAIL_RUN_FRAMES) return
    warned = true
    warn(
      `[munari] ${DROPPED_TAIL_RUN_FRAMES} frames in a row each dropped ${dropped} Surface presentation${dropped === 1 ? '' : 's'} drawn into a render target, ` +
        'because no screen draw closed them. Those Surfaces never present. ' +
        'Attach useSurfaceOutput([target]) from @petepetrash/munari/advanced to the mesh whose screen draw shows that target.',
    )
  }
}
