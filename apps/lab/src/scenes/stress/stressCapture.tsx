// Stress capture — element and Surface captures whose content changes while
// they copy, read back as the colour the copy actually holds.
//
// The law: a capture catches up to the last content it was asked to follow
// (decisions.md #64, #65), reports `ready` with no copy behind once the content
// rests (#123), and takes a change nobody asked for only when asked (#64). A
// Surface that is not live is frozen from the lift: the scene shows the content
// as lifted until a refresh asks again (#67), and its source root takes CSS the
// content reads (decisions.md #12's source root, docs/scene-surface.md).
//
// The fault this section hunts: a capture that stops at an intermediate colour
// because a copy in flight was dropped when newer content arrived, a revision
// that moves backwards, a copy-behind flag that never clears, and a frozen
// Surface that follows the DOM anyway. The colour is read from the frame's own
// texture image, a 2D source canvas, because a WebGPU canvas is readable only in
// the task that drew it. The Surface that is read is tilted, the pose a lifted
// Surface takes while it is captured.
//
// Ownership: the section owns the content and its colours; the harness owns the
// verdict. Colours differ by more than the sampling tolerance at every step.

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLatest } from '../../lib/useLatest'
import { useFrame } from '@react-three/fiber'
import type { Texture } from 'three'
import {
  CaptureContent, SceneSurface, Surface, SurfaceCanvas, useCaptureFrame, useCaptureHandle, useCaptureStatus, useElementCapture,
  useFreezeSurface, useSurfaceHandle, useSurfaceRefresh, useSurfaceSourceRoot, useSurfaceStatus, useSurfaceTextureOf,
  type CaptureHandle, type ElementCapture, type SurfaceHandle, type SurfaceStatus,
} from '@petepetrash/munari'
import { inspectCapture } from '@petepetrash/munari/advanced'
import { useStressScript, type StressSectionProps } from './stressHarness'

const CONTENT_SIZE: [number, number] = [200, 100]
const STORM_FRAMES_PER_PRESSURE = 24
const SETTLE_LIMIT_MS = 6_000
const SCENE_LIMIT_MS = 15_000
const QUIET_FRAMES = 12
const SAMPLE_GRID = 16
const OPAQUE_ALPHA = 200
// Colours are at least this far apart in some channel; a sample within it is the same colour.
// A copy is premultiplied and resampled, which moves a flat colour by a level or two.
const SAME_COLOUR = 14
// ~30° and ~12°, the pose the native pointer route tilts a Surface to.
const TILT_ROTATION: [number, number, number] = [-0.21, 0.52, 0]

export const CHECKS = [
  'a live capture catches up to the last content after it changed every frame',
  'a capture revision never moves backwards while the content changes',
  'a capture rests as ready with no copy behind, and the hook and inspection agree',
  'an element capture holds an unrequested change and takes a requested one',
  'a Surface is frozen in the scene, holds its content while the DOM changes, and takes a refresh',
  'the source root takes the CSS the content reads',
] as const

type Colour = readonly [number, number, number]

function colourAt(step: number): Colour {
  return [40 + ((step * 37) % 180), 40 + ((step * 91) % 180), 40 + ((step * 53) % 180)]
}

function cssOf(colour: Colour): string {
  return `rgb(${colour[0]}, ${colour[1]}, ${colour[2]})`
}

function closeTo(read: Colour | null, expected: Colour): boolean {
  return read !== null && read.every((channel, index) => Math.abs(channel - (expected[index] ?? 0)) <= SAME_COLOUR)
}

function describe(read: Colour | null): string {
  return read === null ? 'unreadable' : read.join(',')
}

let scratch: CanvasRenderingContext2D | null = null

/** The most common opaque colour of a source image, on a coarse grid; null when the image cannot be drawn. */
function sampleColour(image: CanvasImageSource): Colour | null {
  if (!scratch) {
    const canvas = document.createElement('canvas')
    canvas.width = SAMPLE_GRID
    canvas.height = SAMPLE_GRID
    scratch = canvas.getContext('2d', { willReadFrequently: true })
  }
  if (!scratch) return null
  scratch.clearRect(0, 0, SAMPLE_GRID, SAMPLE_GRID)
  try {
    scratch.drawImage(image, 0, 0, SAMPLE_GRID, SAMPLE_GRID)
  } catch {
    return null
  }
  const { data } = scratch.getImageData(0, 0, SAMPLE_GRID, SAMPLE_GRID)
  const counts = new Map<string, { colour: Colour; count: number }>()
  for (let index = 0; index < data.length; index += 4) {
    if ((data[index + 3] ?? 0) < OPAQUE_ALPHA) continue
    const colour: Colour = [data[index] ?? 0, data[index + 1] ?? 0, data[index + 2] ?? 0]
    const key = colour.map((channel) => channel >> 4).join(',')
    const entry = counts.get(key)
    if (entry) entry.count += 1
    else counts.set(key, { colour, count: 1 })
  }
  let best: { colour: Colour; count: number } | null = null
  for (const entry of counts.values()) if (!best || entry.count > best.count) best = entry
  return best ? best.colour : null
}

function sampleTexture(texture: Texture): Colour | null {
  const { image } = texture
  const drawable = image instanceof HTMLCanvasElement || image instanceof OffscreenCanvas || image instanceof ImageBitmap || image instanceof HTMLImageElement
  return drawable ? sampleColour(image) : null
}

interface FrameProbe {
  colour: Colour | null
  revision: number | null
  revisions: number[]
  frames: number
}

function newProbe(): FrameProbe {
  return { colour: null, revision: null, revisions: [], frames: 0 }
}

function noteTexture(probe: FrameProbe, texture: Texture | null, revision: number | null) {
  probe.frames += 1
  probe.colour = texture ? sampleTexture(texture) : probe.colour
  if (revision !== null && revision !== probe.revision) {
    probe.revision = revision
    probe.revisions.push(revision)
  }
}

function FrameReader({ capture, probe }: { capture: CaptureHandle; probe: FrameProbe }) {
  const read = useCaptureFrame(capture)
  useFrame(() => {
    const frame = read.get()
    noteTexture(probe, frame ? frame.texture : null, frame ? frame.revision : null)
  })
  return null
}

function SurfaceReader({ surface, probe }: { surface: SurfaceHandle; probe: FrameProbe }) {
  const texture = useSurfaceTextureOf(surface)
  useFrame(() => noteTexture(probe, texture, null))
  return null
}

interface SourceRootProbe {
  root: HTMLElement | null
}

function SourceRootReader({ probe }: { probe: SourceRootProbe }) {
  const root = useSurfaceSourceRoot()
  useLayoutEffect(() => {
    probe.root = root
  }, [probe, root])
  return null
}

interface CaptureStatusProbe {
  handle: CaptureHandle | null
  status: ReturnType<typeof useCaptureStatus> | null
}

function StatusReader({ capture, probe }: { capture: CaptureHandle; probe: CaptureStatusProbe }) {
  const status = useCaptureStatus(capture)
  useLayoutEffect(() => {
    probe.handle = capture
    probe.status = status
  }, [capture, probe, status])
  return null
}

function dropsBackwards(revisions: readonly number[]): boolean {
  return revisions.some((revision, index) => index > 0 && revision < (revisions[index - 1] ?? 0))
}

export default function CaptureSection({ ctx, finish }: StressSectionProps) {
  const liveCapture = useCaptureHandle()
  const element = useElementCapture()
  const surface = useSurfaceHandle('stress-capture-surface')
  const sceneSurface = useSurfaceHandle('stress-capture-scene')
  const liveBox = useRef<HTMLDivElement>(null)
  const elementBox = useRef<HTMLDivElement>(null)
  const surfaceBox = useRef<HTMLDivElement>(null)
  const liveProbe = useMemo(newProbe, [])
  const elementProbe = useMemo(newProbe, [])
  const surfaceProbe = useMemo(newProbe, [])
  const sceneProbe = useMemo(newProbe, [])
  const statusProbe = useMemo<CaptureStatusProbe>(() => ({ handle: null, status: null }), [])
  const rootProbe = useMemo<SourceRootProbe>(() => ({ root: null }), [])
  const [inScene, setInScene] = useState(true)
  const frozen = useFreezeSurface(surface)
  const status = useSurfaceStatus(surface)
  const refreshSurface = useSurfaceRefresh(surface)
  const refreshScene = useSurfaceRefresh(sceneSurface)
  const latest = useLatest({ frozen, status, refreshSurface, refreshScene })

  useStressScript(ctx, finish, () => runCapture({
    ctx, latest, boxes: { live: liveBox, element: elementBox, surface: surfaceBox },
    probes: { live: liveProbe, element: elementProbe, surface: surfaceProbe, scene: sceneProbe, status: statusProbe, root: rootProbe },
    handles: { live: liveCapture, element }, setInScene,
  }))

  return (
    <div style={{ position: 'relative', width: 660, height: 360 }}>
      <CaptureContent capture={liveCapture} size={CONTENT_SIZE} live>
        <div ref={liveBox} style={{ width: CONTENT_SIZE[0], height: CONTENT_SIZE[1] }} />
      </CaptureContent>
      <div ref={(node) => { elementBox.current = node; element.ref(node) }} style={{ width: CONTENT_SIZE[0], height: CONTENT_SIZE[1] }} />
      <div style={{ position: 'absolute', left: 300, top: 0, width: CONTENT_SIZE[0], height: CONTENT_SIZE[1] }}>
        <Surface.Root surface={surface} inScene={inScene}>
          <Surface.HTML size={CONTENT_SIZE}>
            <div ref={surfaceBox} style={{ width: CONTENT_SIZE[0], height: CONTENT_SIZE[1] }} />
          </Surface.HTML>
        </Surface.Root>
      </div>
      <SurfaceCanvas orthographic softwareRendering="allow" frameloop="always" dpr={1}
        camera={{ position: [0, 0, 1000], zoom: 1 }} style={{ position: 'absolute', inset: 0 }}>
        <StatusReader capture={liveCapture} probe={statusProbe} />
        <FrameReader capture={liveCapture} probe={liveProbe} />
        <FrameReader capture={element} probe={elementProbe} />
        <Surface.Mesh surface={surface} pointerRoute="auto" placement="manual" rotation={TILT_ROTATION} position={[0, 0, 0]}>
          <planeGeometry args={[CONTENT_SIZE[0], CONTENT_SIZE[1]]} />
          <SurfaceReader surface={surface} probe={surfaceProbe} />
        </Surface.Mesh>
        <SceneSurface.Root surface={sceneSurface}>
          <SceneSurface.HTML size={CONTENT_SIZE}>
            <div style={{ width: CONTENT_SIZE[0], height: CONTENT_SIZE[1], background: 'var(--stress-tint, rgb(40, 40, 40))' }} />
          </SceneSurface.HTML>
          <SceneSurface.Mesh placement="manual" geometry={<planeGeometry args={[CONTENT_SIZE[0], CONTENT_SIZE[1]]} />} position={[0, -120, 0]}>
            <SourceRootReader probe={rootProbe} />
            <SurfaceReader surface={sceneSurface} probe={sceneProbe} />
          </SceneSurface.Mesh>
        </SceneSurface.Root>
      </SurfaceCanvas>
    </div>
  )
}

type Ctx = StressSectionProps['ctx']

interface CaptureRun {
  readonly ctx: Ctx
  readonly latest: { readonly current: { frozen: boolean; status: SurfaceStatus; refreshSurface: () => void; refreshScene: () => void } }
  readonly boxes: Record<'live' | 'element' | 'surface', { readonly current: HTMLDivElement | null }>
  readonly probes: {
    readonly live: FrameProbe
    readonly element: FrameProbe
    readonly surface: FrameProbe
    readonly scene: FrameProbe
    readonly status: CaptureStatusProbe
    readonly root: SourceRootProbe
  }
  readonly handles: { readonly live: CaptureHandle; readonly element: ElementCapture }
  readonly setInScene: (inScene: boolean) => void
}

interface Boxes {
  readonly failure: null
  readonly live: HTMLDivElement
  readonly plain: HTMLDivElement
  readonly lifted: HTMLDivElement
}

async function mountBoxes(run: CaptureRun): Promise<Boxes | { readonly failure: string }> {
  const { ctx, boxes } = run
  const mounted = await ctx.until(() => Boolean(boxes.live.current && boxes.element.current && boxes.surface.current), SETTLE_LIMIT_MS)
  const live = boxes.live.current
  const plain = boxes.element.current
  const lifted = boxes.surface.current
  if (!mounted || !live || !plain || !lifted) return { failure: `live ${Boolean(live)}, element ${Boolean(plain)}, Surface ${Boolean(lifted)}` }
  live.style.background = cssOf(colourAt(0))
  plain.style.background = cssOf(colourAt(0))
  lifted.style.background = cssOf(colourAt(0))
  const { probes, latest } = run
  const firstFrame = await ctx.until(() => closeTo(probes.live.colour, colourAt(0)) && closeTo(probes.element.colour, colourAt(0)), SETTLE_LIMIT_MS)
  const inScene = await ctx.until(() => latest.current.status.presentation === 'scene' && closeTo(probes.surface.colour, colourAt(0)), SCENE_LIMIT_MS)
  if (firstFrame && inScene) return { failure: null, live, plain, lifted }
  return { failure: `first frames ${firstFrame ? 'read' : `not read: live ${describe(probes.live.colour)}, element ${describe(probes.element.colour)}`}; Surface ${inScene ? 'read' : `not read: ${describe(probes.surface.colour)}, presentation ${latest.current.status.presentation}`}` }
}

async function checkLiveStorm(run: CaptureRun, live: HTMLDivElement): Promise<void> {
  const { ctx, probes } = run
  const storm = STORM_FRAMES_PER_PRESSURE * ctx.pressure
  const revisionsBefore = probes.live.revisions.length
  for (let step = 1; step <= storm; step++) {
    live.style.background = cssOf(colourAt(step))
    await ctx.frames(1)
  }
  const finalColour = colourAt(storm)
  const caught = await ctx.until(() => closeTo(probes.live.colour, finalColour), SETTLE_LIMIT_MS)
  const added = probes.live.revisions.length - revisionsBefore
  ctx.check('a live capture catches up to the last content after it changed every frame', caught && added > 0, caught && added > 0
    ? `${storm} colour changes, one per frame; the frame ended on the last colour after ${added} new revisions`
    : `frame colour ${describe(probes.live.colour)} expected ${finalColour.join(',')}, new revisions ${added}`)
  const forward = !dropsBackwards(probes.live.revisions) && probes.live.revisions.length > 1
  ctx.check('a capture revision never moves backwards while the content changes', forward, forward
    ? `${probes.live.revisions.length} revisions, each above the one before`
    : `revisions ${probes.live.revisions.slice(-6).join(',')}`)
}

async function checkRestingStatus(run: CaptureRun): Promise<void> {
  const { ctx, probes, handles } = run
  await ctx.frames(QUIET_FRAMES)
  const hook = probes.status.status
  const inspected = inspectCapture(handles.live)
  const restful = hook !== null && hook.status === 'ready' && !hook.copyBehind
  const agrees = inspected.status.status === 'ready' && !inspected.status.copyBehind && inspected.consumers >= 1
    && inspected.frame !== null && inspected.frame.revision === probes.live.revision
  ctx.check('a capture rests as ready with no copy behind, and the hook and inspection agree', restful && agrees, restful && agrees
    ? `ready, no copy behind, ${inspected.consumers} consumer(s), the inspected frame is revision ${inspected.frame?.revision}`
    : `hook ${hook?.status} copyBehind ${hook?.copyBehind}; inspect ${inspected.status.status} copyBehind ${inspected.status.copyBehind}, consumers ${inspected.consumers}, frame revision ${inspected.frame?.revision} vs read ${probes.live.revision}`)
}

async function checkElementRefresh(run: CaptureRun, plain: HTMLDivElement): Promise<void> {
  const { ctx, probes, handles } = run
  const requested = colourAt(1)
  plain.style.background = cssOf(requested)
  await ctx.frames(QUIET_FRAMES)
  const unfollowed = closeTo(probes.element.colour, colourAt(0))
  handles.element.refresh()
  const taken = await ctx.until(() => closeTo(probes.element.colour, requested), SETTLE_LIMIT_MS)
  ctx.check('an element capture holds an unrequested change and takes a requested one', unfollowed && taken, unfollowed && taken
    ? `an unrequested change was not followed over ${QUIET_FRAMES} frames; refresh took it`
    : `after the change ${unfollowed ? 'held' : `followed to ${describe(probes.element.colour)}`}; after refresh ${taken ? 'read' : `still ${describe(probes.element.colour)}`}`)
}

async function checkFrozenSurface(run: CaptureRun, lifted: HTMLDivElement): Promise<void> {
  const { ctx, probes, latest } = run
  const frozenInScene = latest.current.frozen
  const next = colourAt(2)
  lifted.style.background = cssOf(next)
  await ctx.frames(QUIET_FRAMES)
  const heldContent = closeTo(probes.surface.colour, colourAt(0))
  latest.current.refreshSurface()
  const refreshed = await ctx.until(() => closeTo(probes.surface.colour, next), SETTLE_LIMIT_MS)
  run.setInScene(false)
  const landed = await ctx.until(() => latest.current.status.presentation === 'page', SCENE_LIMIT_MS)
  const thawed = !latest.current.frozen
  const pass = frozenInScene && heldContent && refreshed && landed && thawed
  ctx.check('a Surface is frozen in the scene, holds its content while the DOM changes, and takes a refresh', pass, pass
    ? `frozen from the lift, held ${QUIET_FRAMES} frames of DOM change, took the refresh, and thawed on the page`
    : `frozen in scene ${frozenInScene}, held ${heldContent} (frame ${describe(probes.surface.colour)}), refreshed ${refreshed}, back on page ${landed}, thawed ${thawed}`)
}

async function checkSourceRoot(run: CaptureRun): Promise<void> {
  const { ctx, probes, latest } = run
  const tint = colourAt(3)
  const { root } = probes.root
  if (root) root.style.setProperty('--stress-tint', cssOf(tint))
  latest.current.refreshScene()
  const tinted = await ctx.until(() => closeTo(probes.scene.colour, tint), SETTLE_LIMIT_MS)
  const pass = root !== null && tinted
  ctx.check('the source root takes the CSS the content reads', pass, pass
    ? 'a custom property set on the source root recoloured the scene copy after a refresh'
    : `source root ${root ? 'found' : 'missing'}, scene copy ${describe(probes.scene.colour)} expected ${tint.join(',')}`)
}

async function runCapture(run: CaptureRun): Promise<void> {
  const boxes = await mountBoxes(run)
  if (boxes.failure !== null) {
    for (const name of CHECKS) run.ctx.check(name, false, boxes.failure)
    return
  }
  await checkLiveStorm(run, boxes.live)
  await checkRestingStatus(run)
  await checkElementRefresh(run, boxes.plain)
  await checkFrozenSurface(run, boxes.lifted)
  await checkSourceRoot(run)
}
