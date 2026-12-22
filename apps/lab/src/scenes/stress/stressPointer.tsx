// Stress pointer — trusted clicks on a card's button while its Surface sits in
// the scene and while it lands, on both bindings, and a press on a bent
// Surface.
//
// The law: exactly one side hears the pointer, and it is the side the eye
// sees (decisions.md #33), so a click on a card's button reaches the card's
// own handler once, whether the page copy or the scene holds the content at
// that instant. A bend made with `deformSurfaceGeometry` moves vertices, so
// the pointer finds the bent content where it is drawn (#35).
//
// Ownership: the harness judges and supplies trusted clicks; this section
// owns the fixtures and checks. A card counts its own presses (`StressCard`),
// so a lost press and a doubled press are both a difference from the clicks
// sent. A landing waits for a press on the content to end, on both bindings
// (#133), so a press sent while the cards land counts whichever side of the
// landing its release falls on. On a slow runner a card can land before its
// turn to be pressed (1 of 150 CI runs, 2026-12-21). The landing check names
// it, and lands the cards again when no press was sent to a card that was
// still landing. A press lost in any landing fails the check.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  deformSurfaceGeometry, Surface, SurfaceCanvas, useSurfaceHandle,
  type SurfaceHandle, type SurfacePresentation,
} from '@petepetrash/munari'
import { Surface as GpuSurface, SurfaceCanvas as GpuSurfaceCanvas } from '@petepetrash/munari/gpu'
import type { BufferGeometry, Group } from 'three'
import {
  CARD_COLORS, CARD_HEIGHT, CARD_WIDTH, createCardRecords, StressCard,
  type CardRecord,
} from './stressCard'
import { checkFaults } from './stressFaults'
import { useStressScript, type StressContext, type StressPointer, type StressSectionProps } from './stressHarness'
import { drewColor } from './stressPixels'
import { sampleRendered } from './stressThreeFrame'

const THREE_CANVAS_ID = 'stress-pointer-three'
const GPU_CANVAS_ID = 'stress-pointer-gpu'
const CARDS_PER_PRESSURE = 2
const READY_LIMIT_MS = 10_000
const SETTLE_LIMIT_MS = 15_000
// Landings to try for one that a press meets. Cards land about 20 ms after the
// request. 3 of 64 landings on an M2 met no press, 2 of 8 in the worst of three
// runs (2026-12-21). At 2 in 8, five in a row miss once in about 1,000.
const LANDING_TRIES = 5
// The card's rows from stress.css: 6 px padding, a 28 px block, a 4 px gap,
// a 20 px field, a 4 px gap, then the 18 px button.
const FIELD_CENTER_Y = 48
const BUTTON_CENTER_Y = 71
// Frames the pointer rests before a click so the pointer gate can arm the
// canvas over the Surface it hovers (decisions.md #33).
const REST_FRAMES = 2
// Frames after a click for its handler to run and React to commit.
const SETTLE_FRAMES = 2
// How far the bend moves the card's content down. The distance from the
// field row to the button row is 23 px, so a press at the flat button spot
// lands on the field of a bent card, and a press must go to the bent spot.
const BEND_SHIFT_PX = 24
const BEND_BOW_PX = 8
const BENT_CELL_HEIGHT = CARD_HEIGHT + BEND_SHIFT_PX + 8
// Segments per side of the bent plane: enough rows that the bow reads as a curve in the hit test.
const BENT_GRID_SEGMENTS = 8

export const CHECKS = [
  'three.js: canvas ready',
  'three.js: pointer input reaches the content in the scene',
  'three.js: a press in the scene counts once',
  'three.js: presses sent while the cards land count once each',
  'three.js: a press follows the deformed geometry',
  'three.js: the bent copy draws where the geometry puts it',
  '/gpu: canvas ready',
  '/gpu: pointer input reaches the content in the scene',
  '/gpu: a press in the scene counts once',
  '/gpu: presses sent while the cards land count once each',
] as const

type Binding = 'three' | 'gpu'

interface Rig {
  readonly binding: Binding
  readonly records: readonly CardRecord[]
  readonly cells: React.RefObject<(HTMLDivElement | null)[]>
  readonly presentations: React.RefObject<(SurfacePresentation | undefined)[]>
  readonly ready: React.RefObject<boolean>
  readonly renderer: React.RefObject<{ render(...args: never[]): void } | null>
  readonly canvasHost: React.RefObject<HTMLDivElement | null>
  readonly bend: React.RefObject<{ moved: boolean }>
  setRequested(inScene: boolean): void
}

function useRig(binding: Binding, count: number, extra: number, rigRef: React.RefObject<Rig | null>) {
  const records = useMemo(() => createCardRecords(count + extra), [count, extra])
  const cells = useRef<(HTMLDivElement | null)[]>([])
  const presentations = useRef<(SurfacePresentation | undefined)[]>([])
  const ready = useRef(false)
  const renderer = useRef<{ render(...args: never[]): void } | null>(null)
  const canvasHost = useRef<HTMLDivElement>(null)
  const bend = useRef({ moved: false })
  const [requested, setRequested] = useState(false)
  useEffect(() => {
    const rig: Rig = { binding, records, cells, presentations, ready, renderer, canvasHost, bend, setRequested }
    rigRef.current = rig
    return () => { if (rigRef.current === rig) rigRef.current = null }
  }, [binding, records, rigRef])
  return { records, cells, presentations, ready, renderer, canvasHost, bend, requested }
}

function cellProps(index: number, cells: React.RefObject<(HTMLDivElement | null)[]>, height = CARD_HEIGHT) {
  return {
    className: 'stress-cell',
    ref: (element: HTMLDivElement | null) => { cells.current[index] = element },
    style: { width: CARD_WIDTH, height },
  }
}

function Bent({ geometry, group, cell, bend }: { geometry: React.RefObject<BufferGeometry | null>; group: React.RefObject<Group | null>; cell: React.RefObject<HTMLDivElement | null>; bend: React.RefObject<{ moved: boolean }> }) {
  useFrame(({ gl }) => {
    const target = group.current
    const box = cell.current?.getBoundingClientRect()
    if (!target || !box) return
    const canvas = gl.domElement.getBoundingClientRect()
    target.position.set(box.left + CARD_WIDTH / 2 - canvas.left - canvas.width / 2, canvas.top + canvas.height / 2 - box.top - CARD_HEIGHT / 2, 0)
    const bent = geometry.current
    if (bent && deformSurfaceGeometry(bent, [CARD_WIDTH, CARD_HEIGHT], (x, y) => ({ x, y: y + BEND_SHIFT_PX, z: BEND_BOW_PX * Math.sin(Math.PI * x / CARD_WIDTH) }))) bend.current.moved = true
  })
  return null
}

function ThreePhase({ count, rigRef }: { count: number; rigRef: React.RefObject<Rig | null> }) {
  const { records, cells, presentations, ready, renderer, canvasHost, bend, requested } = useRig('three', count, 1, rigRef)
  const bentHandle = useSurfaceHandle('pointer-bent')
  const bentCell = useRef<HTMLDivElement | null>(null)
  const bentGeometry = useRef<BufferGeometry>(null)
  const bentGroup = useRef<Group>(null)
  const bentRecord = records[count]
  return (
    <div className="stress-grid">
      {records.slice(0, count).map((record, index) => (
        <div key={index} {...cellProps(index, cells)}>
          <Surface canvasId={THREE_CANVAS_ID} inScene={requested} onPresentationChange={(value) => { presentations.current[index] = value }}>
            <StressCard index={index} color="before" record={record} />
          </Surface>
        </div>
      ))}
      {bentRecord ? (
        <div className="stress-cell" ref={(element) => { bentCell.current = element; cells.current[count] = element }} style={{ width: CARD_WIDTH, height: BENT_CELL_HEIGHT }}>
          <Surface.Root surface={bentHandle} canvasId={THREE_CANVAS_ID} inScene={requested} onPresentationChange={(value) => { presentations.current[count] = value }}>
            <Surface.HTML size={[CARD_WIDTH, CARD_HEIGHT]}>
              <StressCard index={count} color="before" record={bentRecord} />
            </Surface.HTML>
          </Surface.Root>
        </div>
      ) : null}
      <div ref={canvasHost}>
        <SurfaceCanvas id={THREE_CANVAS_ID} frameloop="always" pointerMode="surfaces" softwareRendering="allow" orthographic
          camera={{ position: [0, 0, 20], near: 0.1, far: 100 }} gl={{ alpha: true }}
          style={{ position: 'fixed', inset: 0 }}
          onCreated={(state) => { state.gl.setClearAlpha(0); renderer.current = state.gl; ready.current = true }}>
          <BentScene handle={bentHandle} geometry={bentGeometry} group={bentGroup} cell={bentCell} bend={bend} />
        </SurfaceCanvas>
      </div>
    </div>
  )
}

function BentScene({ handle, geometry, group, cell, bend }: { handle: SurfaceHandle; geometry: React.RefObject<BufferGeometry | null>; group: React.RefObject<Group | null>; cell: React.RefObject<HTMLDivElement | null>; bend: React.RefObject<{ moved: boolean }> }) {
  return (
    <Surface.Scene surface={handle}>
      <group ref={group}>
        <Surface.Mesh surface={handle} placement="manual" frustumCulled={false}
          geometry={<planeGeometry ref={geometry} args={[1, 1, BENT_GRID_SEGMENTS, BENT_GRID_SEGMENTS]} />} />
      </group>
      <Bent geometry={geometry} group={group} cell={cell} bend={bend} />
    </Surface.Scene>
  )
}

function GpuPhase({ count, rigRef }: { count: number; rigRef: React.RefObject<Rig | null> }) {
  const { records, cells, presentations, ready, canvasHost, requested } = useRig('gpu', count, 0, rigRef)
  return (
    <div className="stress-grid">
      {records.map((record, index) => (
        <div key={index} {...cellProps(index, cells)}>
          <GpuSurface canvasId={GPU_CANVAS_ID} inScene={requested} exclusive placement="match-dom"
            onPresentationChange={(value) => { presentations.current[index] = value }}>
            <StressCard index={index} color="before" record={record} />
          </GpuSurface>
        </div>
      ))}
      <div ref={canvasHost}>
        <GpuSurfaceCanvas id={GPU_CANVAS_ID} frameloop="always" pointerMode="surfaces" softwareRendering="allow"
          style={{ position: 'fixed', inset: 0 }} onReady={() => { ready.current = true }} />
      </div>
    </div>
  )
}

function pointAt(cell: HTMLDivElement | null | undefined, rowY: number): { x: number; y: number } | null {
  const box = cell?.getBoundingClientRect()
  return box ? { x: box.left + CARD_WIDTH / 2, y: box.top + rowY } : null
}

async function clickAt(ctx: StressContext, pointer: StressPointer, point: { x: number; y: number }): Promise<void> {
  await pointer.move(point.x, point.y)
  await ctx.frames(REST_FRAMES)
  await pointer.click(point.x, point.y)
  await ctx.frames(SETTLE_FRAMES)
}

const NEEDS_REAL_CLICKS = 'needs real mouse clicks, which gate:stress-page sends and a page cannot'
const CLICK_CHECKS = [
  'pointer input reaches the content in the scene',
  'a press in the scene counts once',
  'presses sent while the cards land count once each',
] as const
const BEND_CLICK_CHECK = 'three.js: a press follows the deformed geometry'

function allPresent(rig: Rig, value: SurfacePresentation): boolean {
  return Array.from({ length: rig.records.length }, (_, index) => rig.presentations.current[index] === value).every(Boolean)
}

async function exercise(ctx: StressContext, rig: Rig, label: string): Promise<void> {
  const { pointer } = ctx
  const bentCards = rig.binding === 'three' ? 1 : 0
  const cardCount = rig.records.length - bentCards
  const ready = await ctx.until(() => rig.ready.current, READY_LIMIT_MS)
  ctx.check(`${label}: canvas ready`, ready, ready ? 'canvas created' : `no canvas in ${READY_LIMIT_MS} ms`)
  if (!ready) return
  await ctx.frames(2)
  rig.setRequested(true)
  const inScene = await ctx.until(() => allPresent(rig, 'scene'), SETTLE_LIMIT_MS)
  if (!inScene) {
    for (const name of CLICK_CHECKS) {
      ctx.check(`${label}: ${name}`, false, `Surfaces never reached the scene: ${rig.presentations.current.map((value) => value ?? 'null').join(',')}`)
    }
    return
  }
  await ctx.frames(3)
  if (rig.binding === 'three') await checkBentDraw(ctx, rig, cardCount)
  if (!pointer) {
    for (const name of CLICK_CHECKS) ctx.unverified(`${label}: ${name}`, NEEDS_REAL_CLICKS)
    if (rig.binding === 'three') ctx.unverified(BEND_CLICK_CHECK, NEEDS_REAL_CLICKS)
    return
  }
  await exerciseScene(ctx, pointer, rig, label, cardCount)
  if (rig.binding === 'three') await exerciseBend(ctx, pointer, rig, cardCount)
  await exerciseLanding(ctx, pointer, rig, label, cardCount)
}

async function exerciseScene(ctx: StressContext, pointer: StressPointer, rig: Rig, label: string, cardCount: number): Promise<void> {
  const unreached: string[] = []
  for (let index = 0; index < cardCount && !ctx.signal.aborted; index++) {
    const point = pointAt(rig.cells.current[index], FIELD_CENTER_Y)
    const field = rig.records[index]?.field
    if (!point || !field) { unreached.push(`card ${index} has no field`); continue }
    await clickAt(ctx, pointer, point)
    if (document.activeElement !== field) unreached.push(`card ${index}: focus went to ${document.activeElement?.tagName ?? 'nothing'}`)
  }
  checkFaults(ctx, `${label}: pointer input reaches the content in the scene`, unreached, `a click on each of ${cardCount} fields focused it`)

  const before = rig.records.map((record) => record.presses)
  for (let index = 0; index < cardCount && !ctx.signal.aborted; index++) {
    const point = pointAt(rig.cells.current[index], BUTTON_CENTER_Y)
    if (point) await clickAt(ctx, pointer, point)
  }
  const wrong = rig.records.slice(0, cardCount).flatMap((record, index) => {
    const delta = record.presses - (before[index] ?? 0)
    return delta === 1 ? [] : [`card ${index} counted ${delta}`]
  })
  checkFaults(ctx, `${label}: a press in the scene counts once`, wrong, `${cardCount} cards each counted one press`)
}

interface LandingTry {
  readonly faults: readonly string[]
  readonly sent: number
  readonly sentWhileLanding: number
  /** Cards that landed before a press was sent to them. */
  readonly notPressed: readonly string[]
}

async function exerciseLanding(ctx: StressContext, pointer: StressPointer, rig: Rig, label: string, cardCount: number): Promise<void> {
  const name = `${label}: presses sent while the cards land count once each`
  let landings = 1
  let landing = await landWhilePressing(ctx, pointer, rig, cardCount)
  while (landing.faults.length === 0 && landing.sentWhileLanding === 0 && landings < LANDING_TRIES && !ctx.signal.aborted) {
    rig.setRequested(true)
    const inScene = await ctx.until(() => allPresent(rig, 'scene'), SETTLE_LIMIT_MS)
    if (!inScene) {
      ctx.check(name, false, `Surfaces never returned to the scene after landing ${landings}`)
      return
    }
    await ctx.frames(3)
    landings += 1
    landing = await landWhilePressing(ctx, pointer, rig, cardCount)
  }
  const wasTested = landing.sentWhileLanding > 0
  const missed = landing.notPressed.length > 0 ? `; landed before their turn to be pressed: ${landing.notPressed.join(', ')}` : ''
  ctx.note(`${label}: ${wasTested ? 'a press met a landing card' : 'no press met a landing card'} in landing ${landings} of at most ${LANDING_TRIES}${missed}`)
  const untested = wasTested || landing.faults.length > 0 ? [] : [`not tested: no press was sent to a card while it was landing, in ${landings} landings`]
  checkFaults(ctx, name, [...landing.faults, ...untested], `${landing.sent} presses sent, ${landing.sentWhileLanding} to a card that was still landing, every card counted exactly what it was sent`)
}

/** Lands every card once while pressing them in turn. */
async function landWhilePressing(ctx: StressContext, pointer: StressPointer, rig: Rig, cardCount: number): Promise<LandingTry> {
  const pressesBefore = rig.records.map((record) => record.presses)
  const sent = Array.from({ length: cardCount }, () => 0)
  const pressedBeforeLanded = new Set<number>()
  let sentWhileLanding = 0
  let requestedHome = false
  let stop = false
  const clicker = (async () => {
    for (let turn = 0; !stop && !ctx.signal.aborted; turn++) {
      const index = turn % cardCount
      const point = pointAt(rig.cells.current[index], BUTTON_CENTER_Y)
      if (!point) continue
      const hasLanded = rig.presentations.current[index] === 'page'
      if (!hasLanded) pressedBeforeLanded.add(index)
      if (requestedHome && !hasLanded) sentWhileLanding += 1
      await pointer.click(point.x, point.y)
      sent[index] = (sent[index] ?? 0) + 1
    }
  })()
  await ctx.frames(3)
  requestedHome = true
  rig.setRequested(false)
  const landed = await ctx.until(() => allPresent(rig, 'page'), SETTLE_LIMIT_MS)
  await ctx.frames(3)
  stop = true
  await clicker
  await ctx.frames(SETTLE_FRAMES + 1)
  const miscounted = rig.records.slice(0, cardCount).flatMap((record, index) => {
    const counted = record.presses - (pressesBefore[index] ?? 0)
    const sentToCard = sent[index] ?? 0
    return counted === sentToCard ? [] : [`card ${index} sent ${sentToCard}, counted ${counted}`]
  })
  const unlanded = landed ? [] : [`Surfaces never landed: ${rig.presentations.current.map((value) => value ?? 'null').join(',')}`]
  return {
    faults: [...unlanded, ...miscounted],
    sent: sent.reduce((sum, value) => sum + value, 0),
    sentWhileLanding,
    notPressed: sent.flatMap((_, index) => pressedBeforeLanded.has(index) ? [] : [`card ${index}`]),
  }
}

async function checkBentDraw(ctx: StressContext, rig: Rig, index: number): Promise<void> {
  const box = rig.cells.current[index]?.getBoundingClientRect()
  if (!box) {
    ctx.check('three.js: the bent copy draws where the geometry puts it', false, 'the bent card has no cell')
    return
  }
  const gl = rig.renderer.current
  const canvas = rig.canvasHost.current?.querySelector<HTMLCanvasElement>('canvas')
  const read = gl && canvas
    ? await sampleRendered(gl, canvas, (pixels) => ({
      bentBlock: pixels(box.left + CARD_WIDTH / 2, box.top + BEND_SHIFT_PX + 20),
      flatBlock: pixels(box.left + CARD_WIDTH / 2, box.top + 12),
    }))
    : null
  const drew = read !== null && drewColor(read.bentBlock, CARD_COLORS.before, CARD_COLORS.after) && !drewColor(read.flatBlock, CARD_COLORS.before, CARD_COLORS.after)
  ctx.check('three.js: the bent copy draws where the geometry puts it', drew, read === null
    ? 'no render to read'
    : `block read at the bent spot rgba(${read.bentBlock.join(', ')}), at the flat spot rgba(${read.flatBlock.join(', ')})`)
}

async function exerciseBend(ctx: StressContext, pointer: StressPointer, rig: Rig, index: number): Promise<void> {
  const record = rig.records[index]
  const cell = rig.cells.current[index]
  const box = cell?.getBoundingClientRect()
  if (!record || !box || !record.field) {
    ctx.check(BEND_CLICK_CHECK, false, 'the bent card has no cell or field')
    return
  }
  const bentSpot = { x: box.left + CARD_WIDTH / 2, y: box.top + BUTTON_CENTER_Y + BEND_SHIFT_PX }
  const flatSpot = { x: box.left + CARD_WIDTH / 2, y: box.top + BUTTON_CENTER_Y }
  const pressesBefore = record.presses
  await clickAt(ctx, pointer, flatSpot)
  const flatPresses = record.presses - pressesBefore
  const focusedField = document.activeElement === record.field
  await clickAt(ctx, pointer, bentSpot)
  const bentPresses = record.presses - pressesBefore - flatPresses
  const pass = flatPresses === 0 && focusedField && bentPresses === 1 && rig.bend.current.moved
  ctx.check(BEND_CLICK_CHECK, pass, `deformSurfaceGeometry moved vertices ${rig.bend.current.moved}; press at the flat button spot counted ${flatPresses} and ${focusedField ? 'focused the field the bend put there' : 'did not focus the field'}; press at the bent button spot counted ${bentPresses}`)
}

export default function PointerSection({ ctx, finish }: StressSectionProps) {
  const count = CARDS_PER_PRESSURE * ctx.pressure
  const rigRef = useRef<Rig | null>(null)
  const [binding, setBinding] = useState<Binding>('three')

  useStressScript(ctx, finish, async () => {
    const threeRig = await ctx.until(() => rigRef.current?.binding === 'three', READY_LIMIT_MS)
    if (threeRig && rigRef.current) await exercise(ctx, rigRef.current, 'three.js')
    else ctx.check('three.js: canvas ready', false, 'the three.js fixture never mounted')
    setBinding('gpu')
    const gpuRig = await ctx.until(() => rigRef.current?.binding === 'gpu', READY_LIMIT_MS)
    if (gpuRig && rigRef.current) await exercise(ctx, rigRef.current, '/gpu')
    else ctx.check('/gpu: canvas ready', false, 'the /gpu fixture never mounted')
  })

  return binding === 'three' ? <ThreePhase count={count} rigRef={rigRef} /> : <GpuPhase count={count} rigRef={rigRef} />
}
