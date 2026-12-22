// Stress renderer switch — one retained card handed between a three.js canvas
// and a `/gpu` canvas through page targets while a handoff runs.
//
// The law: retained content outlives the renderer that shows it. A page
// target moves the Surface's page layout between slots without remounting
// (decisions.md #45), and a renderer that takes the content over draws it as
// it stands after the switch (#65) and lands it back in the slot it now
// occupies (#28).
//
// Ownership: the harness judges; this section owns the fixture. The card is
// rendered once, by a portal into a holder element the section keeps for the
// whole run, so no switch can remount it. Each phase mounts one binding's
// Surfaces and canvas, and the holder moves into them. Phase one and three use
// the root entry, phase two uses `/gpu`. A switch happens while the previous
// phase's cards are landing.

import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  createPageTarget, createSurface, Surface, SurfaceCanvas, usePageTarget,
  type PageTarget, type SurfacePresentation,
} from '@petepetrash/munari'
import {
  createPageTarget as createGpuPageTarget, Surface as GpuSurface, SurfaceCanvas as GpuSurfaceCanvas,
  usePageTarget as useGpuPageTarget,
} from '@petepetrash/munari/gpu'
import {
  BLOCK_CENTER_Y, CARD_COLORS, CARD_HEIGHT, CARD_WIDTH, createCardRecords, retentionFaults, StressCard, typeNotes,
  type CardColor, type CardRecord,
} from './stressCard'
import { checkFaults } from './stressFaults'
import { drawAndRead } from './stressGpuFrame'
import { useStressScript, type StressContext, type StressSectionProps } from './stressHarness'
import { drewColor, type CanvasRead } from './stressPixels'
import { sampleRendered } from './stressThreeFrame'

const THREE_CANVAS_ID = 'stress-switch-three'
const GPU_CANVAS_ID = 'stress-switch-gpu'
// Cards per pressure step: enough that a switch carries several lifts in one
// frame, few enough that the section stays inside its time budget.
const CARDS_PER_PRESSURE = 2
const READY_LIMIT_MS = 10_000
const SETTLE_LIMIT_MS = 15_000
// Frames the scene rests before a read, so the read follows a settled draw.
const REST_FRAMES = 3
// Frames a landing runs before the next phase replaces its renderer: long
// enough that the landing has begun, short enough that it has not ended.
const LANDING_HEAD_START_FRAMES = 2

type Binding = 'three' | 'gpu'
const PHASES: readonly Binding[] = ['three', 'gpu', 'three']

export const CHECKS = [
  'every phase mounts its canvas',
  'every renderer reaches the scene with the retained content',
  'each renderer draws the content in the color it holds after the switch',
  'a page target move keeps the drawn content at its new cell',
  'content keeps its mount, field node and typed note across every switch',
  'the content lands in its page cell after the last switch',
] as const

interface Rig {
  readonly phase: number
  readonly binding: Binding
  readonly slots: React.RefObject<(HTMLDivElement | null)[]>
  readonly presentations: React.RefObject<(SurfacePresentation | undefined)[]>
  readonly ready: React.RefObject<boolean>
  readonly renderer: React.RefObject<{ render(...args: never[]): void } | null>
  readonly canvasHost: React.RefObject<HTMLDivElement | null>
  setRequested(inScene: boolean): void
  setFrameloop(mode: 'manual' | 'always'): void
}

interface StageProps {
  readonly phase: number
  readonly binding: Binding
  readonly holders: readonly HTMLDivElement[]
  readonly rotation: number
  readonly rigRef: React.RefObject<Rig | null>
}

function HolderMount({ holder }: { holder: HTMLDivElement }) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    host.current?.appendChild(holder)
  })
  return <div ref={host} />
}

function cardAt(position: number, rotation: number, count: number): number {
  return (position + rotation) % count
}

function Stage({ phase, binding, holders, rotation, rigRef }: StageProps) {
  const count = holders.length
  const anchorThree = usePageTarget()
  const anchorGpu = useGpuPageTarget()
  const targets = useMemo<PageTarget[]>(() => holders.map((_, index) => {
    if (index === 0) return binding === 'three' ? anchorThree : anchorGpu
    return binding === 'three' ? createPageTarget() : createGpuPageTarget()
  }), [holders, binding, anchorThree, anchorGpu])
  const handles = useMemo(() => holders.map((_, index) => createSurface(`switch-${index}`)), [holders])
  const slots = useRef<(HTMLDivElement | null)[]>([])
  const presentations = useRef<(SurfacePresentation | undefined)[]>([])
  const ready = useRef(false)
  const renderer = useRef<{ render(...args: never[]): void } | null>(null)
  const canvasHost = useRef<HTMLDivElement>(null)
  const [requested, setRequested] = useState(false)
  const [frameloop, setFrameloop] = useState<'manual' | 'always'>('always')
  useEffect(() => {
    const rig: Rig = { phase, binding, slots, presentations, ready, renderer, canvasHost, setRequested, setFrameloop }
    rigRef.current = rig
    return () => { if (rigRef.current === rig) rigRef.current = null }
  }, [phase, binding, rigRef])

  return (
    <div className="stress-grid">
      {holders.map((holder, index) => (
        <div key={index} style={{ display: 'contents' }}>
          {binding === 'three' ? (
            <Surface.Root surface={handles[index]} canvasId={THREE_CANVAS_ID} inScene={requested}
              onPresentationChange={(value) => { presentations.current[index] = value }}>
              <Surface.HTML target={targets[index]}>
                <HolderMount holder={holder} />
              </Surface.HTML>
            </Surface.Root>
          ) : (
            <GpuSurface canvasId={GPU_CANVAS_ID} inScene={requested} exclusive placement="match-dom" target={targets[index]}
              onPresentationChange={(value) => { presentations.current[index] = value }}>
              <HolderMount holder={holder} />
            </GpuSurface>
          )}
        </div>
      ))}
      {holders.map((_, position) => {
        const target = targets[cardAt(position, rotation, count)]
        return (
          <div key={position} className="stress-cell" style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}
            ref={(element) => { slots.current[position] = element; target?.ref(element) }} />
        )
      })}
      <div ref={canvasHost}>
        {binding === 'three' ? (
          <SurfaceCanvas id={THREE_CANVAS_ID} frameloop="always" pointerMode="surfaces" softwareRendering="allow"
            style={{ position: 'fixed', inset: 0 }}
            onCreated={(state) => { renderer.current = state.gl; ready.current = true }}>
            {handles.map((handle, index) => (
              <Surface.Scene key={index} surface={handle}>
                <Surface.Mesh surface={handle} placement="match-dom" />
              </Surface.Scene>
            ))}
          </SurfaceCanvas>
        ) : (
          <GpuSurfaceCanvas id={GPU_CANVAS_ID} frameloop={frameloop} pointerMode="surfaces" softwareRendering="allow"
            style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }} onReady={() => { ready.current = true }} />
        )}
      </div>
    </div>
  )
}

function slotOf(rig: Rig, card: number, rotation: number, count: number): DOMRect | null {
  return rig.slots.current[(((card - rotation) % count) + count) % count]?.getBoundingClientRect() ?? null
}

async function readCanvas<T>(rig: Rig, sample: (read: CanvasRead) => T): Promise<T | null> {
  const canvas = rig.canvasHost.current?.querySelector<HTMLCanvasElement>('canvas')
  if (!canvas) return null
  if (rig.binding === 'three') {
    const gl = rig.renderer.current
    return gl ? sampleRendered(gl, canvas, sample) : null
  }
  rig.setFrameloop('manual')
  await new Promise((resolve) => requestAnimationFrame(resolve))
  const read = await drawAndRead(GPU_CANVAS_ID, canvas)
  rig.setFrameloop('always')
  return read ? sample(read) : null
}

function colorFaults(rig: Rig, rotation: number, count: number, expected: CardColor, other: CardColor, label: string): Promise<string[]> {
  return readCanvas(rig, (read) => Array.from({ length: count }, (_, card) => {
    const box = slotOf(rig, card, rotation, count)
    if (!box) return `${label}: card ${card} has no slot`
    const pixel = read(box.left + box.width / 2, box.top + BLOCK_CENTER_Y)
    return drewColor(pixel, CARD_COLORS[expected], CARD_COLORS[other]) ? null : `${label}: card ${card} drew rgba(${pixel.join(', ')}), not ${expected}`
  }).flatMap((fault) => (fault ? [fault] : []))).then((faults) => faults ?? [`${label}: no frame to read`])
}

function landingFaults(rig: Rig, records: readonly CardRecord[], rotation: number): string[] {
  const count = records.length
  return records.flatMap((record, card) => {
    const slot = slotOf(rig, card, rotation, count)
    const block = record.block?.getBoundingClientRect()
    if (!slot || !block || block.width === 0) return [`card ${card} has no page box`]
    const inside = block.left >= slot.left - 1 && block.right <= slot.right + 1 && block.top >= slot.top - 1 && block.bottom <= slot.bottom + 1
    return inside ? [] : [`card ${card} sits outside its slot`]
  })
}

interface Findings {
  readonly mounted: string[]
  readonly reached: string[]
  readonly drawn: string[]
  readonly moved: string[]
}

async function runPhase(ctx: StressContext, rig: Rig, records: readonly CardRecord[], expected: CardColor, rotationRef: { value: number }, rotate: () => void, found: Findings): Promise<boolean> {
  const count = records.length
  const label = `phase ${rig.phase + 1} (${rig.binding === 'three' ? 'three.js' : '/gpu'})`
  const ready = await ctx.until(() => rig.ready.current, READY_LIMIT_MS)
  if (!ready) { found.mounted.push(`${label}: no canvas in ${READY_LIMIT_MS} ms`); return false }
  await ctx.frames(2)
  rig.setRequested(true)
  const inScene = await ctx.until(() => Array.from({ length: count }, (_, index) => rig.presentations.current[index]).every((value) => value === 'scene'), SETTLE_LIMIT_MS)
  if (!inScene) {
    found.reached.push(`${label}: ${rig.presentations.current.map((value) => value ?? 'null').join(',')}`)
    return false
  }
  await ctx.frames(REST_FRAMES)
  const other: CardColor = expected === 'before' ? 'after' : 'before'
  found.drawn.push(...await colorFaults(rig, rotationRef.value, count, expected, other, label))
  rotate()
  await ctx.frames(REST_FRAMES)
  found.moved.push(...await colorFaults(rig, rotationRef.value, count, expected, other, `${label} after the slots rotated`))
  return true
}

export default function RendererSwitchSection({ ctx, finish }: StressSectionProps) {
  const count = CARDS_PER_PRESSURE * ctx.pressure
  const records = useMemo(() => createCardRecords(count), [count])
  const holders = useMemo(() => Array.from({ length: count }, () => document.createElement('div')), [count])
  const rigRef = useRef<Rig | null>(null)
  const [phase, setPhase] = useState(0)
  const [rotation, setRotation] = useState(0)
  const [color, setColor] = useState<CardColor>('before')

  useStressScript(ctx, finish, async () => {
    const found: Findings = { mounted: [], reached: [], drawn: [], moved: [] }
    const rotationRef = { value: 0 }
    const rotate = () => { rotationRef.value += 1; setRotation(rotationRef.value) }
    let fields: (HTMLInputElement | null)[] = []
    let finalRig: Rig | null = null
    let expected: CardColor = 'before'
    for (let index = 0; index < PHASES.length && !ctx.signal.aborted; index++) {
      setPhase(index)
      const mounted = await ctx.until(() => rigRef.current?.phase === index, READY_LIMIT_MS)
      const rig = rigRef.current
      if (!mounted || !rig) { found.mounted.push(`phase ${index + 1} never mounted`); continue }
      if (index === 0) {
        await ctx.until(() => records.every((record) => record.field !== null), READY_LIMIT_MS)
        typeNotes(records)
        fields = records.map((record) => record.field)
      }
      const reached = await runPhase(ctx, rig, records, expected, rotationRef, rotate, found)
      finalRig = rig
      if (index < PHASES.length - 1) {
        rig.setRequested(false)
        await ctx.frames(LANDING_HEAD_START_FRAMES)
        if (reached && index === 0) { expected = 'after'; setColor('after') }
      }
    }
    checkFaults(ctx, 'every phase mounts its canvas', found.mounted, `${PHASES.length} phases each created a canvas`)
    checkFaults(ctx, 'every renderer reaches the scene with the retained content', found.reached, `${PHASES.length} phases showed ${count} cards in the scene`)
    checkFaults(ctx, 'each renderer draws the content in the color it holds after the switch', found.drawn, `${PHASES.length} phases drew ${count} cards in the expected color`)
    checkFaults(ctx, 'a page target move keeps the drawn content at its new cell', found.moved, `${PHASES.length} phases drew ${count} cards at their rotated cells`)
    checkFaults(ctx, 'content keeps its mount, field node and typed note across every switch', retentionFaults(records, fields), `${count} cards through ${PHASES.length - 1} switches`)
    if (!finalRig) {
      ctx.check('the content lands in its page cell after the last switch', false, 'no phase mounted')
      return
    }
    finalRig.setRequested(false)
    const landed = await ctx.until(() => Array.from({ length: count }, (_, card) => finalRig.presentations.current[card]).every((value) => value === 'page'), SETTLE_LIMIT_MS)
    const faults = landed ? landingFaults(finalRig, records, rotationRef.value) : [`Surfaces never landed: ${finalRig.presentations.current.map((value) => value ?? 'null').join(',')}`]
    checkFaults(ctx, 'the content lands in its page cell after the last switch', faults, `${count} cards sit in their cells`)
  })

  return (
    <>
      {holders.map((holder, index) => {
        const record = records[index]
        return record ? createPortal(<StressCard index={index} color={color} record={record} />, holder, String(index)) : null
      })}
      <Stage key={phase} phase={phase} binding={PHASES[phase] ?? 'three'} holders={holders} rotation={rotation} rigRef={rigRef} />
    </>
  )
}
