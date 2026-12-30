// Tear-off planner — a day planner you close by tearing off the page.
//
// Two live `@petepetrash/munari/gpu` Surfaces share one canvas (today on top,
// tomorrow beneath) plus a contentless drop-shadow manifest for the falling page.
// Pulling the bottom corner curls today's sheet by `tearPlannerFoldLaw`; pulling
// past the perforation tears along `tearFront` and lets it fall off the pad.
//
// Ownership: `@petepetrash/munari/gpu` owns WebGPU capture, pointer input to
// the sheets' content, and demand ticks; `tearPlannerMotion` owns curl/tear/fall
// physics; this file owns task state, DOM slots, and the hand's gesture on the
// paper: hover, grab, drag and release, decided in the flat sheet's px.

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import {
  Surface,
  SurfaceCanvas,
  requestGpuFrame,
  useCaptureSupport,
  type SurfaceFrameContext,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import { safeSides } from '../../lib/safeSides'
import { useLatest } from '../../lib/useLatest'
import { foldPoint, tearSheetMeshSegments, type Fold } from './tearPlannerFoldLaw'
import { tearPlannerSheetManifest, type TearPlannerSheetUniforms } from './tearPlannerSheet.material.gen'
import { tearPlannerDropShadowManifest, type TearPlannerDropShadowUniforms } from './tearPlannerDropShadow.material.gen'
import { createSheetMotion, type SheetFall, type SheetMotion } from './tearPlannerMotion'
import { useSheetGesture } from './tearPlannerGesture'
import { PadBinding, PadReadout, isFalling, useSheetReading } from './TearPlannerReadout'
import { PAD_CITY, sheetFor } from './tearPlannerAlmanac'
import { EMPTY_SLOTS, SEED, carryInto, writeOnBlankLine, type Days, type Slots, type Task } from './tearPlannerTasks'
import { GrabZone, TearPlannerPage, sheetLayout, sheetSizeFor, type SheetSize } from './TearPlannerPage'
import { LOOK, LOOK_SEED, LookBinding, LookPage, LookSurround, feelOn, isPlaced, onControl, paperBeneath, placeSheet } from './TearPlannerLooks'
import './tearPlanner.css'

const CANVAS_ID = 'munari-tear-planner'
/** The canvas covers the whole stage, so a window too small for the pad scrolls the stage and the canvas together. */
const CANVAS_STYLE = { minHeight: '100%', minWidth: 'max-content' } as const
const FOV = 30
const UNDER_Z = -2
/** A torn sheet comes this far off the pad, in px, over its first moments. At once, it grew by 2% in one frame. */
const FREE_Z = 24
const FREE_Z_S = 0.15
/** The roll's shadow on the page beneath is gone before the torn edge has dropped 30 px and shows where it ends. */
const ROLL_SHADOW_FADE_S = 0.12
let taskSeq = 100

/**
 * The task a line holds after `text` is typed into it. A line emptied, or
 * left with only spaces, holds none: it shows no checkbox, so what is typed
 * next starts unticked.
 */
function retype(task: Task | null, text: string): Task | null {
  if (text.trim() === '') return null
  return task ? { ...task, text } : { id: `t${taskSeq++}`, text, done: false }
}

function writeSlot(slots: Slots, slot: number, change: (task: Task | null) => Task | null): Slots {
  return slots.map((task, i) => (i === slot ? change(task) : task))
}

function updateTask(days: Days, id: string, change: (task: Task) => Task | null) {
  return Object.fromEntries(
    Object.entries(days).map(([key, slots]) => [key, slots.map((task) => (task && task.id === id ? change(task) : task))]),
  )
}

/**
 * The sheet size the stage fits, or null before the stage is laid out. It
 * reads the scroller's border box, which keeps its size when a scrollbar
 * comes or goes, so a pad cannot switch itself back to another one.
 */
function useSheetSize(scrollerRef: RefObject<HTMLDivElement | null>): SheetSize | null {
  const [size, setSize] = useState<SheetSize | null>(null)
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const coarsePointer = matchMedia('(pointer: coarse)')
    const fit = () => {
      if (LOOK) {
        const next = placeSheet(LOOK, scroller.offsetWidth, scroller.offsetHeight)
        setSize((size) => (size && isPlaced(size) && size.width === next.width && size.height === next.height && size.left === next.left && size.top === next.top && size.fov === next.fov ? size : next))
        return
      }
      const { left, right } = safeSides()
      const next = sheetSizeFor(scroller.offsetWidth - left - right, scroller.offsetHeight, coarsePointer.matches)
      setSize((size) => (size?.width === next.width && size.height === next.height ? size : next))
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [scrollerRef])
  return size
}

/** The shadow the roll casts on the page beneath. It goes with a falling roll, so its crease stays under the sheet. */
function rollShadow(fold: Fold | null, fall: SheetFall | null): { over: [number, number, number, number]; strength: number } | null {
  if (!fold) return null
  if (!fall) return { over: [fold.nx, fold.ny, fold.s0, fold.r], strength: 1 }
  return {
    over: [fold.nx, fold.ny, fold.s0 + fall.x * fold.nx + fall.y * fold.ny, fold.r],
    strength: Math.max(0, 1 - fall.age / ROLL_SHADOW_FADE_S),
  }
}

function SheetSurface({
  index,
  size,
  canvasId,
  inScene,
  live,
  onPresentationChange,
  motion,
  children,
}: {
  readonly index: 0 | 1
  readonly size: SheetSize
  readonly canvasId: string
  readonly inScene: boolean
  /** The sheet a visitor works on. The other one is covered or falling, and takes no pointer input. */
  readonly live: boolean
  readonly onPresentationChange: (index: 0 | 1, presentation: SurfacePresentation) => void
  readonly motion: SheetMotion
  readonly children: React.ReactNode
}) {
  const drawnRef = useRef<{ version: number; top: boolean; deformedTop: boolean | null }>({ version: -1, top: false, deformedTop: null })
  // A new motion comes with a new sheet size, and its version count starts again.
  useLayoutEffect(() => {
    drawnRef.current = { version: -1, top: false, deformedTop: null }
  }, [motion])
  const mesh = useMemo(() => tearSheetMeshSegments(size.width, size.height), [size])
  const onFrame = useCallback(
    (ctx: SurfaceFrameContext<TearPlannerSheetUniforms>) => {
      const moving = motion.advance(ctx.elapsedMs * 0.001, ctx.dtMs * 0.001)
      const m = motion.state
      const top = m.topIndex === index
      m.stageHeight = ctx.viewport.height
      if (ctx.pageRect) {
        const s = ctx.pageRect
        const v = ctx.viewport
        m.view = { cx: v.left + v.width / 2 + v.cameraX - s.left, cy: v.top + v.height / 2 - v.cameraY - s.top, distance: v.cameraZ }
      }
      const fall = top ? m.fall : null
      ctx.setPose({
        ...ctx.basePose,
        x: ctx.basePose.x + (fall ? fall.x : 0),
        y: ctx.basePose.y - (fall ? fall.y : 0),
        z: top ? (fall ? FREE_Z * Math.min(1, fall.age / FREE_Z_S) : 0) : UNDER_Z,
        rz: fall ? fall.spin : 0,
      })

      const drawn = drawnRef.current
      if (drawn.version !== m.version || drawn.top !== top) {
        drawn.version = m.version
        drawn.top = top
        const fold = top ? m.fold : null
        // The sheet beneath is always flat, so it deforms only when it changes role.
        if (top || drawn.deformedTop !== false) ctx.deform((x, y) => foldPoint(x, y, fold))
        drawn.deformedTop = top
        const shadow = top ? null : rollShadow(m.fold, m.fall)
        ctx.setUniforms({
          size: [size.width, size.height],
          _pad: [0, 0],
          fold: fold ? [fold.nx, fold.ny, fold.s0, fold.r] : [0, 1, 0, 1],
          over: shadow ? shadow.over : [0, 1, 0, 1],
          params: [fold ? 1 : 0, top ? m.tearFront : size.width, shadow ? shadow.strength : 0, 0],
        })
      }
      return moving
    },
    [index, motion, size],
  )

  return (
    <Surface
      canvasId={canvasId}
      inScene={inScene}
      size={[size.width, size.height]}
      segments={mesh}
      material={tearPlannerSheetManifest}
      pointerEvents={live ? 'geometry' : 'none'}
      onFrame={onFrame}
      onPresentationChange={presentation => onPresentationChange(index, presentation)}
    >
      <div>{children}</div>
    </Surface>
  )
}

function FallingDropShadow({
  size,
  canvasId,
  inScene,
  motion,
  slotRef,
}: {
  readonly size: SheetSize
  readonly canvasId: string
  readonly inScene: boolean
  readonly motion: SheetMotion
  readonly slotRef: RefObject<HTMLDivElement | null>
}) {
  const onFrame = useCallback(
    (ctx: SurfaceFrameContext<TearPlannerDropShadowUniforms>) => {
      const fall = motion.state.fall
      const slot = slotRef.current
      if (!fall || !slot) {
        ctx.setUniforms({ size: [size.width, size.height], blur: 24, strength: 0 })
        return false
      }
      const r = slot.getBoundingClientRect()
      const cx = r.left + r.width / 2 - (ctx.viewport.left + ctx.viewport.width / 2)
      const cy = ctx.viewport.top + ctx.viewport.height / 2 - (r.top + r.height / 2)
      const away = Math.min(1, fall.age * 2.5)
      const t = Math.max(0, Math.min(1, (fall.age - 0.12) / (0.55 - 0.12)))
      const opened = t * t * (3 - 2 * t)
      ctx.setPose({
        x: cx + fall.x + 10 + 16 * away,
        y: cy - fall.y - 14 - 22 * away,
        z: 1,
        rz: fall.spin,
      })
      ctx.setUniforms({
        size: [size.width, size.height],
        blur: 10 + 34 * away,
        strength: 0.18 * opened * (1 - 0.3 * away),
      })
      return true
    },
    [motion, slotRef, size],
  )

  return (
    <Surface
      canvasId={canvasId}
      exclusive={false}
      inScene={inScene}
      pointerEvents="none"
      placement="manual"
      size={[size.width, size.height]}
      material={tearPlannerDropShadowManifest}
      onFrame={onFrame}
    >
      <div style={{ width: 1, height: 1 }} />
    </Surface>
  )
}

/** The sheet's size for tearPlanner.css, which draws the pad around it. */
const sheetStyle = (size: SheetSize): CSSProperties & Record<`--${string}`, string> => ({
  '--tp-sheet-w': `${size.width}px`,
  '--tp-sheet-h': `${size.height}px`,
})

export function TearPlannerApp() {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const size = useSheetSize(scrollerRef)
  const layout = size && !LOOK ? sheetLayout(size) : undefined
  return (
    <div
      ref={scrollerRef}
      className="tp-scroller"
      data-sheet={layout}
      data-look={LOOK?.id}
      data-compact={layout === 'compact' || layout === 'short' || undefined}
      style={size ? sheetStyle(size) : undefined}
    >
      {size && <TearPlannerPad size={size} scrollerRef={scrollerRef} />}
    </div>
  )
}

function TearPlannerPad({ size, scrollerRef }: { readonly size: SheetSize; readonly scrollerRef: RefObject<HTMLDivElement | null> }) {
  const supported = useCaptureSupport()
  const canvasId = CANVAS_ID
  const slotRef = useRef<HTMLDivElement>(null)
  const sceneSheets = useRef(new Set<0 | 1>())
  const [scenePresented, setScenePresented] = useState(false)
  const [offset, setOffset] = useState(0)
  const [topIndex, setTopIndex] = useState<0 | 1>(0)
  // A new size starts a new motion at rest, with the same page on top and the
  // same share of it torn. A page that was already coming off comes off at once.
  const [sized, setSized] = useState(() => ({ size, motion: createSheetMotion(size.width, size.height, { feel: LOOK ? feelOn(LOOK, size) : undefined }), wasTurning: false }))
  let { motion, wasTurning } = sized
  if (sized.size !== size) {
    const { mode, tearFront, width } = motion.state
    wasTurning = mode === 'fall' || mode === 'auto'
    motion = createSheetMotion(size.width, size.height, { topIndex, torn: 1 - tearFront / width, feel: LOOK ? feelOn(LOOK, size) : undefined })
    setSized({ size, motion, wasTurning })
  }
  const [days, setDays] = useState<Days>(LOOK ? LOOK_SEED : SEED)

  const today = sheetFor(offset)
  const tomorrow = sheetFor(offset + 1)
  const todaySlots = days[offset] ?? EMPTY_SLOTS
  const tomorrowSlots = useMemo(
    () => carryInto(todaySlots, days[offset + 1] ?? EMPTY_SLOTS, today.weekday),
    [todaySlots, days, offset, today.weekday],
  )
  const todayIds = useMemo(() => new Set(todaySlots.filter((t): t is Task => t !== null).map((t) => t.id)), [todaySlots])

  const falling = useSheetReading(motion, isFalling)
  const latest = useLatest({ offset, tomorrowSlots })
  const canGrab = (x: number, y: number) => (LOOK ? motion.onSheet(x, y) && !onControl(slotRef.current, x, y) : motion.inGrabZone(x, y))
  useSheetGesture({ motion, canvasId, scrollerRef, slotRef, scenePresented, canGrab })
  useLayoutEffect(() => {
    const slowmo = Number(new URLSearchParams(window.location.search).get('slowmo'))
    if (slowmo > 1) motion.state.timeScale = 1 / slowmo
    motion.state.onTurn = () => {
      const { offset: was, tomorrowSlots: carried } = latest.current
      setDays((current) => ({ ...current, [was + 1]: carried }))
      setOffset(was + 1)
      setTopIndex(motion.state.topIndex)
    }
    return () => {
      motion.state.onTurn = null
    }
  }, [motion, latest])
  useLayoutEffect(() => {
    if (wasTurning) motion.turnPage()
  }, [motion, wasTurning])

  const editToday = useCallback(
    (slot: number, text: string) => {
      setDays((current) => ({
        ...current,
        [offset]: writeSlot(current[offset] ?? EMPTY_SLOTS, slot, (task) => retype(task, text)),
      }))
    },
    [offset],
  )
  const toggleToday = useCallback(
    (slot: number) => {
      setDays((current) => ({
        ...current,
        [offset]: writeSlot(current[offset] ?? EMPTY_SLOTS, slot, (task) => (task ? { ...task, done: !task.done } : task)),
      }))
    },
    [offset],
  )
  const editTomorrow = useCallback(
    (slot: number, text: string) => {
      const shown = tomorrowSlots[slot]
      if (shown) {
        setDays((current) => updateTask(current, shown.id, (task) => retype(task, text)))
        return
      }
      if (text === '') return
      setDays((current) => ({
        ...current,
        [offset + 1]: writeOnBlankLine(current[offset + 1] ?? EMPTY_SLOTS, { id: `t${taskSeq++}`, text, done: false }),
      }))
    },
    [tomorrowSlots, offset],
  )
  const toggleTomorrow = useCallback(
    (slot: number) => {
      const shown = tomorrowSlots[slot]
      if (!shown) return
      setDays((current) => updateTask(current, shown.id, (task) => ({ ...task, done: !task.done })))
    },
    [tomorrowSlots],
  )

  const handleSheetPresentation = (index: 0 | 1, presentation: SurfacePresentation) => {
    const wasPresented = sceneSheets.current.size === 2
    if (presentation === 'scene') sceneSheets.current.add(index)
    else sceneSheets.current.delete(index)
    const isPresented = sceneSheets.current.size === 2
    if (isPresented === wasPresented) return
    setScenePresented(isPresented)
    if (!isPresented) motion.returnToPage()
  }

  const tearOff = () => {
    const turning = motion.state.mode === 'fall' || motion.state.mode === 'auto'
    if (turning) return
    if (sceneSheets.current.size < 2) {
      motion.turnPage()
      return
    }
    motion.tearOff()
    requestGpuFrame(canvasId)
  }

  const pages = ([0, 1] as const).map((index) => {
    const isTop = index === topIndex
    return {
      index,
      isTop,
      // Once the top sheet is torn free, the one beneath is the visitor's, as the readout already says.
      live: isTop !== falling,
      sheet: isTop ? today : tomorrow,
      slots: isTop ? todaySlots : tomorrowSlots,
      carried: (isTop ? todaySlots : tomorrowSlots).filter((t) => t?.carriedFrom).length,
      onText: isTop ? editToday : editTomorrow,
      onToggle: isTop ? toggleToday : toggleTomorrow,
    }
  })

  const carrying = tomorrowSlots.filter((t) => t && todayIds.has(t.id)).length

  const slot = (
    <div
      ref={slotRef}
      className="tp-slot"
      style={{ width: size.width, height: size.height, background: LOOK ? paperBeneath(LOOK, tomorrow.weekday) : undefined }}
      data-lift={scenePresented || undefined}
      data-falling={falling || undefined}
    >
      {pages.map((page) => (
        <div key={page.index} className="tp-layer" data-top={page.isTop || undefined} inert={!page.live}>
          <SheetSurface
            index={page.index}
            size={size}
            canvasId={canvasId}
            inScene={supported}
            live={page.live}
            onPresentationChange={handleSheetPresentation}
            motion={motion}
          >
            {LOOK
              ? <LookPage look={LOOK} size={size} live={page.live} sheet={page.sheet} slots={page.slots} onText={page.onText} onToggle={page.onToggle} />
              : <TearPlannerPage size={size} sheet={page.sheet} slots={page.slots} carriedCount={page.carried} onText={page.onText} onToggle={page.onToggle} />}
          </SheetSurface>
        </div>
      ))}
      {!LOOK && <GrabZone touch />}
    </div>
  )

  if (LOOK && isPlaced(size)) {
    return (
      <SurfaceCanvas softwareRendering="allow" id={canvasId} fov={size.fov} frameloop="demand" pointerMode="surfaces" style={CANVAS_STYLE}>
        <div className="tpl-stage" data-look={LOOK.id}>
          <LookSurround look={LOOK} motion={motion} placed={size} today={today} tomorrow={tomorrow} onTear={tearOff} />
          <div className="tpl-pad" style={{ left: size.left, top: size.top }}>
            <LookBinding look={LOOK} motion={motion} offset={offset} width={size.width} />
            {slot}
            <div className="tpl-under" aria-hidden="true" />
          </div>
          <FallingDropShadow size={size} canvasId={canvasId} inScene={supported} motion={motion} slotRef={slotRef} />
        </div>
      </SurfaceCanvas>
    )
  }

  return (
    <SurfaceCanvas
      softwareRendering="allow"
      id={canvasId}
      fov={FOV}
      frameloop="demand"
      pointerMode="surfaces"
      style={CANVAS_STYLE}
    >
      <div className="tp-stage">
        <div className="tp-pad">
          <div className="tp-board" aria-hidden="true">
            <span className="tp-hanger" />
            <span className="tp-board-year">{today.year}</span>
            <span className="tp-board-city">Day by day · {PAD_CITY.name}</span>
          </div>
          <PadBinding motion={motion} offset={offset} width={size.width} />
          <div className="tp-block">
            {slot}
            <div className="tp-stack-edge" style={{ height: stackEdgePx(today.daysLeft + 1) }} aria-hidden="true" />
          </div>
        </div>

        <PadReadout
          motion={motion}
          today={today}
          tomorrow={tomorrow}
          todaySlots={todaySlots}
          tomorrowSlots={tomorrowSlots}
          carrying={carrying}
          onTear={tearOff}
        />
        <FallingDropShadow size={size} canvasId={canvasId} inScene={supported} motion={motion} slotRef={slotRef} />
      </div>
    </SurfaceCanvas>
  )
}

function stackEdgePx(sheets: number): number {
  return Math.max(1, Math.round(sheets * 0.4))
}
