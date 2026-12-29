// Prebuilt draw — a draw into render targets, whose pipelines are built
// before a frame needs them.
//
// The law: SurfaceCanvas holds a draw to the screen until its pipelines are
// built, and never a draw into a target (decisions.md #81). A frame that
// draws a cold one waits for three's blocking build. Optics' first take
// stopped Safari for 330 ms that way, and the Gallery's first crossing spent
// 254 ms there on its ink passes (m5, 2026-12-29).
//
// Ownership: this file starts the build, on mount and again for a new
// renderer or a new `draw`. The caller decides what shows until it ends, and
// whether the loading cover waits for it. Safari builds one pipeline at a
// time, so a cover that waits stays up for the whole build. It stayed about
// 1 s longer for the Gallery's (m5, 2026-12-29), which does not hold it.

import { useEffect, useState } from 'react'
import { useThree } from '@react-three/fiber'
import type { WebGPURenderer } from 'three/webgpu'
import { prebuildPipelines } from '@petepetrash/munari/advanced'

/**
 * True once the pipelines `draw` needs are built. The build starts when
 * `ready` is true. `draw` runs once without drawing, so it must be safe to
 * repeat, and must not draw to the screen. A failed build also ends in true:
 * the first real draw then builds the rest.
 *
 * A `draw` that renders the scene is ready once the scene has loaded. A mesh
 * that arrives later, or a finish whose environment is not baked yet, has
 * other pipelines than the ones built without it.
 */
export function usePrebuiltDraw(renderer: WebGPURenderer, draw: () => void, ready = true): boolean {
  const invalidate = useThree((state) => state.invalidate)
  const [builtDraw, setBuiltDraw] = useState<(() => void) | null>(null)
  const built = builtDraw === draw
  const start = ready && !built
  useEffect(() => {
    if (!start) return
    let current = true
    const settled = () => {
      if (!current) return
      setBuiltDraw(() => draw)
      invalidate()
    }
    void prebuildPipelines(renderer, draw).then(settled, settled)
    return () => {
      current = false
    }
  }, [renderer, draw, start, invalidate])
  return built
}
