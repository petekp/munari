// Material sample — one Surface wearing a finish, bent into a shape, that can
// turn toward the pointer. A finger holds it for the length of a press, and a
// swipe that scrolls the page lets go of it.
//
// The law: the page's box never moves. A turn or a lift is the Surface's pose,
// so the names around it stay put and the browser lays nothing out. The mesh
// is bent once for each size and kept, so a frame that only moves the light
// costs no geometry. A shaped sample stays on the page until its bend is ready,
// so it never shows flat in the scene.
//
// Ownership: `@petepetrash/munari/gpu` draws. materialsBends.ts works out the
// bends ahead. The table owns the sizes, the shapes and the light.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import {
  Surface,
  followPress,
  requestGpuFrame,
  type FollowedPress,
  type GpuGeometry,
  type SurfaceEdgeLight,
  type SurfaceFinish,
  type SurfaceFrameContext,
  type SurfaceShadowOptions,
} from '@petepetrash/munari/gpu'
import { useLatest } from '../../lib/useLatest'
import { useReducedMotion } from '../../lib/useReducedMotion'
import { bendAhead, placeOn, type Bend } from './materialsBends'
import { moveLamp } from './materialsLamp'
import type { SampleShape } from './materialsMeshLaw'

// Long enough to read as weight, short enough to follow a hand. By eye.
const FOLLOW_MS = 110
const SETTLED = 1e-3

interface TiltState {
  turn: [number, number]
  lift: number
  aim: { turn: readonly [number, number]; lift: number }
}

export interface SampleTilt {
  readonly bind: {
    readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void
    readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void
    readonly onPointerLeave: (event: PointerEvent<HTMLElement>) => void
  }
  /** Moves toward the pointer by one frame. Answers whether it is still moving. */
  readonly step: (dtMs: number) => boolean
  readonly state: { readonly current: TiltState }
}

const REST = { turn: [0, 0], lift: 0 } as const

/** How far a point is from the middle of a side: -1 at its start, 1 at its end. A held finger can be past either. */
const alongSide = (at: number, start: number, length: number) => Math.min(1, Math.max(-1, (2 * (at - start)) / length - 1))

/** A turn of up to `most` radians toward the pointer, and a `lift` in px, while a mouse is over an element or a finger holds it. */
export function useSampleTilt(canvasId: string, most: number, lift: number): SampleTilt {
  const state = useRef<TiltState>({ turn: [0, 0], lift: 0, aim: REST })
  const still = useLatest(useReducedMotion())
  const press = useRef<FollowedPress | null>(null)
  useEffect(() => () => press.current?.cancel(), [])
  return useMemo(() => {
    const aim = (next: TiltState['aim']) => {
      state.current.aim = next
      requestGpuFrame(canvasId)
    }
    const turnToward = (element: HTMLElement, { clientX, clientY }: { readonly clientX: number; readonly clientY: number }) => {
      const box = element.getBoundingClientRect()
      aim({ turn: [most * alongSide(clientY, box.top, box.height), most * alongSide(clientX, box.left, box.width)], lift })
    }
    return {
      state,
      bind: {
        onPointerDown: (event) => {
          if (still.current || event.pointerType !== 'touch' || !event.isPrimary) return
          const element = event.currentTarget
          const hold = (at: { readonly clientX: number; readonly clientY: number }) => {
            turnToward(element, at)
            moveLamp({ x: at.clientX, y: at.clientY })
          }
          hold(event)
          press.current = followPress(event.nativeEvent, {
            move: hold,
            end: () => {
              aim(REST)
              moveLamp(null)
            },
          })
        },
        onPointerMove: (event) => {
          if (still.current || event.pointerType === 'touch') return
          turnToward(event.currentTarget, event)
        },
        onPointerLeave: (event) => {
          if (event.pointerType !== 'touch') aim(REST)
        },
      },
      step: (dtMs) => {
        const now = state.current
        const share = 1 - Math.exp(-dtMs / FOLLOW_MS)
        const [toX, toY] = now.aim.turn
        now.turn[0] += (toX - now.turn[0]) * share
        now.turn[1] += (toY - now.turn[1]) * share
        now.lift += (now.aim.lift - now.lift) * share
        const moving = Math.abs(toX - now.turn[0]) > SETTLED || Math.abs(toY - now.turn[1]) > SETTLED || Math.abs(now.aim.lift - now.lift) > 0.05
        if (!moving) {
          now.turn = [toX, toY]
          now.lift = now.aim.lift
        }
        return moving
      },
    }
  }, [canvasId, lift, most, still])
}

export interface SampleProps {
  readonly canvasId: string
  /** Whether the canvas has started. A shape is worked out only after that. */
  readonly isCanvasReady?: boolean
  readonly finish?: SurfaceFinish
  readonly shape?: SampleShape
  readonly tilt?: SampleTilt
  /** How far the sample stands off the page at rest, in px. */
  readonly rise?: number
  readonly shadow?: SurfaceShadowOptions
  readonly edgeLight?: SurfaceEdgeLight
  readonly renderOrder?: number
  readonly className: string
  readonly style?: CSSProperties
  readonly children?: ReactNode
}

/** The bend of a shape for an element's own box, once it is worked out. A new size keeps the last one meanwhile. */
function useBend(canvasId: string, shape: SampleShape | undefined, isCanvasReady: boolean) {
  const box = useRef<HTMLDivElement>(null)
  const [bend, setBend] = useState<Bend | null>(null)
  useLayoutEffect(() => {
    const element = box.current
    if (!shape || !isCanvasReady || !element) return
    let cancel = () => {}
    const observer = new ResizeObserver(() => {
      const { offsetWidth: width, offsetHeight: height } = element
      if (width === 0 || height === 0) return
      cancel()
      cancel = bendAhead(shape, width, height, setBend)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      cancel()
    }
  }, [isCanvasReady, shape])
  useLayoutEffect(() => {
    if (bend) requestGpuFrame(canvasId)
  }, [bend, canvasId])
  return { box, bend: bend?.shape === shape ? bend : null }
}

export function Sample({ canvasId, isCanvasReady = false, finish, shape, tilt, rise = 0, shadow, edgeLight, renderOrder, className, style, children }: SampleProps) {
  const { box, bend } = useBend(canvasId, shape, isCanvasReady)
  const bent = useRef<{ geometry: GpuGeometry; bend: Bend; width: number; height: number } | null>(null)
  const onFrame = useCallback((ctx: SurfaceFrameContext) => {
    const [width, height] = ctx.size
    const last = bent.current
    const isBent = last?.geometry === ctx.geometry && last.bend === bend && last.width === width && last.height === height
    if (bend && !isBent) {
      ctx.deform(placeOn(bend, width, height))
      bent.current = { geometry: ctx.geometry, bend, width, height }
    }
    if (!tilt) {
      if (rise !== 0) ctx.setPose({ ...ctx.basePose, z: rise })
      return false
    }
    const moving = tilt.step(ctx.dtMs)
    const { turn, lift } = tilt.state.current
    ctx.setPose({ ...ctx.basePose, rx: turn[0], ry: turn[1], z: rise + lift })
    return moving
  }, [bend, rise, tilt])
  return (
    <Surface
      canvasId={canvasId}
      inScene={!shape || bend !== null}
      finish={finish}
      segments={shape?.segments}
      shadow={shadow}
      edgeLight={edgeLight}
      renderOrder={renderOrder}
      pointerEvents="none"
      onFrame={shape || tilt || rise !== 0 ? onFrame : undefined}
    >
      <div ref={box} className={className} style={style}>{children}</div>
    </Surface>
  )
}

/**
 * A piece of glass whose finish is worked out from its own width, because a
 * finish counts its bevel and its thickness in px.
 */
export function Glass({ finishAt, frameClassName, ...sample }: Omit<SampleProps, 'finish'> & { readonly finishAt: (width: number) => SurfaceFinish; readonly frameClassName: string }) {
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = frame.current
    if (!element) return
    const observer = new ResizeObserver(() => setWidth(element.offsetWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const finish = useMemo(() => finishAt(width), [finishAt, width])
  return (
    <div ref={frame} className={frameClassName}>
      <Sample {...sample} finish={finish} />
    </div>
  )
}
