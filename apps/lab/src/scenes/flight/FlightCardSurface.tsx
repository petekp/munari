// Flight card surface wrapper — binds each task card to `@petepetrash/munari/gpu`.
//
// Each card stays mounted in one `<Surface exclusive target={...}>` so landing
// and lifting never remount DOM or lose input state. Frame physics and aero
// uniforms advance in `stepFlightFrame` while `FlightApp` owns board state.
//
// Ownership: `CardSurface` and the board lighting/shadow constants live here;
// `Flight.tsx` owns board CRUD, drag gestures, and layout.

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Surface,
  getCanvasViewport,
  type PageTarget,
  type SurfaceFrameContext,
  type SurfacePresentation,
  type SurfaceStatus,
  useSurfaceDevicePixelRatio,
} from '@petepetrash/munari/gpu'
import { closestFrom } from '../../lib/dom'
import { CardBody, type Card, type CardBodyProps, type ColId } from './FlightCardBody'
import { flightCardAeroManifest, type FlightCardAeroUniforms } from './flightCard.material.gen'
import { LIFT_Z, stepFlightFrame, type Flight } from './flightDriver'
import { densitySupply } from './flightDensityLaw'
import { type Quat, type Vec3 } from './flightMath'
import { type AeroFollow } from './flightPhysicsLaw'

export const CANVAS_ID = 'flight'
const FLIGHT_SHADOW = { opacity: 0.24, blur: 12, elevationScale: 0.35, fadeCssShadow: true } as const
// Distant top-left key matching flightCard.material shade `L = (-0.45, 0.62, 0.65)`.
export const FLIGHT_LIGHTING = { key: { x: -440, y: -1200, z: 3600 } } as const

export interface CardSurfaceProps {
  readonly card: Card
  readonly column: ColId
  readonly position: number
  readonly counts: Record<ColId, number>
  readonly target: PageTarget
  /** Every airborne card's flight, by card id. */
  readonly flights: ReadonlyMap<string, Flight>
  readonly isFlying: boolean
  /** The hand touched this card last of the airborne cards; automation reads it as `window.__flight`. */
  readonly isTop: boolean
  readonly dragging: boolean
  readonly inScene: boolean
  /** The card flies at cruise altitude, where its texture uses altitude density (flightDensityLaw.ts). */
  readonly atAltitude: boolean
  readonly slotRect: (id: string) => DOMRect | null
  readonly scrollTop: () => number
  readonly onChange: (patch: Partial<Card>) => void
  readonly onGrab: (e: React.PointerEvent<HTMLDivElement>) => void
  readonly onDelete: (e?: React.PointerEvent<HTMLButtonElement>) => void
  readonly onMove: (col: ColId, position: number) => void
  readonly onOpenMove: CardBodyProps['onOpenMove']
  readonly onRegrab: (id: string, localX: number, localY: number, pointerId: number) => void
  /** Any press on an airborne card, a control included, puts it on top of the stack. */
  readonly onBringForward: (id: string) => void
  readonly onAltitude: (id: string, hi: boolean) => void
  readonly onLanded: (id: string) => void
  readonly onCrumpled: (id: string) => void
  /** Runs after each frame that moved the flying card. */
  readonly onStep: (flight: Flight) => void
  readonly onPresentationChange: (id: string, next: SurfacePresentation) => void
  /** The scene refused the flying card, so its flight cannot go on there. */
  readonly onRefused: (id: string) => void
}

export function CardSurface({
  card,
  column,
  position,
  counts,
  target,
  flights,
  isFlying,
  isTop,
  dragging,
  inScene,
  atAltitude,
  slotRect,
  scrollTop,
  onChange,
  onGrab,
  onDelete,
  onMove,
  onOpenMove,
  onRegrab,
  onBringForward,
  onAltitude,
  onLanded,
  onCrumpled,
  onStep,
  onPresentationChange,
  onRefused,
}: CardSurfaceProps) {
  const chromeRef = useRef<SurfaceFrameContext['chrome'] | null>(null)
  const cardRef = useRef<{ position: Vec3; quaternion: Quat } | null>(null)
  const wadSeed = useMemo(() => Math.random() * 10, [])
  const aeroSmRef = useRef<AeroFollow>({ amt: 0, dirX: 1, dirY: 0 })
  const ownedLastFrame = useRef(false)
  const dpr = useSurfaceDevicePixelRatio()
  // The camera distance follows the canvas height, so a resize changes the
  // altitude density; a stale density keeps a resting card off the pixel grid.
  const [cameraZ, setCameraZ] = useState(() => getCanvasViewport(CANVAS_ID)?.cameraZ ?? null)
  const density = cameraZ === null ? dpr : densitySupply(atAltitude, dpr, cameraZ, LIFT_Z)

  const id = card.id
  useLayoutEffect(() => {
    if (!isTop) return
    window.__flight = { flight: { get current() { return flights.get(id) ?? null } }, flights, cardRef, chromeRef }
    return () => {
      delete window.__flight
    }
  }, [flights, id, isTop])

  const altitude = useCallback((hi: boolean) => onAltitude(id, hi), [onAltitude, id])
  const landed = useCallback(() => onLanded(id), [onLanded, id])
  const crumpled = useCallback(() => onCrumpled(id), [onCrumpled, id])
  const presentationChange = useCallback((next: SurfacePresentation) => onPresentationChange(id, next), [onPresentationChange, id])
  const statusChange = useCallback((status: SurfaceStatus) => {
    if (!status.supported) onRefused(id)
  }, [onRefused, id])

  const handleFrame = useCallback(
    (ctx: SurfaceFrameContext<FlightCardAeroUniforms>) => {
      chromeRef.current = ctx.chrome
      const active = flights.get(id)
      if (!active) return false
      const densityIsStale = ctx.viewport.cameraZ !== cameraZ
      if (densityIsStale) setCameraZ(ctx.viewport.cameraZ)
      const more = stepFlightFrame({
        ctx,
        flight: active,
        density,
        wadSeed,
        aeroSm: aeroSmRef.current,
        ownedLastFrame,
        cardRef,
        slotRect,
        scrollTop,
        onAltitude: altitude,
        onCrumpled: crumpled,
        onLanded: landed,
      })
      onStep(active)
      return more || densityIsStale
    },
    [flights, id, cameraZ, density, wadSeed, slotRect, scrollTop, altitude, crumpled, landed, onStep],
  )

  const handleGrabAirborne = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const active = flights.get(id)
      if (!active) return
      onBringForward(id)
      if (e.button !== 0 || closestFrom(e.target, '[data-nodrag]')) return
      const r = e.currentTarget.getBoundingClientRect()
      onRegrab(id, e.clientX - r.left - active.w / 2, -(e.clientY - r.top - active.h / 2), e.pointerId)
    },
    [flights, id, onRegrab, onBringForward],
  )

  return (
    <Surface<FlightCardAeroUniforms>
      canvasId={CANVAS_ID}
      exclusive
      target={target}
      placement="manual"
      inScene={inScene}
      segments={[20, 14]}
      resolution={isFlying ? density : 'auto'}
      material={flightCardAeroManifest}
      shadow={FLIGHT_SHADOW}
      onFrame={handleFrame}
      onPresentationChange={isFlying ? presentationChange : undefined}
      onStatusChange={isFlying ? statusChange : undefined}
    >
      <CardBody
        card={card}
        dragging={dragging}
        column={column}
        position={position}
        counts={counts}
        onOpenMove={onOpenMove}
        onMove={onMove}
        onChange={onChange}
        onGrab={isFlying ? handleGrabAirborne : onGrab}
        onDelete={onDelete}
      />
    </Surface>
  )
}
