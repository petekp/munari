// Stress three.js handoff — many root-binding Surfaces on one canvas, lifted
// and returned on every frame, with their content changed and their cells
// resized while the lift runs.
//
// The law: after any sequence of requests, each Surface settles where its
// last request put it (decisions.md #28); every status it reports obeys one
// contract: `supported` is false exactly when `reason` names a refusal, and
// `waitingFor` names a wait only while a supported Surface asked into the
// scene still shows its page (#117); the drawn copy shows the content as it
// stood after the change (#65: a lift releases the page only onto pixels read
// after the lift began); and the retained content keeps its React mount, its
// field node and its typed value (#45).
//
// Ownership: the harness judges; this section owns the fixture and its
// checks. Even cells use the compact `<Surface>` with a handle from
// `useSurfaceHandle`; odd cells use separated wiring, with a handle from
// `createSurface`, `Surface.Root` and `Surface.HTML` in the page and
// `Surface.Scene` and `Surface.Mesh` inside the canvas.

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  createSurface, Surface, SurfaceCanvas, useSurfaceBeforeRender, useSurfaceHandle, useSurfaceProgress, useSurfaceStatus,
  type SurfaceHandle, type SurfacePresentation, type SurfaceProgress, type SurfaceStatus,
} from '@petepetrash/munari'
import {
  BLOCK_CENTER_Y, CARD_COLORS, CARD_HEIGHT, CARD_WIDTH, createCardRecords, retentionFaults, StressCard, typeNotes,
  type CardColor, type CardRecord,
} from './stressCard'
import { checkFaults } from './stressFaults'
import { useStressScript, type StressContext, type StressSectionProps } from './stressHarness'
import { drewColor, type CanvasRead } from './stressPixels'
import { sampleRendered } from './stressThreeFrame'

const CANVAS_ID = 'stress-three-handoff'
const CARDS_PER_PRESSURE = 4
const TOGGLE_FRAMES_PER_PRESSURE = 6
// Frames between width changes: long enough that a lift under way sees the
// new width, short enough that several changes land inside one handoff.
const FRAMES_PER_RESIZE = 3
// Five to a row of the 661 px stage: 32 cards fill seven rows, 652 px.
const WIDE_WIDTH = 120
const READY_LIMIT_MS = 10_000
const SETTLE_LIMIT_MS = 15_000
// Pixels in from a resized cell's right edge where a read must still find the
// block: the card pads 6 px, so 10 px in is inside the block.
const EDGE_INSET = 10
// Within this of 0 or 1 the progress reader counts as at an end.
const PROGRESS_END = 0.001

export const CHECKS = [
  'canvas ready',
  'every Surface reaches the scene after alternating requests',
  'every status obeys the status contract',
  'a shown Surface never reports a null presentation',
  'the presentation callback and the status agree',
  'content keeps its mount, field node and typed note through every lift',
  'the progress hook reaches both ends and stays inside them',
  'the before-render hook hears the scene draw each separated Surface',
  'every drawn copy shows the color set after its lift began',
  'a resized cell is drawn across its new width',
  'every Surface lands back on the page',
] as const

interface Renderer {
  render(...args: never[]): void
}

interface FrameLog {
  draws: number
  sceneDraws: number
  mayDrawSceneDraws: number
  minProgress: number
  maxProgress: number
}

interface Logs {
  readonly statuses: SurfaceStatus[][]
  readonly presentations: SurfacePresentation[][]
  readonly progress: (SurfaceProgress | null)[]
  readonly progressSeen: { min: number; max: number }[]
  readonly frames: FrameLog[]
}

function createLogs(count: number): Logs {
  return {
    statuses: Array.from({ length: count }, () => []),
    presentations: Array.from({ length: count }, () => []),
    progress: Array.from({ length: count }, () => null),
    progressSeen: Array.from({ length: count }, () => ({ min: 1, max: 0 })),
    frames: Array.from({ length: count }, () => ({ draws: 0, sceneDraws: 0, mayDrawSceneDraws: 0, minProgress: 1, maxProgress: 0 })),
  }
}

function settledInScene(logs: Logs, index: number): boolean {
  const status = logs.statuses[index]?.at(-1)
  return status?.presentation === 'scene' && !status.isTransitioning
}

function checkStatuses(ctx: StressContext, logs: Logs, shownFrom: readonly number[]): void {
  const count = logs.statuses.length
  const statusCount = logs.statuses.reduce((sum, log) => sum + log.length, 0)
  const faults = logs.statuses.flatMap((log, index) => log.flatMap((status) => {
    const fault = contractFault(status)
    return fault ? [`card ${index}: ${fault}`] : []
  }))
  const finalWaits = logs.statuses.flatMap((log, index) => (log.at(-1)?.waitingFor ? [`card ${index} waits for ${log.at(-1)?.waitingFor}`] : []))
  checkFaults(ctx, 'every status obeys the status contract', [...faults, ...finalWaits], `${statusCount} statuses across ${count} Surfaces`)
  const nullAfterShown = logs.presentations.flatMap((log, index) => (log.slice(shownFrom[index] ?? 0).includes(null) ? [`card ${index} reported null`] : []))
  checkFaults(ctx, 'a shown Surface never reports a null presentation', nullAfterShown, `${count} Surfaces`)
  const disagree = logs.statuses.flatMap((log, index) => {
    const callback = logs.presentations[index]?.at(-1)
    const status = log.at(-1)?.presentation
    return callback === status ? [] : [`card ${index}: callback ${callback ?? 'none'}, status ${status ?? 'none'}`]
  })
  checkFaults(ctx, 'the presentation callback and the status agree', disagree, `${count} Surfaces report scene both ways`)
}

interface CellRead {
  readonly center: readonly number[]
  readonly edge: readonly number[]
  readonly width: number
}

function readCells(records: readonly CardRecord[], cells: readonly (HTMLDivElement | null)[], read: CanvasRead): (CellRead | null)[] {
  return records.map((_, index) => {
    const box = cells[index]?.getBoundingClientRect()
    if (!box) return null
    return { center: read(box.left + box.width / 2, box.top + BLOCK_CENTER_Y), edge: read(box.right - EDGE_INSET, box.top + BLOCK_CENTER_Y), width: box.width }
  })
}

function checkPixels(ctx: StressContext, sampled: readonly (CellRead | null)[] | null): void {
  const unread = sampled === null ? ['no render to read'] : []
  const entries = sampled ?? []
  const wrongColor = entries.flatMap((entry, index) => (entry && drewColor(entry.center, CARD_COLORS.after, CARD_COLORS.before) ? [] : [`card ${index} drew ${entry ? `rgba(${entry.center.join(', ')})` : 'nothing (no cell)'}`]))
  checkFaults(ctx, 'every drawn copy shows the color set after its lift began', [...unread, ...wrongColor], `${entries.length} cards read back as the new color`)
  const notWide = entries.flatMap((entry, index) => (entry && entry.width === WIDE_WIDTH && drewColor(entry.edge, CARD_COLORS.after, CARD_COLORS.before) ? [] : [`card ${index} width ${entry?.width ?? 'none'} edge ${entry ? `rgba(${entry.edge.join(', ')})` : 'none'}`]))
  checkFaults(ctx, 'a resized cell is drawn across its new width', [...unread, ...notWide], `${entries.length} cards drawn to the right edge of ${WIDE_WIDTH} px cells`)
}

function frameFaults(frames: readonly FrameLog[]): string[] {
  return frames.flatMap((log, index) => {
    if (index % 2 === 0) return []
    const silent = log.draws === 0 || log.mayDrawSceneDraws === 0 || log.maxProgress < 1 - PROGRESS_END
    return silent ? [`card ${index}: ${log.draws} draws, ${log.mayDrawSceneDraws} allowed scene draws, progress up to ${log.maxProgress.toFixed(2)}`] : []
  })
}

function landingFaults(records: readonly CardRecord[], cells: readonly (HTMLDivElement | null)[]): string[] {
  return records.flatMap((record, index) => {
    const cell = cells[index]?.getBoundingClientRect()
    const block = record.block?.getBoundingClientRect()
    if (!cell || !block || block.width === 0) return [`card ${index} has no page box`]
    const inside = block.left >= cell.left - 1 && block.right <= cell.right + 1 && block.top >= cell.top - 1 && block.bottom <= cell.bottom + 1
    return inside ? [] : [`card ${index} content sits outside its cell`]
  })
}

function progressFaults(logs: Logs, count: number): string[] {
  const faults: string[] = []
  for (let index = 0; index < count; index++) {
    const seen = logs.progressSeen[index]
    const reader = logs.progress[index]
    if (!seen || !reader) { faults.push(`card ${index} has no progress reader`); continue }
    const end = reader.get()
    if (seen.min > PROGRESS_END) faults.push(`card ${index} never read 0 (min ${seen.min.toFixed(2)})`)
    if (seen.max < 1 - PROGRESS_END) faults.push(`card ${index} never reached 1 (max ${seen.max.toFixed(2)})`)
    if (seen.min < 0 || seen.max > 1) faults.push(`card ${index} left 0..1 (${seen.min.toFixed(2)} to ${seen.max.toFixed(2)})`)
    if (end > PROGRESS_END) faults.push(`card ${index} ends at ${end.toFixed(2)}`)
  }
  return faults
}

function sampleProgress(logs: Logs): () => void {
  let running = true
  const tick = () => {
    if (!running) return
    logs.progress.forEach((reader, index) => {
      const seen = logs.progressSeen[index]
      if (!reader || !seen) return
      const value = reader.get()
      seen.min = Math.min(seen.min, value)
      seen.max = Math.max(seen.max, value)
    })
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  return () => { running = false }
}

function contractFault(status: SurfaceStatus): string | null {
  const { supported, reason, requestedInScene, presentation } = status
  const waitingFor: string | null = status.waitingFor
  if (supported !== (reason === null)) return `supported ${supported} with reason ${reason}`
  if (waitingFor !== null && !supported) return `waiting for ${waitingFor} while refused`
  if (waitingFor !== null && !(requestedInScene && presentation !== 'scene')) return `waiting for ${waitingFor} while ${requestedInScene ? '' : 'not asked into the scene, '}showing ${presentation}`
  if (supported && requestedInScene && presentation !== 'scene' && waitingFor === null) return 'asked into the scene, still showing the page, and waiting for nothing'
  return null
}

function describeStatus(status: SurfaceStatus | undefined): string {
  return status ? `${status.presentation ?? 'null'}${status.isTransitioning ? ' moving' : ''} ${status.waitingFor ?? status.reason ?? ''}` : 'no status'
}

function CardProbe({ handle, index, logs }: { handle: SurfaceHandle; index: number; logs: Logs }) {
  const status = useSurfaceStatus(handle)
  const progress = useSurfaceProgress(handle)
  useEffect(() => {
    logs.statuses[index]?.push(status)
  }, [status, logs, index])
  useEffect(() => {
    logs.progress[index] = progress
    return () => { logs.progress[index] = null }
  }, [progress, logs, index])
  return null
}

function MeshProbe({ index, logs }: { index: number; logs: Logs }) {
  useSurfaceBeforeRender((frame) => {
    const log = logs.frames[index]
    if (!log) return
    log.draws += 1
    log.minProgress = Math.min(log.minProgress, frame.progress)
    log.maxProgress = Math.max(log.maxProgress, frame.progress)
    if (frame.presentation === 'scene') {
      log.sceneDraws += 1
      if (frame.canvasMayDraw) log.mayDrawSceneDraws += 1
    }
  })
  return null
}

interface CellProps {
  readonly index: number
  readonly width: number
  readonly requested: boolean
  readonly color: CardColor
  readonly records: ReturnType<typeof createCardRecords>
  readonly logs: Logs
  readonly cells: React.RefObject<(HTMLDivElement | null)[]>
}

function CompactCell({ index, width, requested, color, records, logs, cells }: CellProps) {
  const handle = useSurfaceHandle(`three-compact-${index}`)
  const record = records[index]
  if (!record) return null
  return (
    <div className="stress-cell stress-resizable" ref={(element) => { cells.current[index] = element }} style={{ width, height: CARD_HEIGHT }}>
      <CardProbe handle={handle} index={index} logs={logs} />
      <Surface surface={handle} canvasId={CANVAS_ID} inScene={requested}
        onPresentationChange={(presentation) => { logs.presentations[index]?.push(presentation) }}>
        <StressCard index={index} color={color} record={record} />
      </Surface>
    </div>
  )
}

function SeparatedCell({ index, width, requested, color, records, logs, cells, handle }: CellProps & { handle: SurfaceHandle }) {
  const record = records[index]
  if (!record) return null
  return (
    <div className="stress-cell stress-resizable" ref={(element) => { cells.current[index] = element }} style={{ width, height: CARD_HEIGHT }}>
      <CardProbe handle={handle} index={index} logs={logs} />
      <Surface.Root surface={handle} canvasId={CANVAS_ID} inScene={requested}
        onPresentationChange={(presentation) => { logs.presentations[index]?.push(presentation) }}>
        <Surface.HTML>
          <StressCard index={index} color={color} record={record} />
        </Surface.HTML>
      </Surface.Root>
    </div>
  )
}

export default function ThreeHandoffSection({ ctx, finish }: StressSectionProps) {
  const count = CARDS_PER_PRESSURE * ctx.pressure
  const records = useMemo(() => createCardRecords(count), [count])
  const logs = useMemo(() => createLogs(count), [count])
  const separatedHandles = useMemo(() => Array.from({ length: count }, (_, index) => createSurface(`three-separated-${index}`)), [count])
  const cells = useRef<(HTMLDivElement | null)[]>([])
  const renderer = useRef<Renderer | null>(null)
  const canvasHost = useRef<HTMLDivElement>(null)
  const [requests, setRequests] = useState<boolean[]>(() => Array.from({ length: count }, () => false))
  const [color, setColor] = useState<CardColor>('before')
  const [wide, setWide] = useState(false)

  useStressScript(ctx, finish, async () => {
    const canvasReady = await ctx.until(() => renderer.current !== null, READY_LIMIT_MS)
    ctx.check('canvas ready', canvasReady, canvasReady ? 'onCreated fired' : `no onCreated in ${READY_LIMIT_MS} ms`)
    if (!canvasReady) return
    const shown = await ctx.until(() => logs.statuses.every((log) => log.at(-1)?.presentation === 'page'), SETTLE_LIMIT_MS)
    if (!shown) {
      ctx.check('every Surface reaches the scene after alternating requests', false, `no Surface showed its page before the requests: ${logs.statuses.map((log) => describeStatus(log.at(-1))).slice(0, 6).join('; ')}`)
      return
    }
    const stopSampling = sampleProgress(logs)
    typeNotes(records)
    const fields = records.map((record) => record.field)
    const shownFrom = logs.presentations.map((log) => log.length)

    const toggles = TOGGLE_FRAMES_PER_PRESSURE * ctx.pressure
    for (let frame = 0; frame < toggles && !ctx.signal.aborted; frame++) {
      setRequests(Array.from({ length: count }, (_, index) => (frame + index) % 2 === 0))
      if (frame % FRAMES_PER_RESIZE === 0) setWide((value) => !value)
      await ctx.frames(1)
    }
    setWide(true)
    setRequests(Array.from({ length: count }, () => true))
    await ctx.frames(1)
    setColor('after')

    const inScene = await ctx.until(() => logs.statuses.every((_, index) => settledInScene(logs, index)), SETTLE_LIMIT_MS)
    checkFaults(ctx, 'every Surface reaches the scene after alternating requests', logs.statuses.flatMap((log, index) => (settledInScene(logs, index) ? [] : [`card ${index}: ${describeStatus(log.at(-1))}`])), `${count} statuses report scene and not moving after ${toggles} frames of flips`)
    if (!inScene) return
    checkStatuses(ctx, logs, shownFrom)
    checkFaults(ctx, 'content keeps its mount, field node and typed note through every lift', retentionFaults(records, fields), `${count} cards`)

    await ctx.frames(2)
    const canvas = canvasHost.current?.querySelector<HTMLCanvasElement>('canvas')
    const gl = renderer.current
    const sampled = gl && canvas ? await sampleRendered(gl, canvas, (read) => readCells(records, cells.current, read)) : null
    checkPixels(ctx, sampled)
    checkFaults(ctx, 'the before-render hook hears the scene draw each separated Surface', frameFaults(logs.frames), `${Math.floor(count / 2)} Surfaces heard the scene draw with permission, up to progress 1`)

    setRequests(Array.from({ length: count }, () => false))
    const returned = await ctx.until(() => logs.statuses.every((log) => log.at(-1)?.presentation === 'page' && !log.at(-1)?.isTransitioning), SETTLE_LIMIT_MS)
    const landing = returned ? landingFaults(records, cells.current) : [`statuses ${logs.statuses.map((log) => log.at(-1)?.presentation ?? 'null').join(',')}`]
    checkFaults(ctx, 'every Surface lands back on the page', landing, 'every status reports page and every card sits in its cell')

    await ctx.frames(2)
    stopSampling()
    checkFaults(ctx, 'the progress hook reaches both ends and stays inside them', progressFaults(logs, count), `${count} readers began at 0, reached 1 in the scene, stayed inside 0..1 and ended at 0`)
  })

  return (
    <div className="stress-grid">
      <style>{'.stress-resizable .stress-card { width: 100% !important; }'}</style>
      {records.map((_, index) => {
        const width = wide ? WIDE_WIDTH : CARD_WIDTH
        const common = { index, width, requested: requests[index] ?? false, color, records, logs, cells }
        const handle = separatedHandles[index]
        return index % 2 === 0 || !handle
          ? <CompactCell key={index} {...common} />
          : <SeparatedCell key={index} {...common} handle={handle} />
      })}
      <div ref={canvasHost}>
        <SurfaceCanvas id={CANVAS_ID} frameloop="always" pointerMode="surfaces" softwareRendering="allow"
          style={{ position: 'fixed', inset: 0 }}
          onCreated={(state) => { renderer.current = state.gl }}>
          {separatedHandles.map((handle, index) => index % 2 === 1 ? (
            <Surface.Scene key={index} surface={handle}>
              <Surface.Mesh surface={handle} placement="match-dom">
                <MeshProbe index={index} logs={logs} />
              </Surface.Mesh>
            </Surface.Scene>
          ) : null)}
        </SurfaceCanvas>
      </div>
    </div>
  )
}
