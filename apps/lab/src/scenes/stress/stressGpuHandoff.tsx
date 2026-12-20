// Stress /gpu handoff — many `/gpu` Surfaces on one canvas, lifted and
// returned on every frame, with their content changed mid-lift.
//
// The law: after any sequence of requests, each Surface settles where its
// last request put it (decisions.md #28), an exclusive Surface reports
// 'page' or 'scene' and never null while a non-exclusive one reports null
// until the scene draws it (#117), the drawn copy shows the content as it
// stood after the change (#65: a lift releases the page only onto pixels
// read after the lift began), and the retained content keeps its React
// mount, its field node and its typed value (#45).
//
// Ownership: the harness judges; this section owns the fixture and its
// checks. Even cards are exclusive and placed by their page slot; odd cards
// are non-exclusive, placed by `matchDomPose` over their page cell.

import { useMemo, useRef, useState } from 'react'
import {
  getGpuHostStats, matchDomPose, requestGpuFrame, settleGpuFrames, Surface, SurfaceCanvas,
  type SurfaceFrameContext, type SurfacePresentation, type SurfaceStatus,
} from '@petepetrash/munari/gpu'
import {
  BLOCK_CENTER_Y, CARD_COLORS, CARD_HEIGHT, CARD_WIDTH, createCardRecords, retentionFaults, StressCard, typeNotes,
  type CardColor,
} from './stressCard'
import { drawAndRead } from './stressGpuFrame'
import { useStressScript, type StressSectionProps } from './stressHarness'
import { drewColor } from './stressPixels'

const CANVAS_ID = 'stress-gpu-handoff'
// Cards per pressure step: 4 at pressure 1 and 32 at the cap of 8, enough
// that a canvas carries more lifts in one frame than any lab demo does.
const CARDS_PER_PRESSURE = 4
// Frames of alternating requests per pressure step.
const TOGGLE_FRAMES_PER_PRESSURE = 6
const READY_LIMIT_MS = 10_000
const SETTLE_LIMIT_MS = 15_000
// With no transition driver the crossing ramp is a step: 'gl' stands at 1 the
// frame after release (crossing.ts `crossingFrame`), so two seconds is many
// frames of margin even on a throttled page.
const TRANSITION_END_LIMIT_MS = 2_000
// Manual steps a settle may take: two seconds of 16 ms steps. A driverless
// lift is a step, so its work ends within a few frames; the cap bounds a fault.
const SETTLE_STEPS = 120

export const CHECKS = [
  'canvas ready',
  'every Surface reaches the scene after alternating requests',
  'isTransitioning ends once every Surface is in the scene',
  'an exclusive Surface never reports a null presentation',
  'a non-exclusive Surface never reports page',
  'content keeps its mount, field node and typed note through every lift',
  'a settle on a demand canvas steps nothing',
  'a manual step draws a frame to read',
  'every drawn copy shows the color set after its lift began',
  'a manual settle steps until no work is claimed',
  'every Surface lands back on the page',
  'the canvas holds no work once landed',
] as const

function isExclusive(index: number): boolean {
  return index % 2 === 0
}

function describeStatuses(statuses: readonly (SurfaceStatus | null)[], failing: (status: SurfaceStatus | null) => boolean): string {
  return statuses
    .map((status, index) => ({ index, status }))
    .filter(({ status }) => failing(status))
    .slice(0, 6)
    .map(({ index, status }) => `card ${index}: ${status ? `${status.presentation ?? 'null'}${status.isTransitioning ? ' moving' : ''} ${status.waitingFor ?? status.reason ?? ''}` : 'no status'}`)
    .join('; ')
}

export default function GpuHandoffSection({ ctx, finish }: StressSectionProps) {
  const count = CARDS_PER_PRESSURE * ctx.pressure
  const records = useMemo(() => createCardRecords(count), [count])
  const statuses = useRef<(SurfaceStatus | null)[]>(Array.from({ length: count }, () => null))
  const presentations = useRef<SurfacePresentation[][]>(Array.from({ length: count }, () => []))
  // Each card's page cell: where match-dom places an exclusive card and the
  // stand-in box a non-exclusive one is posed over. The held content itself
  // may sit elsewhere; snapDOM moves an exclusive card's content offscreen.
  const cells = useRef<(HTMLDivElement | null)[]>([])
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
    const fields = records.map((record) => record.field)

    const toggles = TOGGLE_FRAMES_PER_PRESSURE * ctx.pressure
    for (let frame = 0; frame < toggles && !ctx.signal.aborted; frame++) {
      setRequests(Array.from({ length: count }, (_, index) => (frame + index) % 2 === 0))
      await ctx.frames(1)
    }
    setRequests(Array.from({ length: count }, () => true))
    await ctx.frames(1)
    setColor('after')

    const inScene = await ctx.until(() => statuses.current.every((status) => status?.presentation === 'scene'), SETTLE_LIMIT_MS)
    ctx.check('every Surface reaches the scene after alternating requests', inScene, inScene
      ? `${count} statuses report scene after ${toggles} frames of flips`
      : describeStatuses(statuses.current, (status) => status?.presentation !== 'scene'))
    const stopped = await ctx.until(() => statuses.current.every((status) => status?.presentation === 'scene' && !status.isTransitioning), TRANSITION_END_LIMIT_MS)
    ctx.check('isTransitioning ends once every Surface is in the scene', stopped, stopped
      ? `${count} statuses report not moving`
      : describeStatuses(statuses.current, (status) => Boolean(status?.isTransitioning)))

    const nullWhileExclusive = presentations.current.flatMap((log, index) => (isExclusive(index) && log.includes(null) ? [index] : []))
    ctx.check('an exclusive Surface never reports a null presentation', nullWhileExclusive.length === 0, nullWhileExclusive.length === 0 ? `${count / 2} exclusive cards` : `cards ${nullWhileExclusive.join(', ')}`)
    const pageWhileShared = presentations.current.flatMap((log, index) => (!isExclusive(index) && log.includes('page') ? [index] : []))
    ctx.check('a non-exclusive Surface never reports page', pageWhileShared.length === 0, pageWhileShared.length === 0 ? `${count / 2} non-exclusive cards` : `cards ${pageWhileShared.join(', ')}`)

    const lost = retentionFaults(records, fields)
    ctx.check('content keeps its mount, field node and typed note through every lift', lost.length === 0, lost.length === 0 ? `${count} cards` : lost.slice(0, 6).join('; '))

    const demandSettle = settleGpuFrames(CANVAS_ID)
    ctx.check('a settle on a demand canvas steps nothing', demandSettle.steps === 0 && !demandSettle.settled,
      `${demandSettle.steps} steps, settled ${demandSettle.settled}`)

    setFrameloop('manual')
    await ctx.frames(2)
    const canvas = canvasHost.current?.querySelector('canvas')
    const read = canvas ? await drawAndRead(CANVAS_ID, canvas) : null
    ctx.check('a manual step draws a frame to read', read !== null, read ? 'stepGpuFrame drew' : 'no frame drawn')
    if (read) {
      const wrong: string[] = []
      records.forEach((_, index) => {
        const box = cells.current[index]?.getBoundingClientRect()
        if (!box) return void wrong.push(`card ${index} has no cell`)
        const x = box.left + box.width / 2
        const y = box.top + BLOCK_CENTER_Y
        const pixel = read(x, y)
        if (!drewColor(pixel, CARD_COLORS.after, CARD_COLORS.before)) wrong.push(`card ${index} drew rgba(${pixel.join(', ')})`)
      })
      ctx.check('every drawn copy shows the color set after its lift began', wrong.length === 0, wrong.length === 0 ? `${count} cards read back as the new color` : wrong.slice(0, 6).join('; '))
    }
    const manualSettle = settleGpuFrames(CANVAS_ID, { maxSteps: SETTLE_STEPS })
    ctx.check('a manual settle steps until no work is claimed', manualSettle.settled && manualSettle.workClaims === 0,
      `${manualSettle.steps} steps, settled ${manualSettle.settled}, ${manualSettle.workClaims} work claims`)

    setFrameloop('demand')
    setRequests(Array.from({ length: count }, () => false))
    const returned = await ctx.until(() => statuses.current.every((status, index) => status?.presentation === (isExclusive(index) ? 'page' : null) && !status.isTransitioning), SETTLE_LIMIT_MS)
    ctx.check('every Surface lands back on the page', returned, returned ? 'exclusive cards report page, others null' : statuses.current.map((status) => status?.presentation ?? 'null').join(','))
    const stats = getGpuHostStats(CANVAS_ID)
    ctx.check('the canvas holds no work once landed', stats.workClaims === 0, `work claims ${stats.workClaims}, ${stats.renderCount} renders`)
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
        const card = (
          <Surface canvasId={CANVAS_ID} inScene={requests[index]} exclusive={exclusive} placement={exclusive ? 'match-dom' : 'manual'}
            size={exclusive ? undefined : [CARD_WIDTH, CARD_HEIGHT]} onFrame={onFrame}
            onStatusChange={(status) => { statuses.current[index] = status }}
            onPresentationChange={(presentation) => { presentations.current[index]?.push(presentation) }}>
            <StressCard index={index} color={color} record={record} />
          </Surface>
        )
        return (
          <div key={index} className="stress-cell" ref={(element) => { cells.current[index] = element }} style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}>
            {card}
          </div>
        )
      })}
      <div ref={canvasHost}>
        <SurfaceCanvas id={CANVAS_ID} frameloop={frameloop} pointerMode="surfaces" softwareRendering="allow"
          style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
          onReady={() => { ready.current = true; requestGpuFrame(CANVAS_ID) }} />
      </div>
    </div>
  )
}
