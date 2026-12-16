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

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  Surface,
  SurfaceCanvas,
  captureEngine,
  requestGpuFrame,
  useCaptureSupport,
  type SurfaceFrameContext,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import { useLatest } from '../../lib/useLatest'
import { foldPoint, tearSheetMeshSegments } from './tearPlannerFoldLaw'
import { tearPlannerSheetManifest, type TearPlannerSheetUniforms } from './tearPlannerSheet.material.gen'
import { tearPlannerDropShadowManifest, type TearPlannerDropShadowUniforms } from './tearPlannerDropShadow.material.gen'
import { createSheetMotion, type SheetMotion } from './tearPlannerMotion'
import { useSheetGesture } from './tearPlannerGesture'
import { PadBinding, PadReadout, isFalling, useSheetReading } from './TearPlannerReadout'
import { PAD_CITY, sheetFor } from './tearPlannerAlmanac'
import { EMPTY_SLOTS, SEED, carryInto, writeOnBlankLine, type Days, type Slots, type Task } from './tearPlannerTasks'
import { GrabZone, SHEET_HEIGHT, SHEET_WIDTH, TearPlannerPage } from './TearPlannerPage'
import './tearPlanner.css'

const SHEET_MESH = tearSheetMeshSegments(SHEET_WIDTH, SHEET_HEIGHT)

const CANVAS_ID = 'munari-tear-planner'
/** The canvas covers the whole stage, so a window too small for the pad scrolls the stage and the canvas together. */
const CANVAS_STYLE = { minHeight: '100%', minWidth: 'max-content' } as const
const FOV = 30
const UNDER_Z = -2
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

function SheetSurface({
  index,
  canvasId,
  inScene,
  live,
  onPresentationChange,
  motion,
  children,
}: {
  readonly index: 0 | 1
  readonly canvasId: string
  readonly inScene: boolean
  /** The sheet a visitor works on. The other one is covered or falling, and takes no pointer input. */
  readonly live: boolean
  readonly onPresentationChange: (index: 0 | 1, presentation: SurfacePresentation) => void
  readonly motion: SheetMotion
  readonly children: React.ReactNode
}) {
  const drawnRef = useRef<{ version: number; top: boolean; deformedTop: boolean | null }>({ version: -1, top: false, deformedTop: null })
  const onFrame = useCallback(
    (ctx: SurfaceFrameContext<TearPlannerSheetUniforms>) => {
      const moving = motion.advance(ctx.elapsedMs * 0.001, ctx.dtMs * 0.001)
      const m = motion.state
      const top = m.topIndex === index
      m.stageHeight = ctx.viewport.height
      if (ctx.pageRect) {
        const s = ctx.pageRect
        const v = ctx.viewport
        m.view = { cx: v.left + v.width / 2 - s.left, cy: v.top + v.height / 2 - s.top, distance: v.cameraZ }
      }
      const fall = top ? m.fall : null
      ctx.setPose({
        ...ctx.basePose,
        x: ctx.basePose.x + (fall ? fall.x : 0),
        y: ctx.basePose.y - (fall ? fall.y : 0),
        z: top ? (fall ? 24 : 0) : UNDER_Z,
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
        const over = top ? null : m.fold
        const rollShadowLeft = m.fall ? Math.max(0, 1 - m.fall.age / 0.3) : 1
        ctx.setUniforms({
          size: [SHEET_WIDTH, SHEET_HEIGHT],
          _pad: [0, 0],
          fold: fold ? [fold.nx, fold.ny, fold.s0, fold.r] : [0, 1, 0, 1],
          over: over ? [over.nx, over.ny, over.s0, over.r] : [0, 1, 0, 1],
          params: [fold ? 1 : 0, top ? m.tearFront : SHEET_WIDTH, over ? rollShadowLeft : 0, 0],
        })
      }
      return moving
    },
    [index, motion],
  )

  return (
    <Surface
      canvasId={canvasId}
      inScene={inScene}
      size={[SHEET_WIDTH, SHEET_HEIGHT]}
      segments={SHEET_MESH}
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
  canvasId,
  inScene,
  motion,
  slotRef,
}: {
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
        ctx.setUniforms({ size: [SHEET_WIDTH, SHEET_HEIGHT], blur: 24, strength: 0 })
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
        size: [SHEET_WIDTH, SHEET_HEIGHT],
        blur: 10 + 34 * away,
        strength: 0.18 * opened * (1 - 0.3 * away),
      })
      return true
    },
    [motion, slotRef],
  )

  return (
    <Surface
      canvasId={canvasId}
      exclusive={false}
      inScene={inScene}
      pointerEvents="none"
      placement="manual"
      size={[SHEET_WIDTH, SHEET_HEIGHT]}
      material={tearPlannerDropShadowManifest}
      onFrame={onFrame}
    >
      <div style={{ width: 1, height: 1 }} />
    </Surface>
  )
}

export function TearPlannerApp() {
  const supported = useCaptureSupport()
  const canvasId = CANVAS_ID
  const slotRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const motion = useMemo(() => createSheetMotion(SHEET_WIDTH, SHEET_HEIGHT), [])
  const sceneSheets = useRef(new Set<0 | 1>())
  const [scenePresented, setScenePresented] = useState(false)
  const [offset, setOffset] = useState(0)
  const [topIndex, setTopIndex] = useState<0 | 1>(0)
  const [days, setDays] = useState<Days>(SEED)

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
  useSheetGesture({ motion, canvasId, scrollerRef, slotRef, scenePresented })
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
  const engineName = scenePresented ? captureEngine().name : null

  return (
    <div ref={scrollerRef} className="tp-scroller" data-lift={scenePresented || undefined} data-falling={falling || undefined}>
      <SurfaceCanvas
        softwareRendering="allow"
        id={canvasId}
        fov={FOV}
        frameloop="demand"
        pointerMode="surfaces"
        style={CANVAS_STYLE}
      >
        <div className="tp-stage">
          <header className="tp-caption">
            <p className="tp-caption-title">Tear-off planner</p>
            <p>{scenePresented ? 'Lift the bottom corner. Pull through the perforation to tear the day off.' : 'Use Tear off to turn the page.'}</p>
            <p className="tp-caption-engine">{engineNote(engineName)}</p>
          </header>

          <div className="tp-pad">
            <div className="tp-board" aria-hidden="true">
              <span className="tp-hanger" />
              <span className="tp-board-year">{today.year}</span>
              <span className="tp-board-city">Day by day · {PAD_CITY.name}</span>
            </div>
            <PadBinding motion={motion} offset={offset} />
            <div className="tp-block">
              <div ref={slotRef} className="tp-slot" style={{ width: SHEET_WIDTH, height: SHEET_HEIGHT }}>
                {pages.map((page) => (
                  <div key={page.index} className="tp-layer" data-top={page.isTop || undefined} inert={!page.live}>
                    <SheetSurface
                      index={page.index}
                      canvasId={canvasId}
                      inScene={supported}
                      live={page.live}
                      onPresentationChange={handleSheetPresentation}
                      motion={motion}
                    >
                      <TearPlannerPage
                        sheet={page.sheet}
                        slots={page.slots}
                        carriedCount={page.carried}
                        onText={page.onText}
                        onToggle={page.onToggle}
                      />
                    </SheetSurface>
                  </div>
                ))}
                <GrabZone touch />
              </div>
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
          <FallingDropShadow canvasId={canvasId} inScene={supported} motion={motion} slotRef={slotRef} />
        </div>
      </SurfaceCanvas>
    </div>
  )
}

function stackEdgePx(sheets: number): number {
  return Math.max(1, Math.round(sheets * 0.4))
}

function engineNote(engine: string | null): string {
  if (engine === 'snapdom') return 'Drawn by snapDOM: no caret on the sheet.'
  if (engine === null) return 'Showing page HTML.'
  return 'Drawn by HTML-in-canvas.'
}
