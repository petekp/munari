// The lift-cover root fixture: two Surfaces on one three.js SurfaceCanvas whose page
// boxes overlap, with Front Card stacked above Back Card on the page (z-index) and in
// the scene (renderOrder 1 over 0). `window.__rootFixture.lift(true)` asks both into
// the scene in one commit and `lift(false)` returns both to the page, so the probe can
// see which lands first. `?capture=snapdom` captures through snapDOM, and
// `?front=physical` draws Front Card with a physical transmission material, so the
// two cards build different pipelines. `?front=finish` gives Front Card a glass
// finish, which blends over Back Card once its finish code loads. `?suspend=<ms>` keeps Front Card's presenter
// suspended for that long after each lift, so the Surface has no mounted presenter
// while its page copy shows. `?split=1` adds Split Card, one Surface with a left and a
// right part, apart from the other two. `__rootFixture.stack` names the cards from
// bottom to top as both the page and the scene stack them. `?removed=1` adds Removed Card,
// whose mesh draws at the canvas centre, away from its page box:
// `__rootFixture.removedCard.lift()` asks it into the scene, and `remove()` unmounts its
// page root and its mesh in one commit. `removeAfterDraw()` removes both in a microtask
// after the next frame's draw and records into `window.__removedAfterDraw` how many
// times the scene drew before the frame after it began. `?frame=1` adds Removed Frame,
// a FrameSurface drawing a caller's canvas, whose `removeAfterDraw()` does the same.
// `?mounted=1` adds Mounted Card, whose page root mounts with the page and which
// `removedCard.removeAndMount()` asks into the scene, mounting its Surface.Mesh, in the
// same commit as Removed Card's removal. `?resized=1` adds Resized Card, in the scene from
// the start, which `removedCard.removeAndResize()` grows in the same commit as Removed
// Card's removal. Every capture scale either card's capture takes is pushed to
// `window.__captureScales[name]`. `removedCard.moveAfterDraw()` points Removed Card at a
// canvas id no canvas has after a draw, as `removeAfterDraw()` does. `unpresentAfterDraw()`
// unmounts Removed Card's mesh alone after a draw, in the canvas's own React root, at
// default priority, in a commit that runs longer than React's 5 ms scheduling slice; it
// records as that commit's task ends. With `?split=1` too, `splitRemoval.afterDraw()`
// unmounts Removed Card's mesh and Split Card's right mesh in one such commit, so the
// canvas draws Split Card's left part for Removed Card's removal before Split Card
// returns to the page. At the next task it records into `window.__splitRemoval`
// whether the canvas drew again outside a frame after that return. `?gone=1` adds Gone Card on a canvas of its
// own: `__rootFixture.goneCard.lift()` asks it into the scene, and `removeCanvas()`
// unmounts that canvas alone, in a commit of React's default priority that runs longer
// than React's 5 ms scheduling slice. What the page shows as that commit's task ends
// goes to `window.__goneCanvas`.
import { Suspense, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, applyCornerMask, createSurface, useSurfaceCaptureScale, useSurfaceNodes, type SurfaceFinish, type SurfaceHandle } from '@petepetrash/munari'
import { flushSync as flushThree, useFrame, useThree } from '@react-three/fiber'
import { uv } from 'three/tsl'
import { MeshPhysicalNodeMaterial } from 'three/webgpu'
import { createCanvasFrameSource, FrameSurface } from '@petepetrash/munari/advanced'
import '@petepetrash/munari/style.css'

if (new URLSearchParams(location.search).get('capture') === 'snapdom') {
  const { enableSnapdomCapture } = await import('@petepetrash/munari/snapdom')
  enableSnapdomCapture({ always: true })
}

const CARD: [number, number] = [320, 220]
const SPLIT_PART: [number, number] = [150, 220]
const query = new URLSearchParams(location.search)
const physicalFront = query.get('front') === 'physical'
const FRONT_GLASS: SurfaceFinish = { color: '#ffffff', transmission: { amount: 0.9, thickness: 8, dispersion: 0 } }
const frontFinish = query.get('front') === 'finish' ? FRONT_GLASS : undefined
const suspendMs = Number(query.get('suspend') ?? 0)
const withSplit = query.get('split') === '1'
const withRemoved = query.get('removed') === '1'
const withFrame = query.get('frame') === '1'
const withMounted = query.get('mounted') === '1'
const withResized = query.get('resized') === '1'
const back = createSurface('back')
const front = createSurface('front')
const split = createSurface('split')
const removed = createSurface('removed')
const mounted = createSurface('mounted')
const resized = createSurface('resized')
const gone = createSurface('gone')
const withGone = query.get('gone') === '1'
const ROOT_CANVAS_ID = 'lift-cover-root'
const NOWHERE = 'lift-cover-nowhere'
const RESIZED_CARD: [number, number] = [400, 260]

// Suspends its children for `ms` after the first render of each `lift`.
const pending = new Map<number, { done: boolean; promise: Promise<void> }>()
function AfterLift({ lift, ms, children }: { lift: number; ms: number; children: ReactNode }) {
  let entry = pending.get(lift)
  if (!entry) {
    const created = { done: false, promise: new Promise<void>((resolve) => setTimeout(resolve, ms)) }
    created.promise = created.promise.then(() => { created.done = true })
    pending.set(lift, created)
    entry = created
  }
  if (!entry.done) throw entry.promise
  return children
}

function Card({ surface, canvasId, inScene, slot, title, finish, size = CARD }: { surface: SurfaceHandle; canvasId: string; inScene: boolean; slot: string; title: string; finish?: SurfaceFinish; size?: [number, number] }) {
  return (
    <div className={`slot ${slot}`}>
      <Surface.Root surface={surface} canvasId={canvasId} inScene={inScene} finish={finish}>
        <Surface.HTML size={size}>
          <div className="card" style={{ width: size[0], height: size[1] }}>
            <strong>{title}</strong>
            <p>Retained HTML that crosses into the scene with the other card.</p>
          </div>
        </Surface.HTML>
      </Surface.Root>
    </div>
  )
}

function PhysicalFront() {
  const surface = useSurfaceNodes()
  const material = useMemo(() => {
    const physical = new MeshPhysicalNodeMaterial({ transparent: true, depthWrite: false, metalness: 0, roughness: 0.2, clearcoat: 1, transmission: 1, thickness: 0.4 })
    physical.premultipliedAlpha = true
    const sample = applyCornerMask(surface.map.sample(uv()), surface.radiusMask())
    physical.colorNode = sample.rgb
    physical.opacityNode = sample.a
    return physical
  }, [surface])
  useEffect(() => () => material.dispose(), [material])
  return <primitive object={material} attach="material" />
}

function SplitCard({ canvasId, inScene }: { canvasId: string; inScene: boolean }) {
  return (
    <div className="slot split">
      <Surface.Root surface={split} canvasId={canvasId} inScene={inScene}>
        {(['left', 'right'] as const).map((part) => (
          <Surface.HTML key={part} part={part} size={SPLIT_PART}>
            <div className={`card half ${part}`}>
              <strong>{part === 'left' ? 'Split Left' : 'Split Right'}</strong>
              <p>One part of a Surface with two.</p>
            </div>
          </Surface.HTML>
        ))}
      </Surface.Root>
    </div>
  )
}

declare global {
  interface Window {
    __rootFixtureFrames?: number
    __rootFixtureDraws?: number
    __removedAfterDraw?: { draws: number, nextFrameBegan: boolean, pageShown: boolean }
    __goneCanvas?: { canvasConnected: boolean, pageShown: boolean }
    __splitRemoval?: { pageShown: boolean, drewAfterReturn: boolean }
    __captureScales?: Record<string, { t: number; scale: readonly [number, number] | null }[]>
  }
}

// Pushes every capture scale `surface`'s capture takes to `window.__captureScales[name]`.
function CaptureScaleLog({ surface, name }: { surface: SurfaceHandle; name: string }) {
  const scale = useSurfaceCaptureScale(surface)
  useLayoutEffect(() => {
    const log = (window.__captureScales ??= {})
    ;(log[name] ??= []).push({ t: performance.now(), scale })
  }, [scale, name])
  return null
}

// A green 16 px canvas, published once, as Removed Frame's caller-owned source.
function greenSource() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 16
  const context = canvas.getContext('2d')
  if (!context) throw new Error('lift-cover root fixture: no 2d context for Removed Frame')
  context.fillStyle = '#00ff00'
  context.fillRect(0, 0, 16, 16)
  const source = createCanvasFrameSource(canvas, { premultiplyAlpha: false })
  source.publish()
  return source
}
const frameSource = withFrame ? greenSource() : null

let unmountFrame = () => {}

// Removed Frame keeps its state in the canvas's own React root, and `removeAfterDraw`
// commits that root synchronously, so the count starts at FrameSurface's own unmount.
function RemovedFrame({ source }: { source: NonNullable<typeof frameSource> }) {
  const [mounted, setMounted] = useState(true)
  unmountFrame = () => setMounted(false)
  if (!mounted) return null
  return <FrameSurface frame={source} raycast={() => {}}><planeGeometry args={[1, 1]} /></FrameSurface>
}

let unpresentRemoved = () => {}
let recordUnpresented: (() => void) | null = null
const takeUnpresented = () => {
  const record = recordUnpresented
  recordUnpresented = null
  return record
}

// Removed Card's mesh keeps its mounted state in the canvas's own React root, so its
// unmount commits there, at that root's default priority.
function RemovedMesh({ surface }: { surface: SurfaceHandle }) {
  const [presented, setPresented] = useState(true)
  unpresentRemoved = () => setPresented(false)
  if (!presented) return null
  return (
    <>
      <Surface.Mesh surface={surface} placement="manual" />
      <SlowCommitRead take={takeUnpresented} />
    </>
  )
}

let unpresentSplitRight = () => {}
let recordSplitRemoval: (() => void) | null = null
const takeSplitRemoval = () => {
  const record = recordSplitRemoval
  recordSplitRemoval = null
  return record
}
let drewAfterSplitReturn = false
let frameDrawing = false

function SplitRightMesh() {
  const [presented, setPresented] = useState(true)
  unpresentSplitRight = () => setPresented(false)
  if (!presented) return null
  return (
    <>
      <Surface.Mesh surface={split} part="right" placement="match-dom" />
      <SlowCommitRead take={takeSplitRemoval} ms={0} />
    </>
  )
}

const splitRemoval = {
  afterDraw: () => {
    afterDraw = () => {
      drewAfterSplitReturn = false
      recordSplitRemoval = () => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => {
          window.__splitRemoval = { pageShown: pageShows('split'), drewAfterReturn: drewAfterSplitReturn }
        }
        channel.port2.postMessage(null)
      }
      unpresentRemoved()
      unpresentSplitRight()
    }
    requestFrame()
  },
}

let afterDraw: (() => void) | null = null
let requestFrame = () => {}

// Counts the canvas's frames into `window.__rootFixtureFrames` and its scene draws,
// inside or outside a frame, into `window.__rootFixtureDraws`. Runs a removal armed by
// `removeAfterDraw()` once this frame has drawn.
function FrameCount() {
  const invalidate = useThree((state) => state.invalidate)
  const scene = useThree((state) => state.scene)
  useEffect(() => { requestFrame = invalidate }, [invalidate])
  useEffect(() => {
    const counted = scene.onAfterRender
    scene.onAfterRender = (...args) => {
      window.__rootFixtureDraws = (window.__rootFixtureDraws ?? 0) + 1
      if (!frameDrawing && withSplit && pageShows('split')) drewAfterSplitReturn = true
      frameDrawing = false
      counted.apply(scene, args)
    }
    return () => { scene.onAfterRender = counted }
  }, [scene])
  useFrame(() => {
    window.__rootFixtureFrames = (window.__rootFixtureFrames ?? 0) + 1
    frameDrawing = true
    const removal = afterDraw
    afterDraw = null
    if (removal) queueMicrotask(removal)
  })
  return null
}

// Whether the card in `slot` shows on the page: no page hold (decisions.md #125) covers it.
const pageShows = (slot: string) => document.querySelector(`.slot.${slot} [data-munari-held]`) === null

// A message runs after the removal's task and its microtasks, and before the next
// frame unless a frame began first; `nextFrameBegan` says whether one did.
function countDraws() {
  const drawsBefore = window.__rootFixtureDraws ?? 0
  let nextFrameBegan = false
  requestAnimationFrame(() => { nextFrameBegan = true })
  return () => {
    window.__removedAfterDraw = { draws: (window.__rootFixtureDraws ?? 0) - drawsBefore, nextFrameBegan, pageShown: pageShows('removed') }
  }
}

function removeAndCountDraws(remove: () => void) {
  const record = countDraws()
  flushSync(remove)
  const channel = new MessageChannel()
  channel.port1.onmessage = record
  channel.port2.postMessage(null)
}

// React runs passive effects in a later scheduler task once a commit has used its 5 ms
// slice, so the browser may paint between the commit and them. A microtask queued
// from the commit runs as the commit's task ends, before any paint.
const SLOW_COMMIT_MS = 8
function SlowCommitRead({ take, ms = SLOW_COMMIT_MS }: { take: () => (() => void) | null, ms?: number }) {
  useLayoutEffect(() => () => {
    const read = take()
    if (!read) return
    const until = performance.now() + ms
    while (performance.now() < until) { /* a commit longer than React's slice */ }
    queueMicrotask(read)
  }, [take, ms])
  return null
}

const recordGone = () => {
  window.__goneCanvas = { canvasConnected: document.querySelector('.gone-canvas canvas') !== null, pageShown: pageShows('gone') }
}
const takeGone = () => recordGone

const goneCard = { lift: () => {}, removeCanvas: () => {} }

// Gone Card on a canvas of its own, which `goneCard.removeCanvas()` unmounts alone.
function GoneCard() {
  const [inScene, setInScene] = useState(false)
  const [canvasMounted, setCanvasMounted] = useState(true)
  goneCard.lift = () => setInScene(true)
  goneCard.removeCanvas = () => { setTimeout(() => setCanvasMounted(false)) }
  return (
    <>
      {canvasMounted && <div className="gone-canvas">
        <SurfaceCanvas id="lift-cover-gone" softwareRendering="allow" style={{ position: 'absolute', inset: 0, zIndex: 11 }}>
          <Surface.Scene surface={gone}>
            <Surface.Mesh surface={gone} placement="match-dom" />
          </Surface.Scene>
        </SurfaceCanvas>
        <SlowCommitRead take={takeGone} />
      </div>}
      <Card surface={gone} canvasId="lift-cover-gone" inScene={inScene} slot="gone" title="Gone Card" />
    </>
  )
}

function App() {
  const [inScene, setInScene] = useState(false)
  const [lifts, setLifts] = useState(0)
  const lift = (next: boolean) => {
    setInScene(next)
    if (next) setLifts((count) => count + 1)
  }
  const [removedInScene, setRemovedInScene] = useState(false)
  const [removedMounted, setRemovedMounted] = useState(true)
  const [mountedMesh, setMountedMesh] = useState(false)
  const [grown, setGrown] = useState(false)
  const [removedCanvasId, setRemovedCanvasId] = useState(ROOT_CANVAS_ID)
  const removedCard = {
    lift: () => setRemovedInScene(true),
    remove: () => setRemovedMounted(false),
    removeAndMount: () => flushSync(() => {
      setRemovedMounted(false)
      setMountedMesh(true)
    }),
    removeAndResize: () => flushSync(() => {
      setRemovedMounted(false)
      setGrown(true)
    }),
    removeAfterDraw: () => {
      afterDraw = () => removeAndCountDraws(() => setRemovedMounted(false))
      requestFrame()
    },
    moveAfterDraw: () => {
      afterDraw = () => removeAndCountDraws(() => setRemovedCanvasId(NOWHERE))
      requestFrame()
    },
    unpresentAfterDraw: () => {
      afterDraw = () => {
        recordUnpresented = countDraws()
        unpresentRemoved()
      }
      requestFrame()
    },
  }
  const removedFrame = {
    removeAfterDraw: () => {
      afterDraw = () => removeAndCountDraws(() => flushThree(() => unmountFrame()))
      requestFrame()
    },
  }
  Object.assign(window, { __rootFixture: { lift, stack: ['Back Card', 'Front Card'], removedCard, removedFrame, goneCard, splitRemoval } })
  const canvasId = ROOT_CANVAS_ID
  const frontMesh = <Surface.Mesh surface={front} placement="match-dom" renderOrder={1} material={physicalFront ? <PhysicalFront /> : undefined} />
  return (
    <main>
      <SurfaceCanvas id={canvasId} softwareRendering="allow" style={{ position: 'absolute', inset: 0, zIndex: 10 }}>
        <FrameCount />
        <Surface.Scene surface={back}>
          <Surface.Mesh surface={back} placement="match-dom" renderOrder={0} />
        </Surface.Scene>
        <Surface.Scene surface={front}>
          {suspendMs > 0 && lifts > 0
            ? <Suspense fallback={null}><AfterLift key={lifts} lift={lifts} ms={suspendMs}>{frontMesh}</AfterLift></Suspense>
            : frontMesh}
        </Surface.Scene>
        {withRemoved && removedMounted && (
          <Surface.Scene surface={removed}>
            <RemovedMesh surface={removed} />
          </Surface.Scene>
        )}
        {withMounted && mountedMesh && (
          <Surface.Scene surface={mounted}>
            <Surface.Mesh surface={mounted} placement="match-dom" />
          </Surface.Scene>
        )}
        {withResized && (
          <Surface.Scene surface={resized}>
            <Surface.Mesh surface={resized} placement="match-dom" />
          </Surface.Scene>
        )}
        {frameSource && <RemovedFrame source={frameSource} />}
        {withSplit && (
          <Surface.Scene surface={split}>
            <Surface.Mesh surface={split} part="left" placement="match-dom" />
            <SplitRightMesh />
          </Surface.Scene>
        )}
      </SurfaceCanvas>
      <div className="stack">
        <Card surface={back} canvasId={canvasId} inScene={inScene} slot="back" title="Back Card" />
        <Card surface={front} canvasId={canvasId} inScene={inScene} slot="front" title="Front Card" finish={frontFinish} />
        {withSplit && <SplitCard canvasId={canvasId} inScene={inScene} />}
        {withRemoved && removedMounted && <Card surface={removed} canvasId={removedCanvasId} inScene={removedInScene} slot="removed" title="Removed Card" />}
      </div>
      {withMounted && <Card surface={mounted} canvasId={canvasId} inScene={mountedMesh} slot="mounted" title="Mounted Card" />}
      {withResized && <Card surface={resized} canvasId={canvasId} inScene slot="resized" title="Resized Card" size={grown ? RESIZED_CARD : CARD} />}
      {withGone && <GoneCard />}
      {withMounted && <CaptureScaleLog surface={mounted} name="mounted" />}
      {withResized && <CaptureScaleLog surface={resized} name="resized" />}
    </main>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('lift-cover root fixture: #root is missing')
createRoot(container).render(<App />)
