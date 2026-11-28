// Finish card — retained HTML on a WebGPU Surface that wears a compiled
// finish, optionally tilting toward the pointer via analytic springs.
//
// The law: the HTML owns text, focus, form state and input; the finish owns
// shading only, so the pointer maps through the posed quad (`ctx.pose`) and
// turns the compiled finish's normals with the same rotation (`FinishDemoStage`).
// The content root paints `var(--munari-body)`, which Munari sets to the
// finish's color on the page copy and to transparent in the capture.
//
// Ownership: `@petepetrash/munari/gpu` owns the finish pipeline and host; this
// module owns the card's markup and pointer tilt behavior.

import { useCallback, useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react'
import {
  Surface,
  requestGpuFrame,
  type SurfaceFinish,
  type SurfaceFrameContext,
} from '@petepetrash/munari/gpu'
import { createPointerTiltBehavior } from '../../behaviors/compose'
import { SPRING_SNAPPY } from '../../behaviors/spring'
import type { CardTilt, FinishId } from './materialFinishesTuning'

// Six degrees moves a 340 px card's edge about 18 px in depth, enough to
// sweep a coat's highlight across it without hiding the far edge's text.
const MAX_TILT_RAD = (6 * Math.PI) / 180
const TILT_REACH_PX = 420
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

export interface PagePointer {
  /** Client CSS px, or null while the pointer is off the page. */
  position: { x: number; y: number } | null
}

export const pagePointer: PagePointer = { position: null }

/** Track the pointer for tilting cards and wake the demand canvas on move. */
export function usePointerTracker(canvasId: string, active: boolean): void {
  useEffect(() => {
    if (!active) {
      pagePointer.position = null
      requestGpuFrame(canvasId)
      return
    }
    const reduced = window.matchMedia?.(REDUCED_MOTION)
    const place = (position: PagePointer['position']) => {
      pagePointer.position = reduced?.matches ? null : position
      requestGpuFrame(canvasId)
    }
    const move = (event: globalThis.PointerEvent) => place({ x: event.clientX, y: event.clientY })
    const leave = () => place(null)
    window.addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    reduced?.addEventListener('change', leave)
    return () => {
      window.removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', leave)
      reduced?.removeEventListener('change', leave)
      pagePointer.position = null
    }
  }, [canvasId, active])
}

export interface FinishCardProps {
  readonly canvasId: string
  readonly inScene: boolean
  readonly finish: SurfaceFinish
  readonly finishId?: FinishId
  readonly refreshKey?: unknown
  readonly tilt: CardTilt
  readonly className?: string
  readonly style?: CSSProperties
  readonly children: ReactNode
}

export function FinishCard({
  canvasId,
  inScene,
  finish,
  finishId,
  refreshKey,
  tilt,
  className = '',
  style,
  children,
}: FinishCardProps) {
  const place = inScene ? 'mf-card--scene' : 'mf-card--page'
  const tiltBehavior = useMemo(() => createPointerTiltBehavior(MAX_TILT_RAD, SPRING_SNAPPY), [])
  const tiltsRef = useRef(tilt === 'pointer')
  tiltsRef.current = tilt === 'pointer'

  useEffect(() => {
    if (tilt !== 'pointer') {
      tiltBehavior.reset()
      requestGpuFrame(canvasId)
    }
  }, [tilt, tiltBehavior, canvasId])

  const onFrame = useCallback(
    (ctx: SurfaceFrameContext) => {
      const ptr = tiltsRef.current ? pagePointer.position : null
      if (ptr && ctx.pageRect) {
        const cx = ctx.pageRect.left + ctx.pageRect.width / 2
        const cy = ctx.pageRect.top + ctx.pageRect.height / 2
        const nx = Math.max(-1, Math.min(1, (ptr.x - cx) / TILT_REACH_PX))
        const ny = Math.max(-1, Math.min(1, (cy - ptr.y) / TILT_REACH_PX))
        tiltBehavior.setPointer(nx, ny)
      } else {
        tiltBehavior.reset()
      }
      return tiltBehavior.behavior(ctx)
    },
    [tiltBehavior],
  )

  return (
    <Surface canvasId={canvasId} inScene={inScene} finish={finish} refreshKey={refreshKey ?? finishId} onFrame={onFrame}>
      <div className={`mf-card ${place} ${className}`.trim()} data-finish={finishId} style={style}>
        {children}
      </div>
    </Surface>
  )
}
