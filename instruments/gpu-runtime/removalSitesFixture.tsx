// Removal sites fixture — two ways a lifted /gpu Surface's presenter can go
// while the Surface stays, and a reveal released in the task of a removal.
//
// `?mode=sampler` lifts Sampled, a Surface with `drawInScene={false}`, and
// Sampler, a Surface whose material samples Sampled's `textureRef` and so
// presents it (decisions.md #95). After a frame's draw, `&end=unmount`
// unmounts Sampler; `&end=stop` gives Sampler its default material, which
// samples nothing; `&end=land` takes Sampler out of the scene; `&end=cull`
// moves Sampler off the canvas, where it stays lifted but draws nothing, and
// `proof.uncull` brings it back. `&end=draw-off` starts Sampled drawing in the
// scene with no Sampler and turns that off. `&end=draw-on-pending` starts
// Sampled drawing in the scene beside Sampler on its default material, which
// samples nothing; `proof.drawOff` turns Sampled's drawing off, and the removal
// turns it on with a material whose texture has nothing to show until
// `proof.provide`. That material finishes compiling once Sampled shows in the
// scene or 200 ms after the change, whichever is first, so a material kept
// from the old mode has the time it needs to release the page first, and a
// correct lift still has 300 ms of its 500 ms wait for the placeholder draws
// (decisions.md #65). Only those draws count: before the compile, a draw
// writes no color, so it cannot release the page. `?mode=reveal` lifts
// Leaving, then mounts a SurfaceReveal whose one member is still preparing,
// and in a microtask after a frame's draw
// unmounts Leaving and then that member in one commit, so the canvas's draw
// before the paint is queued before the section's release (decisions.md #108,
// #126).
// `?engine=snapdom` captures with snapDOM.
//
// `removalSitesCheck.mjs` serves this page in `gate:gpu` and scores it.

import { useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import {
  createDynamicManifestDriver, getGpuHostStats, Surface, SurfaceCanvas, SurfaceReveal,
  type GpuMaterialFactory, type MaterialManifest, type SurfaceFrameContext, type SurfacePresentation, type SurfaceTexture,
} from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

const CANVAS_ID = 'removal-sites'
const W = 240
const H = 140
const params = new URLSearchParams(location.search)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const mode = params.get('mode')
const end = params.get('end')

// Draws the sampled capture across the plane, as stored: the canvas shows the
// capture's encoded, premultiplied texels unchanged.
const samplingManifest: MaterialManifest = {
  version: 3,
  name: 'removal-sites-sampler',
  wgsl: `struct SurfaceFrameUniforms { mvp: mat4x4f, modelWorld: mat4x4f, size: vec2f, viewport: vec2f, radii: vec4f, camera: vec4f, keyPos: vec4f, keySize: vec4f, rimDir: vec4f, uvRect: vec4f, _r1: vec4f, paintOrigin: vec4f }
@group(0) @binding(0) var<uniform> frame: SurfaceFrameUniforms;
struct VertexOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vertex(@location(0) position: vec3f, @location(1) uv: vec2f) -> VertexOut { return VertexOut(frame.mvp * vec4f(position, 1f), uv); }
@group(1) @binding(1) var sampledSampler: sampler;
@group(1) @binding(2) var sampledTexture: texture_2d<f32>;
@fragment fn fragment(@location(0) uv: vec2f) -> @location(0) vec4f { return textureSampleLevel(sampledTexture, sampledSampler, vec2f(uv.x, 1f - uv.y), 0f); }`,
  vertexEntry: 'vertex',
  fragmentEntry: 'fragment',
  sampleViewFormat: 'rgba8unorm',
  attributes: [
    { name: 'position', location: 0, format: 'float32x3', stride: 12 },
    { name: 'uv', location: 1, format: 'float32x2', stride: 8 },
  ],
  customUniforms: null,
  cullMode: 'none',
  depthWrite: false,
  depthTest: false,
  needsBackdrop: false,
  animated: false,
  readsKeyLightPosition: false,
  readsKeyLight: false,
  readsCameraPosition: false,
}

/** What the page and the canvas showed as the task that removed a presenter ended, before its paint. */
interface Removal {
  /** When the presenter went, on the page's clock. */
  readonly at: number
  readonly drawsBefore: number
  readonly drawsBeforePaint: number
  readonly pageHeld: boolean
  readonly contentInSlot: boolean
  readonly revealOpen?: boolean
  readonly revealOpenedAt?: number | null
  readonly revealMaskedBefore?: boolean
  readonly memberMountedBefore?: boolean
}

const presentationLog = (): SurfacePresentation[] => []
const presentations = {
  sampled: presentationLog(),
  sampler: presentationLog(),
  leaving: presentationLog(),
  member: presentationLog(),
}
// The canvas's draw count at each presentation report, beside the report.
const drawLog = (): number[] => []
const presentedAt = { sampled: drawLog(), sampler: drawLog() }
let removeAfterDraw: ((removal: Removal) => void) | null = null
let removePresenter: () => void = () => {}
// The canvas's draw count when the reveal section's HTML first showed. The
// section opens in the task of the draw that admits it, after that draw counts.
let revealOpenedAt: number | null = null

const stats = () => getGpuHostStats(CANVAS_ID)
// A draw reads its bindings before the canvas counts it, so the draw being built is the count plus one.
const drawBeingBuilt = () => stats().renderCount + 1
let lastSampledDraw: number | null = null
// Draws the canvas made after Sampler's landing draw and before that draw's paint, read after the microtasks it queued.
let drawsAfterLanding: number | null = null
const placeholderDraws: number[] = []

/** What a `surface-texture` slot reads its texture from. */
interface SurfaceTextureRef {
  readonly current: SurfaceTexture | null
}

// Sampled's texture as Sampler binds it, noting each draw that reads it.
function countSamples(texture: SurfaceTextureRef): SurfaceTextureRef {
  const counted = new WeakMap<SurfaceTexture, SurfaceTexture>()
  return {
    get current() {
      const shown = texture.current
      if (!shown) return null
      let wrapped = counted.get(shown)
      if (!wrapped) {
        wrapped = { ...shown, getView: (renderer) => { lastSampledDraw = drawBeingBuilt(); return shown.getView(renderer) } }
        counted.set(shown, wrapped)
      }
      return wrapped
    },
  }
}

let openPendingCompile = () => {}
const pendingCompile = new Promise<void>((resolve) => { openPendingCompile = resolve })
let pendingCompileOpen = false
void pendingCompile.then(() => { pendingCompileOpen = true })
let pendingChanged = false
const PENDING_COMPILE_MS = 200

// `factory`, whose materials report ready only once `openPendingCompile` runs.
function compileWhenOpened(factory: GpuMaterialFactory): GpuMaterialFactory {
  return {
    ...factory,
    create(renderer) {
      const material = factory.create(renderer)
      return { ...material, ready: Promise.all([material.ready, pendingCompile]).then(() => undefined), isReady: () => pendingCompileOpen && material.isReady() }
    },
  }
}

// A texture with nothing to show, noting each draw that binds it once its material compiled.
const nothingToShow: SurfaceTexture = {
  getView: () => {
    if (pendingCompileOpen) placeholderDraws.push(drawBeingBuilt())
    return null
  },
  ready: () => false,
  boxRect: () => null,
  captureScale: () => null,
}
const slotOf = (id: string) => document.getElementById(id)?.querySelector<HTMLElement>('[data-gpu-page-slot]') ?? null
// The page shows a Surface when its slot holds the content and nothing hides it there.
const pageHeld = (id: string) => {
  const content = document.getElementById(`${id}-card`)
  const shows = Boolean(content && slotOf(id)?.contains(content) && content.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
  return !shows
}
const revealContent = () => document.querySelector<HTMLElement>('[data-munari-reveal-content]')
const revealOpen = () => {
  const content = revealContent()
  return Boolean(content && !content.hasAttribute('data-munari-reveal'))
}

const proof = {
  ready: false,
  presentations,
  presentedAt,
  lift() {},
  uncull() {},
  restore() {},
  provide() {},
  mountReveal() {},
  drawOff() {},
  stats,
  pageHeld,
  /** The last draw whose bindings read Sampled's texture for Sampler, by the count the canvas gives it. */
  lastSampledDraw: () => lastSampledDraw,
  drawsAfterLanding: () => drawsAfterLanding,
  /** The draws whose bindings found the pending texture with nothing to show. */
  placeholderDraws: () => placeholderDraws,
  contentInSlot: (slotId: string, contentId: string) => Boolean(slotOf(slotId)?.contains(document.getElementById(contentId))),
  revealOpen,
  revealOpenedAt: () => revealOpenedAt,
  /** Removes the presenter in a microtask after a frame's draw, and reports what the page and canvas show before that paint. */
  removeAfterDraw: () => new Promise<Removal>((resolve) => { removeAfterDraw = resolve }),
}
Object.assign(window, { removalSitesProof: proof })

new MutationObserver(() => {
  if (revealOpenedAt === null && revealOpen()) revealOpenedAt = stats().renderCount
}).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-munari-reveal'] })

function onFrame(_ctx: SurfaceFrameContext): boolean {
  const resolve = removeAfterDraw
  if (!resolve) return false
  removeAfterDraw = null
  queueMicrotask(() => {
    const drawsBefore = stats().renderCount
    const at = performance.now()
    const revealMaskedBefore = Boolean(revealContent()) && !revealOpen()
    const memberMountedBefore = Boolean(document.getElementById('member-card'))
    removePresenter()
    queueMicrotask(() => {
      const watched = mode === 'reveal' ? 'leaving' : 'sampled'
      const removal: Removal = {
        at,
        drawsBefore,
        drawsBeforePaint: stats().renderCount,
        pageHeld: pageHeld(watched),
        contentInSlot: proof.contentInSlot(watched, `${watched}-card`),
      }
      resolve(mode === 'reveal' ? { ...removal, revealOpen: revealOpen(), revealOpenedAt, revealMaskedBefore, memberMountedBefore } : removal)
    })
  })
  return false
}

function Card({ id, color, children }: { readonly id: string, readonly color: string, readonly children: ReactNode }) {
  return (
    <div id={id} style={{ width: W, height: H, boxSizing: 'border-box', padding: 16, background: color, font: '16px/1.4 sans-serif', color: '#111' }}>
      {children}
    </div>
  )
}

// Past the canvas's right edge, which is the viewport's, and inside the band
// past the viewport where a lifted Surface stays in the scene (`keep` in overscan.ts).
const OFF_CANVAS_LEFT = 1200
const slot = (left: number) => ({ position: 'absolute', left, top: 40 }) as const

function SamplerApp() {
  const [lifted, setLifted] = useState(false)
  const [sampler, setSampler] = useState(end !== 'draw-off')
  const [sampledDraws, setSampledDraws] = useState(end === 'draw-off' || end === 'draw-on-pending')
  const [samples, setSamples] = useState(end !== 'draw-on-pending')
  const [pendingMaterial, setPendingMaterial] = useState(false)
  const [samplerInScene, setSamplerInScene] = useState(true)
  const [samplerLeft, setSamplerLeft] = useState(360)
  const sampledTexture = useRef<SurfaceTexture>(null)
  const driver = useMemo(() => createDynamicManifestDriver(samplingManifest, [
    { kind: 'surface-texture', textureBinding: 2, samplerBinding: 1, filter: 'linear', texture: countSamples(sampledTexture) },
  ]), [])
  // Nothing to show until `provide` points it at Sampled's own capture.
  const pendingTexture = useRef<SurfaceTexture | null>(nothingToShow)
  const pendingFactory = useMemo(() => compileWhenOpened(createDynamicManifestDriver(samplingManifest, [
    { kind: 'surface-texture', textureBinding: 2, samplerBinding: 1, filter: 'linear', texture: pendingTexture },
  ]).factory), [])
  proof.lift = () => setLifted(true)
  proof.drawOff = () => {
    flushSync(() => setSampledDraws(false))
    window.dispatchEvent(new Event('resize'))
  }
  proof.provide = () => {
    pendingTexture.current = sampledTexture.current
    window.dispatchEvent(new Event('resize'))
  }
  // A move of the page asks the demand frameloop for no frame; a resize does.
  const moveSampler = (left: number) => {
    flushSync(() => setSamplerLeft(left))
    window.dispatchEvent(new Event('resize'))
  }
  proof.uncull = () => moveSampler(360)
  proof.restore = () => {
    flushSync(() => {
      setSampler(true)
      setSamples(true)
      setSamplerInScene(true)
    })
    window.dispatchEvent(new Event('resize'))
  }
  removePresenter = () => {
    if (end === 'cull') moveSampler(OFF_CANVAS_LEFT)
    else if (end === 'draw-off') flushSync(() => setSampledDraws(false))
    else if (end === 'draw-on-pending') {
      pendingChanged = true
      setTimeout(openPendingCompile, PENDING_COMPILE_MS)
      flushSync(() => {
        setPendingMaterial(true)
        setSampledDraws(true)
      })
    }
    else flushSync(() => (end === 'stop' ? setSamples(false) : end === 'land' ? setSamplerInScene(false) : setSampler(false)))
  }
  return (
    <SurfaceCanvas id={CANVAS_ID} lighting="none" softwareRendering="allow" frameloop="demand" style={{ position: 'fixed', inset: 0 }}
      onReady={() => { proof.ready = true }}>
      <div id="sampled" style={slot(40)}>
        <Surface canvasId={CANVAS_ID} size={[W, H]} inScene={lifted} drawInScene={sampledDraws} textureRef={sampledTexture} onFrame={onFrame}
          materialFactory={pendingMaterial ? pendingFactory : undefined}
          onPresentationChange={(p) => {
            presentations.sampled.push(p)
            presentedAt.sampled.push(stats().renderCount)
            if (pendingChanged && p === 'scene') openPendingCompile()
          }}>
          <Card id="sampled-card" color="#e8e8f0">Sampled: drawn only through the sampler.</Card>
        </Surface>
      </div>
      {sampler && (
        <div id="sampler" style={slot(samplerLeft)}>
          <Surface canvasId={CANVAS_ID} size={[W, H]} inScene={lifted && samplerInScene} materialFactory={samples ? driver.factory : undefined} onFrame={onFrame}
            onPresentationChange={(p) => {
              presentations.sampler.push(p)
              const at = stats().renderCount
              presentedAt.sampler.push(at)
              if (p === 'page') queueMicrotask(() => queueMicrotask(() => { drawsAfterLanding = stats().renderCount - at }))
            }}>
            <Card id="sampler-card" color="#f0d8c8">Sampler: its material shows Sampled.</Card>
          </Surface>
        </div>
      )}
    </SurfaceCanvas>
  )
}

function RevealApp() {
  const [lifted, setLifted] = useState(false)
  const [leaving, setLeaving] = useState(true)
  const [reveal, setReveal] = useState(false)
  const [member, setMember] = useState(true)
  proof.lift = () => setLifted(true)
  proof.mountReveal = () => flushSync(() => setReveal(true))
  removePresenter = () => flushSync(() => {
    setLeaving(false)
    setMember(false)
  })
  return (
    <SurfaceCanvas id={CANVAS_ID} lighting="none" softwareRendering="allow" frameloop="demand" style={{ position: 'fixed', inset: 0 }}
      onReady={() => { proof.ready = true }}>
      {leaving && (
        <div id="leaving" style={slot(40)}>
          <Surface canvasId={CANVAS_ID} size={[W, H]} inScene={lifted} onFrame={onFrame} onPresentationChange={(p) => presentations.leaving.push(p)}>
            <Card id="leaving-card" color="#e8e8f0">Leaving: lifted, then unmounted.</Card>
          </Surface>
        </div>
      )}
      {reveal && (
        <div id="reveal" style={{ ...slot(360), width: W }}>
          <SurfaceReveal maxWaitMs={60_000}>
            <p id="reveal-text" style={{ margin: 0, padding: 8, background: '#d8f0c8', font: '16px/1.4 sans-serif' }}>Revealed with its member.</p>
            {member && (
              <Surface canvasId={CANVAS_ID} size={[W, H]} onPresentationChange={(p) => presentations.member.push(p)}>
                <Card id="member-card" color="#f0d8c8">Member: still preparing.</Card>
              </Surface>
            )}
          </SurfaceReveal>
        </div>
      )}
    </SurfaceCanvas>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The removal sites fixture needs a #root element')
createRoot(container).render(mode === 'reveal' ? <RevealApp /> : <SamplerApp />)
