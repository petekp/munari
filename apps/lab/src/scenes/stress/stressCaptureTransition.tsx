// Stress capture transition — a card's content changed over and over while a
// capture transition covers it.
//
// The law: `start` applies each update exactly once, in request order, and an
// update waits until the effect's cover mesh has drawn a capture of the
// outgoing state on screen (decisions.md #25, #77). A request that no effect
// accepts applies at the queue bound of one second, not before and not never
// (#77). The page keeps the live content throughout, so the card's React
// mount, field node and typed note survive every run (#45).
//
// The fault this guards: on HTML-in-canvas a paint receipt can arrive before
// the canvas copy completes, so a run that trusted the receipt alone drew the
// previous capture and applied its update under an uncovered card (#60).
//
// Ownership: the harness judges; this section owns the fixture. The cover is
// a reduced copy of Postcard's stamp (`PostcardStamp.tsx`): it copies each
// borrowed frame into an atlas, because a frame's texture is reused after
// `copy` returns, and draws it over the card's page box.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { SurfaceCanvas, useCaptureTransition, type CaptureTransition } from '@petepetrash/munari'
import {
  createVisualCopy, useCaptureTransitionEffect,
  type CaptureTransitionRun, type CaptureTransitionSnapshot,
} from '@petepetrash/munari/advanced'
import { HalfFloatType, PlaneGeometry, RenderTarget, Vector4, type Mesh } from 'three'
import { MeshBasicNodeMaterial, WebGPURenderer } from 'three/webgpu'
import { mix, positionGeometry, smoothstep, texture, uniform, uv, vec2, vec4 } from 'three/tsl'
import { createCaptureCopy } from '../../lib/captureCopy'
import {
  BLOCK_CENTER_Y, CARD_COLORS, CARD_HEIGHT, CARD_WIDTH, createCardRecords, retentionFaults, StressCard, typeNotes,
  type CardColor, type CardRecord,
} from './stressCard'
import { checkFaults } from './stressFaults'
import { useStressScript, type StressContext, type StressSectionProps } from './stressHarness'
import { drewColor } from './stressPixels'
import { sampleRendered } from './stressThreeFrame'

const CANVAS_ID = 'stress-capture-transition'
const READY_LIMIT_MS = 10_000
// Updates per pressure step, each requested once the run before it has begun,
// so none waits in the queue past its bound (QUEUE_BOUND_MS).
const PACED_UPDATES_PER_PRESSURE = 3
// Updates requested one per frame behind a running cover. The queue's first
// waiting request is flushed with everything behind it at the bound (#77), so
// this many must still each run once and in order.
const QUEUED_UPDATES = 8
// The cover's play time in the burst: short, so the burst stays inside the
// section's budget. A 320 ms wipe is Postcard's (#77); this is a quarter of it.
const BURST_COVER_MS = 80
// The cover's play time while its pixels are read: long enough that four read
// frames end at a progress where the cover still shows the outgoing state.
const READ_COVER_MS = 600
// A burst of K updates plays K covers, each with its capture frames; ten
// seconds is far above that for any K the pressure cap allows.
const BURST_LIMIT_MS = 20_000
// The queue's bound on a request nobody accepts (QUEUED_REQUEST_LIMIT_MS, #77).
const QUEUE_BOUND_MS = 1000
// A timer fires within one frame and the queue checks on frames, so the update
// lands within a few frames of the bound; 500 ms is far above that.
const QUEUE_SLACK_MS = 500
// A held request applies at the bound and not earlier: 900 ms leaves 100 ms
// for the timer to fire before the queue starts counting.
const QUEUE_EARLIEST_MS = 900

export const CHECKS = [
  'canvas ready',
  'createVisualCopy copies the card without a refusal',
  'every update runs once, in request order',
  'each update waits for a cover draw of its outgoing capture',
  'the page keeps the live content through every transition',
  'the page ends in the state of the last request',
  'the cover draws the outgoing capture over the card',
  'the cover leaves the card once the run ends',
  'a request nobody accepts applies at the queue bound',
] as const

interface CoverRig {
  durationMs: number
  holdAccept: boolean
  draws: number
  refusals: number
  runs: number
  began: boolean
  active: boolean
}

function colorFor(index: number): CardColor {
  return index % 2 === 0 ? 'after' : 'before'
}

function snapshotOf(card: HTMLElement, rig: CoverRig): CaptureTransitionSnapshot | null {
  const visual = createVisualCopy(card)
  if (visual.refused !== undefined) {
    rig.refusals += 1
    return null
  }
  const element = document.createElement('div')
  element.style.cssText = `width:${CARD_WIDTH}px;height:${CARD_HEIGHT}px;padding:0`
  element.append(visual.node)
  return { element, size: [CARD_WIDTH, CARD_HEIGHT] }
}

function coverResources() {
  const atlas = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false })
  const copy = createCaptureCopy()
  const geometry = new PlaneGeometry()
  const material = new MeshBasicNodeMaterial({ depthWrite: false, depthTest: false, toneMapped: false })
  const rect = uniform(new Vector4())
  const progress = uniform(0)
  const inset = uniform(0.25)
  const map = texture(atlas.texture)
  const tile = vec2(uv().x.mul(0.5).clamp(inset, inset.oneMinus().sub(0.5)), uv().y)
  const before = map.sample(tile)
  const after = map.sample(tile.add(vec2(0.5, 0)))
  const edge = progress.mul(1.2).sub(uv().x)
  material.outputNode = mix(before, after, smoothstep(0.02, 0.16, edge))
  material.vertexNode = vec4(positionGeometry.xy.mul(rect.zw).add(rect.xy), 0.5, 1)
  return { atlas, copy, geometry, material, rect, progress, inset }
}

const ignoreRaycast = () => {}

interface ActiveCover {
  card: HTMLElement
  visible: boolean
  began: number | null
}

function Cover({ transition, rig }: { transition: CaptureTransition; rig: CoverRig }) {
  const gl = useThree((state) => state.gl)
  const invalidate = useThree((state) => state.invalidate)
  const [resources] = useState(coverResources)
  const mesh = useRef<Mesh>(null)
  const active = useRef<ActiveCover | null>(null)
  if (!(gl instanceof WebGPURenderer)) throw new Error('The cover requires SurfaceCanvas')

  useEffect(() => () => {
    resources.atlas.dispose()
    resources.copy.dispose()
    resources.geometry.dispose()
    resources.material.dispose()
  }, [resources])

  const { cover } = useCaptureTransitionEffect(transition, {
    accept: ({ target: card }): CaptureTransitionRun | 'wait' | 'skip' => {
      if (rig.holdAccept || active.current) return 'wait'
      const before = snapshotOf(card, rig)
      if (!before) return 'skip'
      const run: ActiveCover = { card, visible: false, began: null }
      active.current = run
      rig.runs += 1
      rig.active = true
      rig.began = false
      return {
        before,
        after: () => (card.isConnected ? snapshotOf(card, rig) : null),
        copy: (frame, side) => {
          const incoming = side === 'after'
          if (!incoming) {
            const ratio = Math.min(gl.getPixelRatio(), 2)
            resources.atlas.setSize(2 * Math.ceil(frame.width * ratio), Math.ceil(frame.height * ratio))
            resources.inset.value = 0.5 / resources.atlas.width
          }
          const width = resources.atlas.width / 2
          resources.atlas.viewport.set(incoming ? width : 0, 0, width, resources.atlas.height)
          resources.copy.render(gl, resources.atlas, frame.texture, !incoming)
          if (!incoming) run.visible = true
        },
        ready: () => {
          run.began = performance.now()
          rig.began = true
          invalidate()
        },
        abort: () => {
          if (active.current === run) active.current = null
          rig.active = false
          if (mesh.current) mesh.current.visible = false
          invalidate()
        },
      }
    },
    finish: () => {
      active.current = null
      rig.active = false
      if (mesh.current) mesh.current.visible = false
      invalidate()
    },
  })

  useFrame(() => {
    const element = mesh.current
    if (!element) return
    const run = active.current
    const elapsed = run?.began == null ? 0 : performance.now() - run.began
    if (run && elapsed >= rig.durationMs) {
      active.current = null
      rig.active = false
    }
    element.visible = !!active.current?.visible
    if (run && element.visible) {
      const card = run.card.getBoundingClientRect()
      const canvas = gl.domElement.getBoundingClientRect()
      resources.rect.value.set(
        (2 * (card.left - canvas.left) + card.width) / canvas.width - 1,
        1 - (2 * (card.top - canvas.top) + card.height) / canvas.height,
        2 * card.width / canvas.width,
        2 * card.height / canvas.height,
      )
      resources.progress.value = elapsed / rig.durationMs
    }
    if (active.current) invalidate()
  })

  return (
    <mesh ref={mesh} geometry={resources.geometry} material={resources.material} frustumCulled={false} visible={false}
      renderOrder={100} raycast={ignoreRaycast} {...cover}
      onAfterRender={(renderer, scene, camera, geometry, material) => { rig.draws += 1; cover.onAfterRender(renderer, scene, camera, geometry, material) }} />
  )
}

interface UpdateLog {
  readonly index: number
  readonly draws: number
  readonly at: number
}

interface LogEnv {
  readonly rig: CoverRig
  readonly records: readonly CardRecord[]
  readonly record: CardRecord
  readonly log: readonly UpdateLog[]
  readonly fields: readonly (HTMLInputElement | null)[]
  readonly paced: number
  readonly requests: number
  readonly pacedDraws: number
  readonly limited: boolean
}

function checkLog(ctx: StressContext, env: LogEnv): void {
  const { rig, records, record, log, fields, paced, requests, pacedDraws, limited } = env
    checkFaults(ctx, 'createVisualCopy copies the card without a refusal', rig.refusals === 0 ? [] : [`${rig.refusals} refusals`], `${rig.runs} runs copied the card`)
    const order = log.flatMap((entry, position) => (entry.index === position ? [] : [`position ${position} ran request ${entry.index}`]))
    const countFault = log.length === requests ? [] : [`${log.length} of ${requests} updates ran${limited ? ' before the limit' : ''}`]
    checkFaults(ctx, 'every update runs once, in request order', [...countFault, ...order], `${paced} paced and ${requests - paced} queued updates ran once each, in order`)
    const unwaited = log.slice(0, paced).flatMap((entry, position) => {
      const previous = log[position - 1]?.draws ?? 0
      return entry.draws > previous ? [] : [`update ${entry.index} ran after ${entry.draws} cover draws, the one before it after ${previous}`]
    })
    checkFaults(ctx, 'each update waits for a cover draw of its outgoing capture', unwaited, `${paced} paced updates each followed a new cover draw (${pacedDraws} in all)`)
    checkFaults(ctx, 'the page keeps the live content through every transition', retentionFaults(records, fields), `one card through ${requests} updates`)
    const shown = record.block?.style.background ?? ''
    const expected = colorFor(requests - 1)
    const finalColor = shown.replace(/\s/g, '') === `rgb(${CARD_COLORS[expected].join(',')})`
    checkFaults(ctx, 'the page ends in the state of the last request', finalColor ? [] : [`block shows ${shown}, expected ${expected}`], `block shows ${expected}`)

}

interface CoverEnv {
  readonly rig: CoverRig
  readonly transition: CaptureTransition
  readonly target: HTMLElement
  readonly gl: WebGPURenderer
  readonly canvas: HTMLCanvasElement
  readonly log: readonly UpdateLog[]
  readonly requests: number
  readonly update: (index: number) => () => void
}

async function checkCover(ctx: StressContext, env: CoverEnv): Promise<void> {
  const { rig, transition, target, gl, canvas, log, requests, update } = env
    rig.durationMs = READ_COVER_MS
    const outgoing = colorFor(requests - 1)
    const incoming = colorFor(requests)
    const sinceRuns = rig.runs
    transition.start(target, update(requests))
    const began = await ctx.until(() => rig.runs > sinceRuns && rig.began && log.length > requests, BURST_LIMIT_MS)
    const box = target.getBoundingClientRect()
    const read = began ? await sampleRendered(gl, canvas, (pixels) => pixels(box.left + box.width / 2, box.top + BLOCK_CENTER_Y)) : null
    const coverFaults = read === null
      ? ['the run never began, or no frame was read']
      : drewColor(read, CARD_COLORS[outgoing], CARD_COLORS[incoming]) ? [] : [`the cover drew rgba(${read.join(', ')}), not the outgoing ${outgoing}`]
    checkFaults(ctx, 'the cover draws the outgoing capture over the card', coverFaults, `the card's block read ${outgoing} while the page already held ${incoming}`)

    const ended = await ctx.until(() => !rig.active, BURST_LIMIT_MS)
    await ctx.frames(3)
    const bare = ended ? await sampleRendered(gl, canvas, (pixels) => pixels(box.left + box.width / 2, box.top + BLOCK_CENTER_Y)) : null
    const leftFaults = bare === null ? ['the run never ended'] : bare[3] === 0 ? [] : [`rgba(${bare.join(', ')}) still drawn over the card`]
    checkFaults(ctx, 'the cover leaves the card once the run ends', leftFaults, 'the canvas is transparent over the card')

}

async function checkHeld(ctx: StressContext, env: Omit<CoverEnv, 'gl' | 'canvas'>): Promise<void> {
  const { rig, transition, target, log, requests, update } = env
    rig.holdAccept = true
    const heldIndex = requests + 1
    const startedAt = performance.now()
    transition.start(target, update(heldIndex))
    const applied = await ctx.until(() => log.some((entry) => entry.index === heldIndex), QUEUE_BOUND_MS + 2 * QUEUE_SLACK_MS)
    const heldEntry = log.find((entry) => entry.index === heldIndex)
    rig.holdAccept = false
    const waited = heldEntry ? heldEntry.at - startedAt : null
    const heldFaults = !applied || waited === null
      ? [`the update had not applied after ${QUEUE_BOUND_MS + 2 * QUEUE_SLACK_MS} ms`]
      : [
        ...(waited < QUEUE_EARLIEST_MS ? [`applied after ${Math.round(waited)} ms, before the bound`] : []),
        ...(waited > QUEUE_BOUND_MS + QUEUE_SLACK_MS ? [`applied after ${Math.round(waited)} ms, past the bound`] : []),
        ...(log.filter((entry) => entry.index === heldIndex).length === 1 ? [] : ['applied more than once']),
      ]
    checkFaults(ctx, 'a request nobody accepts applies at the queue bound', heldFaults, `applied once after ${Math.round(waited ?? 0)} ms`)
}

export default function CaptureTransitionSection({ ctx, finish }: StressSectionProps) {
  const paced = PACED_UPDATES_PER_PRESSURE * ctx.pressure
  const requests = paced + QUEUED_UPDATES
  const records = useMemo(() => createCardRecords(1), [])
  const transition = useCaptureTransition({ reducedMotion: 'play' })
  const rig = useMemo<CoverRig>(() => ({ durationMs: BURST_COVER_MS, holdAccept: false, draws: 0, refusals: 0, runs: 0, began: false, active: false }), [])
  const card = useRef<HTMLDivElement>(null)
  const canvasHost = useRef<HTMLDivElement>(null)
  const renderer = useRef<WebGPURenderer | null>(null)
  const [color, setColor] = useState<CardColor>('before')
  const record = records[0]

  useStressScript(ctx, finish, async () => {
    const ready = await ctx.until(() => renderer.current !== null && card.current !== null && record?.field !== null, READY_LIMIT_MS)
    ctx.check('canvas ready', ready, ready ? 'onCreated fired and the card mounted' : `not ready in ${READY_LIMIT_MS} ms`)
    const target = card.current
    const gl = renderer.current
    const canvas = canvasHost.current?.querySelector('canvas')
    if (!ready || !target || !gl || !canvas || !record) return
    typeNotes(records)
    const fields = records.map((entry) => entry.field)
    const log: UpdateLog[] = []
    const update = (index: number) => () => {
      log.push({ index, draws: rig.draws, at: performance.now() })
      setColor(colorFor(index))
    }

    for (let index = 0; index < paced && !ctx.signal.aborted; index++) {
      const runsBefore = rig.runs
      transition.start(target, update(index))
      await ctx.until(() => rig.runs > runsBefore, BURST_LIMIT_MS)
    }
    const pacedDone = await ctx.until(() => log.length >= paced && !rig.active, BURST_LIMIT_MS)
    await ctx.frames(2)
    const pacedDraws = rig.draws
    for (let index = paced; index < requests && !ctx.signal.aborted; index++) {
      transition.start(target, update(index))
      await ctx.frames(1)
    }
    const burstDone = await ctx.until(() => log.length >= requests && !rig.active, BURST_LIMIT_MS)
    await ctx.frames(2)

    checkLog(ctx, { rig, records, record, log, fields, paced, requests, pacedDraws, limited: !(pacedDone && burstDone) })
    await checkCover(ctx, { rig, transition, target, gl, canvas, log, requests, update })
    await checkHeld(ctx, { rig, transition, target, log, requests, update })
  })

  return (
    <div className="stress-grid">
      <div ref={card} style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}>
        {record ? <StressCard index={0} color={color} record={record} /> : null}
      </div>
      <div ref={canvasHost}>
        <SurfaceCanvas id={CANVAS_ID} softwareRendering="allow" gl={{ alpha: true }} frameloop="always"
          style={{ position: 'fixed', inset: 0 }}
          onCreated={(state) => {
            state.gl.setClearAlpha(0)
            if (state.gl instanceof WebGPURenderer) renderer.current = state.gl
          }}>
          <Cover transition={transition} rig={rig} />
        </SurfaceCanvas>
      </div>
    </div>
  )
}
