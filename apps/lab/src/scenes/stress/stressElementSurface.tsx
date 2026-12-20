// Stress ElementSurface — many ElementSurfaces on one `/gpu` canvas, lifted
// and returned every frame while the element they copy changes color.
//
// The law: an ElementSurface draws a kept copy of its element where the page
// draws it (decisions.md #124). An exclusive one hides its element, inert and
// aria-hidden, from the scene's first draw of the copy and gives back the
// element's own visibility, inert and aria-hidden when it lands; a
// non-exclusive one never touches the element (#125). The copy follows what
// the element shows, so once the element stops changing the scene draws its
// last look and `copyBehind` is false (status.ts). The element is the
// developer's own retained DOM: it keeps its React mount, its field node and
// its typed value through every lift. `createVisualCopy` is the copy
// ElementSurface draws: it carries field state, is inert, and refuses content
// it cannot hold (domSnapshot.ts).
//
// Ownership: the harness judges; this section owns the fixture and its
// checks. Even cells are exclusive and odd cells are not.

import { useCallback, useMemo, useRef, useState } from 'react'
import {
  createVisualCopy, ElementSurface, getGpuHostStats, requestGpuFrame, SurfaceCanvas,
  type SurfacePresentation, type SurfaceStatus,
} from '@petepetrash/munari/gpu'
import {
  BLOCK_CENTER_Y, CARD_COLORS, CARD_HEIGHT, CARD_WIDTH, cardNote, createCardRecords, retentionFaults, StressCard, typeNotes,
  type CardColor,
} from './stressCard'
import { checkFaults, checkOutcome } from './stressFaults'
import { drawAndRead } from './stressGpuFrame'
import { useStressScript, type StressSectionProps } from './stressHarness'
import { drewColor } from './stressPixels'

const CANVAS_ID = 'stress-element-surface'
// Cards per pressure step: 4 at pressure 1 and 32 at the cap of 8, as many
// copies built at once as the handoff section lifts.
const CARDS_PER_PRESSURE = 4
// Frames of alternating lift, return and color change per pressure step.
const TOGGLE_FRAMES_PER_PRESSURE = 6
const READY_LIMIT_MS = 10_000
// A copy of each element builds in slices (decisions.md #124), so many
// elements take many frames; fifteen seconds is far past the cost on a GPU runner.
const SETTLE_LIMIT_MS = 20_000

export const CHECKS = [
  'canvas ready',
  'every ElementSurface reaches the scene after rapid lifts and returns',
  'no copy stays behind its element once the content stops changing',
  'an exclusive element is held while its copy is in the scene and a non-exclusive one is not',
  'content keeps its mount, field node and typed note through every lift',
  'a manual step draws a frame to read',
  'every drawn copy shows the color the element ended on',
  'every ElementSurface lands back and gives its element back unchanged',
  'the canvas holds no work once landed',
  'createVisualCopy carries typed state, is inert and leaves the original alone',
  'createVisualCopy refuses content it cannot hold and takes a stand-in',
] as const

function isExclusive(index: number): boolean {
  return index % 2 === 0
}

interface HeldState {
  readonly visibility: string
  readonly opacity: string
  readonly inert: boolean
  readonly ariaHidden: string | null
  readonly marker: string | null
}

function heldState(element: HTMLElement): HeldState {
  return {
    visibility: element.style.visibility,
    opacity: element.style.opacity,
    inert: element.inert,
    ariaHidden: element.getAttribute('aria-hidden'),
    marker: element.getAttribute('data-munari-held'),
  }
}

function isHeld(state: HeldState): boolean {
  return state.visibility === 'hidden' && state.inert && state.ariaHidden === 'true' && state.marker !== null
}

function isReleased(state: HeldState): boolean {
  return state.visibility === '' && state.opacity === '' && !state.inert && state.ariaHidden === null && state.marker === null
}

function describeStatuses(statuses: readonly (SurfaceStatus | null)[], failing: (status: SurfaceStatus | null) => boolean): string {
  return statuses
    .map((status, index) => ({ index, status }))
    .filter(({ status }) => failing(status))
    .slice(0, 6)
    .map(({ index, status }) => `element ${index}: ${status ? `${status.presentation ?? 'null'}${status.isTransitioning ? ' moving' : ''}${status.copyBehind ? ' behind' : ''} ${status.waitingFor ?? status.reason ?? ''}` : 'no status'}`)
    .join('; ')
}

interface CellProps {
  readonly index: number
  readonly record: ReturnType<typeof createCardRecords>[number]
  readonly color: CardColor
  readonly inScene: boolean
  readonly elements: { current: (HTMLElement | null)[] }
  readonly onStatus: (index: number, status: SurfaceStatus) => void
  readonly onPresentation: (index: number, presentation: SurfacePresentation) => void
}

function ElementCell({ index, record, color, inScene, elements, onStatus, onPresentation }: CellProps) {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const place = useCallback((node: HTMLElement | null) => {
    setElement(node)
    elements.current[index] = node
  }, [elements, index])
  return (
    <div className="stress-cell" style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}>
      <div ref={place} style={{ width: CARD_WIDTH, height: CARD_HEIGHT, willChange: 'transform' }}>
        <StressCard index={index} color={color} record={record} />
      </div>
      <ElementSurface canvasId={CANVAS_ID} element={element} inScene={inScene} exclusive={isExclusive(index)}
        onStatusChange={(status) => onStatus(index, status)} onPresentationChange={(presentation) => onPresentation(index, presentation)} />
    </div>
  )
}

interface Rig {
  readonly ctx: StressSectionProps['ctx']
  readonly count: number
  readonly records: ReturnType<typeof createCardRecords>
  readonly statuses: { readonly current: (SurfaceStatus | null)[] }
  readonly presentations: { readonly current: SurfacePresentation[][] }
  readonly elements: { readonly current: (HTMLElement | null)[] }
  readonly canvasHost: { readonly current: HTMLDivElement | null }
  readonly setRequests: (requests: boolean[]) => void
  readonly setColor: (color: CardColor) => void
  readonly setFrameloop: (frameloop: 'demand' | 'manual') => void
}

const allRequested = (count: number, requested: boolean) => Array.from({ length: count }, () => requested)

async function toggleRapidly({ ctx, count, setRequests, setColor }: Rig) {
  const toggles = TOGGLE_FRAMES_PER_PRESSURE * ctx.pressure
  for (let frame = 0; frame < toggles && !ctx.signal.aborted; frame++) {
    setRequests(Array.from({ length: count }, (_, index) => (frame + index) % 2 === 0))
    setColor(frame % 2 === 0 ? 'after' : 'before')
    await ctx.frames(1)
  }
  setRequests(allRequested(count, true))
  setColor('after')
}

async function checkSettled({ ctx, count, records, statuses }: Rig) {
  const inScene = await ctx.until(() => statuses.current.every((status) => status?.presentation === 'scene'), SETTLE_LIMIT_MS)
  checkOutcome(ctx, 'every ElementSurface reaches the scene after rapid lifts and returns', inScene,
    `${count} statuses report scene after the flips`, () => describeStatuses(statuses.current, (status) => status?.presentation !== 'scene'))
  const caughtUp = await ctx.until(() => statuses.current.every((status) => status?.presentation === 'scene' && !status.copyBehind), SETTLE_LIMIT_MS)
  checkOutcome(ctx, 'no copy stays behind its element once the content stops changing', caughtUp,
    `${count} statuses report copyBehind false`, () => describeStatuses(statuses.current, (status) => status?.copyBehind !== false))
  const lost = retentionFaults(records, records.map((record) => record.field))
  checkFaults(ctx, 'content keeps its mount, field node and typed note through every lift', lost, `${count} cards`)
}

function holdFaultsOf(elements: readonly (HTMLElement | null)[]): string[] {
  return elements.flatMap((element, index) => {
    if (!element) return [`element ${index} missing`]
    if (isExclusive(index) && !isHeld(heldState(element))) return [`exclusive element ${index} not held`]
    if (!isExclusive(index) && !isReleased(heldState(element))) return [`non-exclusive element ${index} touched`]
    return []
  })
}

function checkHolds({ ctx, count, elements }: Rig) {
  checkFaults(ctx, 'an exclusive element is held while its copy is in the scene and a non-exclusive one is not',
    holdFaultsOf(elements.current), `${count / 2} held, ${count / 2} untouched`)
}

async function checkDrawnColor({ ctx, count, elements, canvasHost, setFrameloop }: Rig) {
  setFrameloop('manual')
  await ctx.frames(2)
  const canvas = canvasHost.current?.querySelector('canvas')
  const read = canvas ? await drawAndRead(CANVAS_ID, canvas) : null
  ctx.check('a manual step draws a frame to read', read !== null, read ? 'stepGpuFrame drew' : 'no frame drawn')
  if (!read) return
  const wrong: string[] = []
  elements.current.forEach((element, index) => {
    const box = element?.getBoundingClientRect()
    if (!box) return void wrong.push(`element ${index} has no box`)
    const pixel = read(box.left + box.width / 2, box.top + BLOCK_CENTER_Y)
    if (!drewColor(pixel, CARD_COLORS.after, CARD_COLORS.before)) wrong.push(`element ${index} drew rgba(${pixel.join(', ')})`)
  })
  checkFaults(ctx, 'every drawn copy shows the color the element ended on', wrong, `${count} copies read back as the final color`)
}

async function checkLanding({ ctx, count, elements, presentations, statuses, setFrameloop, setRequests }: Rig) {
  setFrameloop('demand')
  setRequests(allRequested(count, false))
  const returned = await ctx.until(() => statuses.current.every((status, index) => status?.presentation === (isExclusive(index) ? 'page' : null) && !status.isTransitioning), SETTLE_LIMIT_MS)
  const stillHeld = elements.current.flatMap((element, index) => (element && !isReleased(heldState(element)) ? [index] : []))
  const nullWhileExclusive = presentations.current.flatMap((log, index) => (isExclusive(index) && log.includes(null) ? [index] : []))
  const landed = returned && stillHeld.length === 0 && nullWhileExclusive.length === 0
  checkOutcome(ctx, 'every ElementSurface lands back and gives its element back unchanged', landed,
    'exclusive elements report page, others null, no element holds a hold',
    () => (returned
      ? `held elements ${stillHeld.join(', ') || 'none'}; null while exclusive ${nullWhileExclusive.join(', ') || 'none'}`
      : describeStatuses(statuses.current, (status) => status?.presentation === 'scene' || status?.isTransitioning === true)))
  const stats = getGpuHostStats(CANVAS_ID)
  ctx.check('the canvas holds no work once landed', stats.workClaims === 0, `work claims ${stats.workClaims}, ${stats.renderCount} renders`)
}

export default function ElementSurfaceSection({ ctx, finish }: StressSectionProps) {
  const count = CARDS_PER_PRESSURE * ctx.pressure
  const records = useMemo(() => createCardRecords(count), [count])
  const statuses = useRef<(SurfaceStatus | null)[]>(Array.from({ length: count }, () => null))
  const presentations = useRef<SurfacePresentation[][]>(Array.from({ length: count }, () => []))
  const elements = useRef<(HTMLElement | null)[]>(Array.from({ length: count }, () => null))
  const canvasHost = useRef<HTMLDivElement>(null)
  const ready = useRef(false)
  const [requests, setRequests] = useState<boolean[]>(() => Array.from({ length: count }, () => false))
  const [color, setColor] = useState<CardColor>('before')
  const [frameloop, setFrameloop] = useState<'demand' | 'manual'>('demand')

  useStressScript(ctx, finish, async () => {
    const canvasReady = await ctx.until(() => ready.current, READY_LIMIT_MS)
    ctx.check('canvas ready', canvasReady, canvasReady ? 'onReady fired' : `no onReady in ${READY_LIMIT_MS} ms`)
    if (!canvasReady) return
    await ctx.frames(2)
    typeNotes(records)
    const rig: Rig = { ctx, count, records, statuses, presentations, elements, canvasHost, setRequests, setColor, setFrameloop }
    await toggleRapidly(rig)
    await checkSettled(rig)
    checkHolds(rig)
    await checkDrawnColor(rig)
    await checkLanding(rig)
    checkVisualCopy(ctx, records, elements.current)
  })

  return (
    <div className="stress-grid" style={{ position: 'relative' }}>
      {records.map((record, index) => (
        <ElementCell key={index} index={index} record={record} color={color} inScene={requests[index] === true}
          elements={elements}
          onStatus={(at, status) => { statuses.current[at] = status }}
          onPresentation={(at, presentation) => { presentations.current[at]?.push(presentation) }} />
      ))}
      <div ref={canvasHost}>
        {/* An element is placed only against a canvas that moves with it, so the canvas fills the grid instead of the viewport (decisions.md #124, element-copy.md: placement-scroll). */}
        <SurfaceCanvas id={CANVAS_ID} frameloop={frameloop} pointerMode="surfaces" softwareRendering="allow"
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
          onReady={() => { ready.current = true; requestGpuFrame(CANVAS_ID) }} />
      </div>
    </div>
  )
}

function checkVisualCopy(ctx: StressSectionProps['ctx'], records: ReturnType<typeof createCardRecords>, elements: readonly (HTMLElement | null)[]) {
  const faults: string[] = []
  let copied = 0
  elements.forEach((element, index) => {
    const field = records[index]?.field
    if (!element || !field) return void faults.push(`element ${index} has no field`)
    field.value = `changed ${index}`
    const copy = createVisualCopy(element)
    if (!copy.node) return void faults.push(`element ${index} refused: ${copy.refused}`)
    copied += 1
    const copiedField = copy.node.querySelector('input')
    if (copy.node === element) faults.push(`element ${index} copy is the element`)
    if (!copy.node.inert) faults.push(`element ${index} copy not inert`)
    if (copiedField?.value !== `changed ${index}`) faults.push(`element ${index} copy field "${copiedField?.value}"`)
    if (field.value !== `changed ${index}` || records[index]?.field !== field) faults.push(`element ${index} original field disturbed`)
    field.value = cardNote(index)
  })
  ctx.check('createVisualCopy carries typed state, is inert and leaves the original alone', faults.length === 0 && copied === elements.length, faults.length === 0 ? `${copied} copies carried the field value they were made with` : faults.slice(0, 6).join('; '))

  const host = document.createElement('div')
  host.append(document.createElement('iframe'), Object.assign(document.createElement('span'), { textContent: 'kept' }))
  const refused = createVisualCopy(host)
  const kept = createVisualCopy(host, { replace: (original) => (original.localName === 'iframe' ? null : undefined) })
  const standIn = document.createElement('b')
  const replaced = createVisualCopy(host, { replace: (original) => (original.localName === 'iframe' ? standIn : undefined) })
  const refusedOk = refused.refused === 'unsupported-content'
  const keptOk = kept.node !== undefined && kept.node.querySelector('iframe') === null && kept.node.textContent === 'kept'
  const replacedOk = replaced.node !== undefined && replaced.node.querySelector('b') === standIn && replaced.node.querySelector('iframe') === null
  const pass = refusedOk && keptOk && replacedOk
  ctx.check('createVisualCopy refuses content it cannot hold and takes a stand-in', pass,
    pass ? 'an iframe refuses, is left out by null and is replaced by a stand-in' : `refused ${String(refused.refused)}; left out ${keptOk}; stand-in ${replacedOk}`)
}
