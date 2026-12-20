// Stress device loss — a `/gpu` canvas whose device is lost in the middle of
// a lift and of a landing, with the replacement renderer between them, and
// once more inside its guard window while the cards stand in the scene.
//
// The law (decisions.md #73): a lost renderer never draws again. The canvas
// returns every Surface to the page, calls `onRendererLost`, and mounts a
// new renderer; the page HTML is untouched. A replacement lost within 10 s
// (`REPEATED_LOSS_MS`, SurfaceCanvas.tsx) is not replaced, so a GPU that
// fails every frame stops after one retry, and Surfaces report
// `renderer-unavailable` (status.ts) and stay on the page. Retained content
// keeps its mount, its field node and its typed value throughout (#45).
//
// Ownership: the harness judges; this section owns the fixture and its
// checks. Even cards are exclusive and placed by their page slot; odd cards
// are not exclusive and are posed over their page cell by `matchDomPose`.
// The canvas draws no frame from the request to land until the second loss,
// so it comes mid-landing on any machine: on the M2 the cards otherwise landed
// before the device reported its loss, and neither a loss that skips the
// return to the page nor a status reported after `onRendererLost` failed
// (2026-12-20). The third loss keeps every card asked into the scene: a card
// asked out is torn down on the loss, which returns it to the page by
// another path, so a loss that skipped the return passed (2026-12-20).

import { useMemo, useRef, useState } from 'react'
import {
  matchDomPose, requestGpuFrame, simulateGpuDeviceLoss, Surface, SurfaceCanvas,
  type SurfaceFrameContext, type SurfacePresentation, type SurfaceStatus,
} from '@petepetrash/munari/gpu'
import {
  BLOCK_CENTER_Y, CARD_COLORS, CARD_HEIGHT, CARD_WIDTH, cardNote, createCardRecords, StressCard, typeNotes,
  type CardColor, type CardRecord,
} from './stressCard'
import { checkFaults, checkOutcome } from './stressFaults'
import { drawAndRead } from './stressGpuFrame'
import { useStressScript, type StressSectionProps } from './stressHarness'
import { drewColor } from './stressPixels'

const CANVAS_ID = 'stress-device-loss'
// Cards per pressure step: 2 at pressure 1 and 16 at the cap of 8; the loss
// is a property of the canvas, so a few cards of each kind show it.
const CARDS_PER_PRESSURE = 2
const READY_LIMIT_MS = 10_000
const SCENE_LIMIT_MS = 15_000
const RECOVERY_LIMIT_MS = 15_000
// SurfaceCanvas.tsx's REPEATED_LOSS_MS, decisions.md #73: a loss this soon
// after the last one is not replaced. The spaced loss waits a little more.
const REPEATED_LOSS_MS = 10_000
const SPACED_LOSS_MARGIN_MS = 300
// The loss inside the window must come well before it ends, or the check
// would not be testing a repeated loss.
const WINDOW_SETUP_LIMIT_MS = 9_000
// A cell's box and its page content differ by a pixel of rounding at most.
const PLACEMENT_TOLERANCE_PX = 2

export const CHECKS = [
  'canvas ready',
  'a loss mid-lift and mid-landing reaches onRendererLost with a reason',
  'every Surface is back on the page when the renderer is lost',
  'exclusive content is on its page cell when the renderer is lost',
  'a replacement renderer is created after each spaced loss',
  'every Surface draws again after the replacement renderer',
  'every drawn copy shows the color set during the loss',
  'a loss inside the guard window is not replaced and Surfaces report renderer-unavailable',
  'content keeps its mount, field node and typed note through every loss',
] as const

function isExclusive(index: number): boolean {
  return index % 2 === 0
}

interface LossSnapshot {
  readonly reason: string
  readonly scene: readonly number[]
  readonly offPage: readonly number[]
}

interface Rig {
  readonly ctx: StressSectionProps['ctx']
  readonly count: number
  readonly records: readonly CardRecord[]
  readonly fields: readonly (HTMLInputElement | null)[]
  readonly statuses: { readonly current: (SurfaceStatus | null)[] }
  readonly cells: { readonly current: (HTMLDivElement | null)[] }
  readonly canvasHost: { readonly current: HTMLDivElement | null }
  readonly readyCount: { readonly current: number }
  readonly losses: { readonly current: LossSnapshot[] }
  readonly setRequests: (requested: boolean) => void
  readonly setColor: (color: CardColor) => void
  readonly setFrameloop: (frameloop: 'demand' | 'manual') => void
}

interface SpacedLoss {
  readonly at: number
  readonly simulated: boolean
  readonly seen: boolean
  readonly replaced: boolean
  readonly scene: boolean
  readonly kept: string[]
  readonly color: string[]
  readonly landed: boolean | null
}

interface GuardedLoss {
  readonly at: number
  readonly sinceLast: number
  readonly inScene: boolean
  readonly simulated: boolean
  readonly seen: boolean
  readonly unavailable: boolean
  readonly stillUnavailable: boolean
  readonly notReplaced: boolean
}

const inSceneNow = ({ statuses }: Rig) => statuses.current.every((status) => status?.presentation === 'scene')
const everyAt = ({ statuses }: Rig, presentation: (index: number) => SurfacePresentation) =>
  statuses.current.every((status, index) => status?.presentation === presentation(index) && !status.isTransitioning)

async function readColor(rig: Rig, expected: CardColor, other: CardColor): Promise<string[]> {
  const { ctx, records, cells, canvasHost, setFrameloop } = rig
  setFrameloop('manual')
  await ctx.frames(2)
  const canvas = canvasHost.current?.querySelector('canvas')
  const read = canvas ? await drawAndRead(CANVAS_ID, canvas) : null
  const wrong: string[] = read ? [] : ['no frame drawn']
  if (read) {
    records.forEach((_, index) => {
      const box = cells.current[index]?.getBoundingClientRect()
      if (!box) return void wrong.push(`card ${index} has no cell`)
      const pixel = read(box.left + box.width / 2, box.top + BLOCK_CENTER_Y)
      if (!drewColor(pixel, CARD_COLORS[expected], CARD_COLORS[other])) wrong.push(`card ${index} drew rgba(${pixel.join(', ')})`)
    })
  }
  setFrameloop('demand')
  return wrong
}

async function lossMidLift(rig: Rig): Promise<SpacedLoss> {
  const { ctx, records, fields, readyCount, losses, setRequests, setColor } = rig
  setRequests(true)
  setColor('after')
  await ctx.frames(1)
  const simulated = simulateGpuDeviceLoss(CANVAS_ID)
  const seen = await ctx.until(() => losses.current.length === 1, RECOVERY_LIMIT_MS)
  const at = performance.now()
  const replaced = await ctx.until(() => readyCount.current === 2, RECOVERY_LIMIT_MS)
  const scene = await ctx.until(() => inSceneNow(rig), SCENE_LIMIT_MS)
  const kept = retentionReport(records, fields, 'after loss A')
  const color = scene ? await readColor(rig, 'after', 'before') : ['not in the scene']
  return { at, simulated, seen, replaced, scene, kept, color, landed: null }
}

async function lossMidLanding(rig: Rig, lastLossAt: number): Promise<SpacedLoss> {
  const { ctx, records, fields, readyCount, losses, setRequests, setColor, setFrameloop } = rig
  await ctx.until(() => performance.now() - lastLossAt > REPEATED_LOSS_MS + SPACED_LOSS_MARGIN_MS, REPEATED_LOSS_MS + 2_000)
  setFrameloop('manual')
  await ctx.frames(1)
  setRequests(false)
  setColor('before')
  await ctx.frames(1)
  const simulated = simulateGpuDeviceLoss(CANVAS_ID)
  const seen = await ctx.until(() => losses.current.length === 2, RECOVERY_LIMIT_MS)
  setFrameloop('demand')
  const at = performance.now()
  const replaced = await ctx.until(() => readyCount.current === 3, RECOVERY_LIMIT_MS)
  const landed = await ctx.until(() => everyAt(rig, (index) => (isExclusive(index) ? 'page' : null)), SCENE_LIMIT_MS)
  setRequests(true)
  const scene = await ctx.until(() => inSceneNow(rig), SCENE_LIMIT_MS)
  const kept = retentionReport(records, fields, 'after loss B')
  const color = scene ? await readColor(rig, 'before', 'after') : ['not in the scene']
  return { at, simulated, seen, replaced, scene, kept, color, landed }
}

async function lossInsideGuardWindow(rig: Rig, lastLossAt: number): Promise<GuardedLoss> {
  const { ctx, statuses, readyCount, losses } = rig
  const sinceLast = performance.now() - lastLossAt
  const inScene = inSceneNow(rig)
  const simulated = simulateGpuDeviceLoss(CANVAS_ID)
  const seen = await ctx.until(() => losses.current.length === 3, RECOVERY_LIMIT_MS)
  const unavailable = await ctx.until(() => statuses.current.every((status) => status?.reason === 'renderer-unavailable'), RECOVERY_LIMIT_MS)
  await ctx.frames(5)
  const stillUnavailable = statuses.current.every((status) => status?.reason === 'renderer-unavailable' && status.presentation !== 'scene')
  return { at: performance.now(), sinceLast, inScene, simulated, seen, unavailable, stillUnavailable, notReplaced: readyCount.current === 3 }
}

function listLossFaults(snapshots: readonly LossSnapshot[], cards: (snapshot: LossSnapshot) => readonly number[]): string[] {
  return snapshots.flatMap((snapshot, loss) => (cards(snapshot).length > 0 ? [`loss ${loss + 1}: cards ${cards(snapshot).join(', ')}`] : []))
}

function reportLosses(rig: Rig, a: SpacedLoss, b: SpacedLoss, c: GuardedLoss) {
  const { ctx, count, records, fields, readyCount, losses } = rig
  const snapshots = losses.current
  const reasons = snapshots.map((snapshot) => `"${snapshot.reason}"`).join(', ')
  const reached = a.simulated && b.simulated && c.simulated && a.seen && b.seen && c.seen && snapshots.every((snapshot) => snapshot.reason.length > 0)
  ctx.check('a loss mid-lift and mid-landing reaches onRendererLost with a reason', reached,
    `simulate returned ${[a.simulated, b.simulated, c.simulated].join('/')}, onRendererLost ${snapshots.length} times, reasons ${reasons}`)
  const stillInScene = listLossFaults(snapshots, (snapshot) => snapshot.scene)
  ctx.check('every Surface is back on the page when the renderer is lost', snapshots.length === 3 && stillInScene.length === 0,
    stillInScene.length === 0 ? `no card reported scene at ${snapshots.length} losses` : stillInScene.join('; '))
  const awayFromPage = listLossFaults(snapshots, (snapshot) => snapshot.offPage)
  ctx.check('exclusive content is on its page cell when the renderer is lost', snapshots.length === 3 && awayFromPage.length === 0,
    awayFromPage.length === 0 ? `every exclusive card's field sat in its cell at ${snapshots.length} losses` : awayFromPage.join('; '))
  ctx.check('a replacement renderer is created after each spaced loss', a.replaced && b.replaced && b.landed === true,
    `onReady ran ${readyCount.current} times; after loss B the cards ${b.landed ? 'landed' : 'did not land'}`)
  const drawsAgain = a.scene && b.scene
  checkOutcome(ctx, 'every Surface draws again after the replacement renderer', drawsAgain,
    `${count} cards reported scene after loss A and after loss B`, () => `after loss A ${a.scene ? 'scene' : 'no scene'}, after loss B ${b.scene ? 'scene' : 'no scene'}`)
  const wrongColors = [...a.color.map((fault) => `after loss A: ${fault}`), ...b.color.map((fault) => `after loss B: ${fault}`)]
  checkFaults(ctx, 'every drawn copy shows the color set during the loss', wrongColors, `${count} cards drew the new color after each replacement`)
  reportGuardedLoss(rig, c)
  const lost = [...a.kept, ...b.kept, ...retentionReport(records, fields, 'after loss C')]
  checkFaults(ctx, 'content keeps its mount, field node and typed note through every loss', lost, `${count} cards`)
}

function reportGuardedLoss({ ctx, statuses, readyCount }: Rig, c: GuardedLoss) {
  const windowValid = c.sinceLast < WINDOW_SETUP_LIMIT_MS
  const guarded = windowValid && c.inScene && c.unavailable && c.stillUnavailable && c.notReplaced
  const reasonsNow = [...new Set(statuses.current.map((status) => status?.reason ?? 'no status'))].join(', ')
  ctx.check('a loss inside the guard window is not replaced and Surfaces report renderer-unavailable', guarded,
    !windowValid ? `setup took ${Math.round(c.sinceLast)} ms, past the ${WINDOW_SETUP_LIMIT_MS} ms bound`
      : !c.inScene ? 'the cards were not all in the scene when the device was lost'
        : `${Math.round(c.sinceLast)} ms after the last loss: reasons ${reasonsNow}, onReady ${readyCount.current} times`)
}

export default function DeviceLossSection({ ctx, finish }: StressSectionProps) {
  const count = CARDS_PER_PRESSURE * ctx.pressure
  const records = useMemo(() => createCardRecords(count), [count])
  const statuses = useRef<(SurfaceStatus | null)[]>(Array.from({ length: count }, () => null))
  const cells = useRef<(HTMLDivElement | null)[]>([])
  const canvasHost = useRef<HTMLDivElement>(null)
  const readyCount = useRef(0)
  const losses = useRef<LossSnapshot[]>([])
  const [requests, setRequests] = useState(false)
  const [color, setColor] = useState<CardColor>('before')
  const [frameloop, setFrameloop] = useState<'demand' | 'manual'>('demand')

  function snapshotLoss(reason: string): LossSnapshot {
    const scene: number[] = []
    const offPage: number[] = []
    records.forEach((record, index) => {
      if (statuses.current[index]?.presentation === 'scene') scene.push(index)
      if (isExclusive(index) && !isOnCell(record, cells.current[index])) offPage.push(index)
    })
    return { reason, scene, offPage }
  }

  useStressScript(ctx, finish, async () => {
    const canvasReady = await ctx.until(() => readyCount.current === 1, READY_LIMIT_MS)
    ctx.check('canvas ready', canvasReady, canvasReady ? 'onReady fired' : `no onReady in ${READY_LIMIT_MS} ms`)
    if (!canvasReady) return
    await ctx.frames(2)
    typeNotes(records)
    const rig: Rig = { ctx, count, records, fields: records.map((record) => record.field), statuses, cells, canvasHost, readyCount, losses, setRequests, setColor, setFrameloop }
    const lossA = await lossMidLift(rig)
    const lossB = await lossMidLanding(rig, lossA.at)
    const lossC = await lossInsideGuardWindow(rig, lossB.at)
    reportLosses(rig, lossA, lossB, lossC)
  })

  return (
    <div className="stress-grid">
      {records.map((record, index) => {
        const exclusive = isExclusive(index)
        const onFrame = exclusive ? undefined : (frame: SurfaceFrameContext) => {
          const standIn = cells.current[index]
          if (!standIn) return
          frame.setPose(matchDomPose(standIn.getBoundingClientRect(), frame.viewport, frame.size))
        }
        return (
          <div key={index} className="stress-cell" ref={(element) => { cells.current[index] = element }} style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}>
            <Surface canvasId={CANVAS_ID} inScene={requests} exclusive={exclusive} placement={exclusive ? 'match-dom' : 'manual'}
              size={exclusive ? undefined : [CARD_WIDTH, CARD_HEIGHT]} onFrame={onFrame}
              onStatusChange={(status) => { statuses.current[index] = status }}>
              <StressCard index={index} color={color} record={record} />
            </Surface>
          </div>
        )
      })}
      <div ref={canvasHost}>
        <SurfaceCanvas id={CANVAS_ID} frameloop={frameloop} pointerMode="surfaces" softwareRendering="allow"
          style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
          onReady={() => { readyCount.current += 1; requestGpuFrame(CANVAS_ID) }}
          onRendererLost={(reason) => { losses.current.push(snapshotLoss(reason)) }} />
      </div>
    </div>
  )
}

// A non-exclusive Surface has no page slot: its content lives in the engine's
// capture root, which is attached only while a renderer stands. Only an exclusive
// card's field must be on the page after a loss (decisions.md #73).
function retentionReport(records: readonly CardRecord[], fields: readonly (HTMLInputElement | null)[], when: string): string[] {
  return records.flatMap((record, index) => {
    const parts: string[] = []
    if (record.instances.size !== 1) parts.push(`${record.instances.size} instances`)
    const field = record.field
    if (field === null || field !== fields[index]) parts.push('field node replaced')
    else if (isExclusive(index) && !field.isConnected) parts.push('field detached')
    else if (field.value !== cardNote(index)) parts.push(`note "${field?.value}"`)
    return parts.length > 0 ? [`${when}: card ${index} (${isExclusive(index) ? 'exclusive' : 'not exclusive'}) ${parts.join(', ')}`] : []
  })
}

function isOnCell(record: CardRecord, cell: HTMLElement | null | undefined): boolean {
  const field = record.field
  if (!field || !cell) return false
  const box = field.getBoundingClientRect()
  const slot = cell.getBoundingClientRect()
  return box.left >= slot.left - PLACEMENT_TOLERANCE_PX && box.right <= slot.right + PLACEMENT_TOLERANCE_PX
    && box.top >= slot.top - PLACEMENT_TOLERANCE_PX && box.bottom <= slot.bottom + PLACEMENT_TOLERANCE_PX
}
