// Stress anchors — many named boxes moving inside a Surface that is lifted and
// tilted, and the chrome the same content carries.
//
// The law: a measured anchor set places every named box where its CSS puts it,
// to 0.01 px at the painted size (decisions.md #136). A paint read under a
// tilt reads `unmeasured`, so a tilted Surface holds the last set read flat
// and never a mixed one; a key named twice reads `invalid` and clears the set.
// The chrome a part reports is the content root's own computed radii and outer
// shadows, re-measured when the style changes (decisions.md #90, #118).
//
// The fault this section hunts: a set built from two paints, so one anchor sits
// where the box was and its neighbour where it is going, and a set that
// survives a duplicate key. Under html-in-canvas the tilted Surface rides the
// native route and reads `unmeasured`; under snapDOM nothing rides, so the same
// content reads flat throughout and must follow every move.
//
// Ownership: the section owns the content and its CSS; the harness owns the
// verdict. A non-live Surface takes no unrequested paint while its host is
// parked, so the section asks for a refresh after every change.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Surface, SurfaceCanvas, SURFACE_ANCHOR_ATTRIBUTE, useSurfaceAnchorBox, useSurfaceAnchorSet, useSurfaceChrome, useSurfaceHandle,
  useSurfaceRefresh, useSurfaceStatus, type SurfaceAnchorSet, type SurfaceChromeState, type SurfaceStatus,
} from '@petepetrash/munari'
import { useStressScript, type StressSectionProps } from './stressHarness'

const SURFACE_WIDTH = 360
const SURFACE_HEIGHT = 240
const ANCHORS_PER_PRESSURE = 8
const STEPS_PER_PRESSURE = 2
const BOX_SIZES = [8, 10, 12] as const
// The documented anchor tolerance in the resize case (decisions.md #136).
const TOLERANCE_PX = 0.01
// ~30° and ~12°, the pose the native pointer route tilts a Surface to; manual
// placement because match-dom drives the quaternion every frame.
const TILT_ROTATION: [number, number, number] = [-0.21, 0.52, 0]
const FLAT_ROTATION: [number, number, number] = [0, 0, 0]
const SCENE_LIMIT_MS = 15_000
const SET_LIMIT_MS = 4_000
const TILT_SAMPLE_FRAMES = 12
const ANCHORED_COUNT = 3

const LOOKS = {
  round: { radius: 14, shadow: '0 8px 24px rgba(0, 0, 0, 0.3), 0 1px 2px rgba(0, 0, 0, 0.2)', layers: 2 },
  square: { radius: 4, shadow: '0 2px 6px rgba(0, 0, 0, 0.25)', layers: 1 },
} as const
type LookName = keyof typeof LOOKS

export const CHECKS = [
  'the set places every box where its CSS puts it, before and after each move',
  'a tilted Surface reports whole sets of one step, never a mix',
  'the set follows the moves once the Surface is flat again',
  'a child on an anchor reads the box size its CSS gave',
  'a key named twice clears the set and naming each once brings it back',
  'chrome reports the content root radii, shadows and size, and follows a style change',
] as const

interface Grid {
  readonly names: readonly string[]
  readonly sizes: readonly number[]
}

function gridFor(count: number): Grid {
  return {
    names: Array.from({ length: count }, (_, index) => `box-${index}`),
    sizes: Array.from({ length: count }, (_, index) => BOX_SIZES[index % BOX_SIZES.length] ?? BOX_SIZES[0]),
  }
}

/** Where box `index` stands at `step`: whole px, spread over the content and different at every step. */
function placeBox(index: number, step: number, count: number) {
  const columns = Math.ceil(Math.sqrt(count))
  const rows = Math.ceil(count / columns)
  const cellWidth = Math.floor((SURFACE_WIDTH - 40) / columns)
  const cellHeight = Math.floor((SURFACE_HEIGHT - 40) / rows)
  const shift = (step * 7 + index * 3) % 13
  return {
    left: 20 + (index % columns) * cellWidth + shift,
    top: 20 + Math.floor(index / columns) * cellHeight + (step * 5) % 11,
  }
}

interface Readings {
  set: SurfaceAnchorSet<string> | null
  sets: number
  chrome: SurfaceChromeState | null
  anchored: Map<string, { width: number; height: number }>
  status: SurfaceStatus | null
  refresh: () => void
}

function SetReader({ names, readings }: { names: readonly string[]; readings: Readings }) {
  const set = useSurfaceAnchorSet(names)
  const chrome = useSurfaceChrome()
  useLayoutEffect(() => {
    readings.set = set
    readings.sets += 1
  }, [readings, set])
  useLayoutEffect(() => {
    readings.chrome = chrome
  }, [readings, chrome])
  return null
}

function AnchoredBox({ name, readings }: { name: string; readings: Readings }) {
  const box = useSurfaceAnchorBox()
  useEffect(() => {
    if (box) readings.anchored.set(name, { width: box.cssWidth, height: box.cssHeight })
    return () => { readings.anchored.delete(name) }
  }, [box, name, readings])
  return (
    <mesh>
      <boxGeometry args={[box?.cssWidth ?? 1, box?.cssHeight ?? 1, 2]} />
      <meshBasicMaterial color="black" />
    </mesh>
  )
}

function worstError(set: SurfaceAnchorSet<string>, grid: Grid, step: number): number {
  let worst = 0
  grid.names.forEach((name, index) => {
    const rect = set.anchors[name]
    if (!rect) {
      worst = Infinity
      return
    }
    const place = placeBox(index, step, grid.names.length)
    worst = Math.max(
      worst,
      Math.abs(rect.uMin * set.paintedSize[0] - place.left),
      Math.abs((1 - rect.vMax) * set.paintedSize[1] - place.top),
    )
  })
  return worst
}

/** The one step whose positions the whole set matches, or null when no step does. */
function stepOf(set: SurfaceAnchorSet<string>, grid: Grid, steps: number): number | null {
  for (let step = 0; step <= steps; step++) if (worstError(set, grid, step) <= TOLERANCE_PX) return step
  return null
}

export default function AnchorsSection({ ctx, finish }: StressSectionProps) {
  const count = ANCHORS_PER_PRESSURE * ctx.pressure
  const steps = STEPS_PER_PRESSURE * ctx.pressure
  const grid = useMemo(() => gridFor(count), [count])
  const surface = useSurfaceHandle('stress-anchors')
  const [step, setStep] = useState(0)
  const [tilted, setTilted] = useState(false)
  const [twin, setTwin] = useState(false)
  const [look, setLook] = useState<LookName>('round')
  const readings = useRef<Readings>({
    set: null, sets: 0, chrome: null, anchored: new Map(), status: null, refresh: () => {},
  }).current
  const status = useSurfaceStatus(surface)
  readings.status = status
  const refresh = useSurfaceRefresh(surface)
  readings.refresh = refresh
  const apply = useRef({ setStep, setTilted, setTwin, setLook }).current

  useStressScript(ctx, finish, () => runAnchors({ ctx, grid, steps, readings, apply }))

  const content = LOOKS[look]
  return (
    <div style={{ position: 'relative', width: 660, height: 300 }}>
      <div style={{ position: 'absolute', left: 150, top: 30, width: SURFACE_WIDTH, height: SURFACE_HEIGHT }}>
        <Surface.Root surface={surface} inScene>
          <Surface.HTML size={[SURFACE_WIDTH, SURFACE_HEIGHT]}>
            <div style={{
              position: 'relative', width: SURFACE_WIDTH, height: SURFACE_HEIGHT, background: 'white',
              borderRadius: content.radius, boxShadow: content.shadow,
            }}>
              {grid.names.map((name, index) => {
                const place = placeBox(index, step, count)
                const size = grid.sizes[index] ?? BOX_SIZES[0]
                return (
                  <div key={name} {...{ [SURFACE_ANCHOR_ATTRIBUTE]: name }}
                    style={{ position: 'absolute', left: place.left, top: place.top, width: size, height: size, background: 'rgb(200, 30, 30)' }} />
                )
              })}
              {twin ? (
                <div {...{ [SURFACE_ANCHOR_ATTRIBUTE]: grid.names[0] }}
                  style={{ position: 'absolute', left: 4, top: 4, width: 6, height: 6, background: 'rgb(30, 30, 200)' }} />
              ) : null}
            </div>
          </Surface.HTML>
        </Surface.Root>
      </div>
      <SurfaceCanvas pointerMode="surfaces" softwareRendering="allow" frameloop="always" dpr={1}
        camera={{ fov: 42, position: [0, 0, 1000] }} style={{ position: 'absolute', inset: 0 }}>
        <Surface.Mesh surface={surface} pointerRoute="auto" placement={tilted ? 'manual' : 'match-dom'}
          rotation={tilted ? TILT_ROTATION : FLAT_ROTATION} position={[0, 0, 0]}>
          <SetReader names={grid.names} readings={readings} />
          {grid.names.slice(0, ANCHORED_COUNT).map((name) => (
            <Surface.Anchor key={name} name={name}>
              <AnchoredBox name={name} readings={readings} />
            </Surface.Anchor>
          ))}
        </Surface.Mesh>
      </SurfaceCanvas>
    </div>
  )
}

type Ctx = StressSectionProps['ctx']

interface Controls {
  readonly setStep: (step: number) => void
  readonly setTilted: (tilted: boolean) => void
  readonly setTwin: (twin: boolean) => void
  readonly setLook: (look: LookName) => void
}

interface AnchorsRun {
  readonly ctx: Ctx
  readonly grid: Grid
  readonly steps: number
  readonly readings: Readings
  readonly apply: Controls
}

const FLAT_CHECK = 'the set places every box where its CSS puts it, before and after each move'

function describeSet(run: AnchorsRun, step: number): string {
  const { set } = run.readings
  if (!set) return 'no set'
  const first = run.grid.names.slice(0, 3).map((name, index) => {
    const rect = set.anchors[name]
    const place = placeBox(index, step, run.grid.names.length)
    const read = rect ? `${(rect.uMin * set.paintedSize[0]).toFixed(1)},${((1 - rect.vMax) * set.paintedSize[1]).toFixed(1)}` : 'none'
    return `${name} read ${read} expected ${place.left},${place.top}`
  })
  return `worst ${worstError(set, run.grid, step).toFixed(3)} px; painted ${set.paintedSize.join('x')}; ${first.join('; ')}`
}

async function settledAt(run: AnchorsRun, step: number): Promise<boolean> {
  const deadline = performance.now() + SET_LIMIT_MS
  for (;;) {
    const { set } = run.readings
    if (set !== null && worstError(set, run.grid, step) <= TOLERANCE_PX) return true
    if (performance.now() > deadline || run.ctx.signal.aborted) return false
    run.readings.refresh()
    await run.ctx.frames(2)
  }
}

async function checkFlatMoves(run: AnchorsRun): Promise<void> {
  let failure: string | null = null
  for (let step = 0; step <= run.steps && failure === null; step++) {
    if (step > 0) run.apply.setStep(step)
    const placed = await settledAt(run, step)
    if (!placed) failure = `step ${step} never read at its CSS positions: ${describeSet(run, step)}`
  }
  run.ctx.check(FLAT_CHECK, failure === null, failure ?? `${run.grid.names.length} boxes read within ${TOLERANCE_PX} px at each of ${run.steps + 1} flat steps`)
}

async function checkAnchoredSizes(run: AnchorsRun): Promise<void> {
  const { readings, grid } = run
  const names = grid.names.slice(0, ANCHORED_COUNT)
  const mounted = await run.ctx.until(() => names.every((name) => readings.anchored.has(name)), SET_LIMIT_MS)
  const wrong = names.filter((name, index) => {
    const read = readings.anchored.get(name)
    const size = grid.sizes[index]
    return !read || read.width !== size || read.height !== size
  })
  const pass = mounted && wrong.length === 0
  run.ctx.check('a child on an anchor reads the box size its CSS gave', pass, pass
    ? `${names.length} anchored children read their box size`
    : `${wrong.length} of ${names.length} differ: ${wrong.map((name) => `${name} ${JSON.stringify(readings.anchored.get(name))}`).join('; ')}`)
}

/** Moves the content under the tilt and returns the last step reached. */
async function checkTiltedSets(run: AnchorsRun): Promise<number> {
  const { ctx, grid, steps, readings } = run
  run.apply.setTilted(true)
  await ctx.frames(3)
  const heldSteps: Array<number | null> = []
  let dropped = 0
  for (let move = 1; move <= steps; move++) {
    run.apply.setStep(steps + move)
    readings.refresh()
    for (let frame = 0; frame < TILT_SAMPLE_FRAMES; frame++) {
      await ctx.frames(1)
      const { set } = readings
      if (set === null) dropped += 1
      else heldSteps.push(stepOf(set, grid, steps * 2))
    }
  }
  const mixed = heldSteps.filter((held) => held === null).length
  const whole = dropped === 0 && mixed === 0 && heldSteps.length > 0
  ctx.check('a tilted Surface reports whole sets of one step, never a mix', whole, whole
    ? `${heldSteps.length} readings over ${steps} moves under the tilt were each one whole step`
    : `${dropped} frames read no set and ${mixed} of ${heldSteps.length} readings matched no single step`)
  return steps * 2
}

async function checkFlatAgain(run: AnchorsRun, lastStep: number): Promise<void> {
  run.apply.setTilted(false)
  await run.ctx.frames(3)
  const followed = await settledAt(run, lastStep)
  run.ctx.check('the set follows the moves once the Surface is flat again', followed, followed
    ? `back to flat, every box read at step ${lastStep} within ${TOLERANCE_PX} px`
    : `still off after ${SET_LIMIT_MS} ms: ${describeSet(run, lastStep)}`)
}

async function checkDuplicateKey(run: AnchorsRun, lastStep: number): Promise<void> {
  run.apply.setTwin(true)
  const cleared = await run.ctx.until(() => {
    run.readings.refresh()
    return run.readings.set === null
  }, SET_LIMIT_MS)
  run.apply.setTwin(false)
  const returned = await settledAt(run, lastStep)
  const pass = cleared && returned
  run.ctx.check('a key named twice clears the set and naming each once brings it back', pass, pass
    ? 'the duplicated key cleared the set and the repaired content restored every box'
    : `cleared ${cleared}, restored ${returned}`)
}

function chromeMatches(readings: Readings, name: LookName): boolean {
  const chrome = readings.chrome?.chrome
  if (!chrome) return false
  const expected = LOOKS[name]
  const radiiOk = chrome.radii.every((radius) => Math.abs(radius - expected.radius) <= TOLERANCE_PX)
  const sizeOk = readings.chrome?.width === SURFACE_WIDTH && readings.chrome.height === SURFACE_HEIGHT
  return radiiOk && chrome.shadow.length === expected.layers && sizeOk
}

function describeChrome(readings: Readings): string {
  const state = readings.chrome
  return `radii ${state?.chrome?.radii.join('/')}, ${state?.chrome?.shadow.length} layers, ${state?.width}×${state?.height}`
}

async function untilChrome(run: AnchorsRun, name: LookName): Promise<boolean> {
  return run.ctx.until(() => {
    run.readings.refresh()
    return chromeMatches(run.readings, name)
  }, SET_LIMIT_MS)
}

async function checkChrome(run: AnchorsRun): Promise<void> {
  const first = await untilChrome(run, 'round')
  const firstDetail = describeChrome(run.readings)
  run.apply.setLook('square')
  const followed = await untilChrome(run, 'square')
  const pass = first && followed
  run.ctx.check('chrome reports the content root radii, shadows and size, and follows a style change', pass, pass
    ? `radii ${LOOKS.round.radius} then ${LOOKS.square.radius}, ${LOOKS.round.layers} then ${LOOKS.square.layers} shadow layers, ${SURFACE_WIDTH}×${SURFACE_HEIGHT}`
    : `first look ${first ? 'read' : `not read: ${firstDetail}`}; second look ${followed ? 'read' : `not read: ${describeChrome(run.readings)}`}`)
}

async function runAnchors(run: AnchorsRun): Promise<void> {
  const inScene = await run.ctx.until(() => run.readings.status?.presentation === 'scene', SCENE_LIMIT_MS)
  if (!inScene) {
    run.ctx.check(FLAT_CHECK, false, `never reached the scene; presentation ${run.readings.status?.presentation}`)
    return
  }
  await checkFlatMoves(run)
  await checkAnchoredSizes(run)
  const lastStep = await checkTiltedSets(run)
  await checkFlatAgain(run, lastStep)
  await checkDuplicateKey(run, lastStep)
  await checkChrome(run)
}
