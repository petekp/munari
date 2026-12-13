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
// `window.__captureScales[name]`.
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
    __removedAfterDraw?: { draws: number, nextFrameBegan: boolean }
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
      counted.apply(scene, args)
    }
    return () => { scene.onAfterRender = counted }
  }, [scene])
  useFrame(() => {
    window.__rootFixtureFrames = (window.__rootFixtureFrames ?? 0) + 1
    const removal = afterDraw
    afterDraw = null
    if (removal) queueMicrotask(removal)
  })
  return null
}

// A message runs after the removal's task and its microtasks, and before the next
// frame unless a frame began first; `nextFrameBegan` says whether one did.
function removeAndCountDraws(remove: () => void) {
  const drawsBefore = window.__rootFixtureDraws ?? 0
  flushSync(remove)
  let nextFrameBegan = false
  requestAnimationFrame(() => { nextFrameBegan = true })
  const channel = new MessageChannel()
  channel.port1.onmessage = () => {
    window.__removedAfterDraw = { draws: (window.__rootFixtureDraws ?? 0) - drawsBefore, nextFrameBegan }
  }
  channel.port2.postMessage(null)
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
  }
  const removedFrame = {
    removeAfterDraw: () => {
      afterDraw = () => removeAndCountDraws(() => flushThree(() => unmountFrame()))
      requestFrame()
    },
  }
  Object.assign(window, { __rootFixture: { lift, stack: ['Back Card', 'Front Card'], removedCard, removedFrame } })
  const canvasId = 'lift-cover-root'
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
            <Surface.Mesh surface={removed} placement="manual" />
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
            <Surface.Mesh surface={split} part="right" placement="match-dom" />
          </Surface.Scene>
        )}
      </SurfaceCanvas>
      <div className="stack">
        <Card surface={back} canvasId={canvasId} inScene={inScene} slot="back" title="Back Card" />
        <Card surface={front} canvasId={canvasId} inScene={inScene} slot="front" title="Front Card" finish={frontFinish} />
        {withSplit && <SplitCard canvasId={canvasId} inScene={inScene} />}
        {withRemoved && removedMounted && <Card surface={removed} canvasId={canvasId} inScene={removedInScene} slot="removed" title="Removed Card" />}
      </div>
      {withMounted && <Card surface={mounted} canvasId={canvasId} inScene={mountedMesh} slot="mounted" title="Mounted Card" />}
      {withResized && <Card surface={resized} canvasId={canvasId} inScene slot="resized" title="Resized Card" size={grown ? RESIZED_CARD : CARD} />}
      {withMounted && <CaptureScaleLog surface={mounted} name="mounted" />}
      {withResized && <CaptureScaleLog surface={resized} name="resized" />}
    </main>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('lift-cover root fixture: #root is missing')
createRoot(container).render(<App />)
