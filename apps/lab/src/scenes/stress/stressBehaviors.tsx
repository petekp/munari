// Stress behaviors — the registry's composed `onFrame` behaviors (a lift
// spring and a pointer tilt) on many `/gpu` Surfaces, retargeted every frame
// while the cards' content changes.
//
// The law: `composeBehaviors` keeps the demand canvas drawing while any
// constituent spring moves and lets it go once every spring settles, so the
// canvas draws no frame at rest (registry/behaviors/compose.ts; a Surface's
// `onFrame` returning true holds the canvas's frame claim). A spring ends at
// the last target it was given. A copy drawn while it tilts shows the content
// as it stood after the change (decisions.md #65).
//
// Ownership: the harness judges; this section owns the fixture. The
// behaviors are the lab's byte-welded copy of registry/behaviors.

import { useMemo, useRef, useState } from 'react'
import {
  getGpuHostStats, requestGpuFrame, Surface, SurfaceCanvas, type SurfaceStatus,
} from '@petepetrash/munari/gpu'
import { composeBehaviors, createLiftBehavior, createPointerTiltBehavior } from '../../behaviors/compose'
import { BLOCK_CENTER_Y, CARD_COLORS, CARD_HEIGHT, CARD_WIDTH, createCardRecords, StressCard, type CardColor } from './stressCard'
import { checkFaults } from './stressFaults'
import { drawAndRead } from './stressGpuFrame'
import { useStressScript, type StressSectionProps } from './stressHarness'
import { drewColor } from './stressPixels'

const CANVAS_ID = 'stress-behaviors'
// Cards per pressure step: 2 at pressure 1, 16 at the cap of 8.
const CARDS_PER_PRESSURE = 2
// Frames of retargeting per pressure step: each frame gives every spring a new target.
const CHURN_FRAMES_PER_PRESSURE = 20
const READY_LIMIT_MS = 10_000
const SCENE_LIMIT_MS = 15_000
// SPRING_FLIGHT and SPRING_SNAPPY settle well inside a second (behaviors/spring.ts);
// three seconds leaves room for a throttled page.
const SETTLE_LIMIT_MS = 3_000
// How long a settled canvas is watched for idle frames: thirty frames at 60 Hz.
const IDLE_WATCH_MS = 500
// The lift's lifted pose keeps the card's center where it was, so a pixel read
// at the page cell's block stays on the block while the card tilts.
const LIFTED_POSE = { x: 0, y: 0, z: 0, rx: -0.05, ry: 0.07 }
const REST_POSE = { x: 0, y: 0, z: 0, rx: 0, ry: 0 }
// Manual frames stepped after the last lift before the read: half a second of
// 60 Hz frames, enough for SPRING_FLIGHT to carry the card well into its tilt.
const TILT_STEPS = 30
// A spring's value counts as at its target within this, in pose units.
const TARGET_TOLERANCE = 1e-3

export const CHECKS = [
  'canvas ready',
  'every Surface reaches the scene',
  'composed behaviors hold the canvas while a spring moves',
  'composed behaviors release the canvas once every spring settles',
  'a settled canvas draws no idle frames',
  'every lift spring ends at its last target',
  'a tilted copy shows the color set during the tilt',
  'every Surface lands back on the page',
] as const

export default function BehaviorsSection({ ctx, finish }: StressSectionProps) {
  const count = CARDS_PER_PRESSURE * ctx.pressure
  const records = useMemo(() => createCardRecords(count), [count])
  const behaviors = useMemo(() => Array.from({ length: count }, () => {
    const lift = createLiftBehavior({ lifted: LIFTED_POSE, rest: REST_POSE })
    const tilt = createPointerTiltBehavior()
    return { lift, tilt, onFrame: composeBehaviors(lift.behavior, tilt.behavior) }
  }), [count])
  const statuses = useRef<(SurfaceStatus | null)[]>(Array.from({ length: count }, () => null))
  const cells = useRef<(HTMLDivElement | null)[]>([])
  const canvasHost = useRef<HTMLDivElement>(null)
  const ready = useRef(false)
  const [inScene, setInScene] = useState(false)
  const [color, setColor] = useState<CardColor>('before')
  const [frameloop, setFrameloop] = useState<'demand' | 'manual'>('demand')

  useStressScript(ctx, finish, async () => {
    const canvasReady = await ctx.until(() => ready.current, READY_LIMIT_MS)
    ctx.check('canvas ready', canvasReady, canvasReady ? 'onReady fired' : `no onReady in ${READY_LIMIT_MS} ms`)
    if (!canvasReady) return
    setInScene(true)
    const reached = await ctx.until(() => statuses.current.every((status) => status?.presentation === 'scene'), SCENE_LIMIT_MS)
    ctx.check('every Surface reaches the scene', reached, reached ? `${count} Surfaces` : statuses.current.map((status) => status?.presentation ?? 'none').join(','))
    if (!reached) return

    const churn = CHURN_FRAMES_PER_PRESSURE * ctx.pressure
    let claimedFrames = 0
    let lastLifted = false
    for (let frame = 0; frame < churn && !ctx.signal.aborted; frame++) {
      lastLifted = frame % 2 === 0
      behaviors.forEach(({ lift, tilt }, index) => {
        lift.setLifted(lastLifted)
        tilt.setPointer(Math.sin(frame + index), Math.cos(frame * 1.7 + index))
      })
      requestGpuFrame(CANVAS_ID)
      if (frame === churn >> 1) setColor('after')
      await ctx.frames(1)
      if (getGpuHostStats(CANVAS_ID).workClaims > 0) claimedFrames += 1
    }
    behaviors.forEach(({ tilt }) => tilt.reset())
    ctx.check('composed behaviors hold the canvas while a spring moves', claimedFrames > churn / 2,
      `the canvas held a work claim on ${claimedFrames} of ${churn} retargeted frames`)

    const released = await ctx.until(() => getGpuHostStats(CANVAS_ID).workClaims === 0, SETTLE_LIMIT_MS)
    const atRelease = getGpuHostStats(CANVAS_ID)
    ctx.check('composed behaviors release the canvas once every spring settles', released,
      released ? 'no work claim once the springs settled' : `${atRelease.workClaims} work claims after ${SETTLE_LIMIT_MS} ms`)
    await ctx.sleep(IDLE_WATCH_MS)
    const idle = getGpuHostStats(CANVAS_ID)
    ctx.check('a settled canvas draws no idle frames', released && idle.renderCount === atRelease.renderCount,
      `${idle.renderCount - atRelease.renderCount} frames drawn in ${IDLE_WATCH_MS} ms at rest`)

    const target = lastLifted ? LIFTED_POSE : REST_POSE
    const offTarget = behaviors.flatMap(({ lift }, index) => {
      const values = lift.values()
      const off = (['x', 'y', 'z', 'rx', 'ry'] as const).filter((key) => Math.abs(values[key] - target[key]) > TARGET_TOLERANCE)
      return off.length ? [`card ${index} ${off.map((key) => `${key} ${values[key].toFixed(4)} not ${target[key]}`).join(', ')}`] : []
    })
    checkFaults(ctx, 'every lift spring ends at its last target', offTarget, `${count} lift springs at the ${lastLifted ? 'lifted' : 'rest'} pose`)

    behaviors.forEach(({ lift }) => lift.setLifted(true))
    setFrameloop('manual')
    await ctx.frames(2)
    const canvas = canvasHost.current?.querySelector('canvas')
    let read = null
    for (let step = 0; step < TILT_STEPS && canvas; step++) read = await drawAndRead(CANVAS_ID, canvas)
    const wrong = read ? records.flatMap((_, index) => {
      const box = cells.current[index]?.getBoundingClientRect()
      if (!box) return [`card ${index} has no cell`]
      const pixel = read(box.left + box.width / 2, box.top + BLOCK_CENTER_Y)
      return drewColor(pixel, CARD_COLORS.after, CARD_COLORS.before) ? [] : [`card ${index} drew rgba(${pixel.join(', ')})`]
    }) : ['no manual frame drew']
    checkFaults(ctx, 'a tilted copy shows the color set during the tilt', wrong, `${count} tilted cards read back as the new color`)

    setFrameloop('demand')
    setInScene(false)
    const landed = await ctx.until(() => statuses.current.every((status) => status?.presentation === 'page'), SCENE_LIMIT_MS)
    ctx.check('every Surface lands back on the page', landed, landed ? `${count} Surfaces` : statuses.current.map((status) => status?.presentation ?? 'none').join(','))
  })

  return (
    <div className="stress-grid">
      {records.map((record, index) => (
        <div key={index} className="stress-cell" ref={(element) => { cells.current[index] = element }} style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}>
          <Surface canvasId={CANVAS_ID} inScene={inScene} onFrame={behaviors[index]?.onFrame}
            onStatusChange={(status) => { statuses.current[index] = status }}>
            <StressCard index={index} color={color} record={record} />
          </Surface>
        </div>
      ))}
      <div ref={canvasHost}>
        <SurfaceCanvas id={CANVAS_ID} frameloop={frameloop} pointerMode="surfaces" softwareRendering="allow"
          style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
          onReady={() => { ready.current = true; requestGpuFrame(CANVAS_ID) }} />
      </div>
    </div>
  )
}
