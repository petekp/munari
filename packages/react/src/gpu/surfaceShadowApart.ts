// Shadow apart — the root's outer box-shadow captured apart from everything
// else, so a /gpu plane that draws its pad can fade that shadow as the card
// rises (`fadeCssShadow`, decisions.md #103).
//
// The law: Chrome clips an outer shadow S to outside the border box, where
// it covers 1 − c of a pixel the box covers c of. The casting element's
// background and those inside it, of alpha α together, paint over it, then
// each outline O over both. So the store holds
// P = O + (1 − Oa)(B + (1 − cα)(1 − c)S), where B is what the box paints.
// Two twin elements share the root's size, radii and outlines on a black box
// K of alpha α (`SurfaceChrome.boxAlpha`): one paints the shadow too,
// A = O + (1 − Oa)(K + (1 − cα)(1 − c)S), and one does not,
// N = O + (1 − Oa)K. A − N is the shadow's term in P, so the plane draws
// P − (1 − w)(A − N) at the CSS shadow's weight w (`cssShadowWeight`).
// Every term is linear in the textures, and the twins upload mipmaps when
// the store does, so it holds under the store's filtering, for an opaque
// shadow and for an outline over the box's edge. At rest w is 1, and the
// plane draws P unchanged. The twins draw the chain's first shadow on its
// first radii (`measureSurfaceChrome`), so an elliptical corner is drawn
// circular, and content inside the box is not counted in α.
//
// The fault: a twin of the shadow alone with the outline alone forms the
// product (1 − Oa)·S in the shader, after the sampler has filtered each.
// Between an opaque outline and the box that removes up to 0.25·S too much:
// on an opaque ring under an outline at offset 0, 2,112 device px outside the
// box differed from a card without the shadow by up to 52 levels (m2,
// 2026-12-08). An opaque twin box under a translucent root leaves
// c(1 − c)(1 − α)·S at the antialiased pixels of a rounded corner.
//
// The plane subtracts only twins painted for the chrome and box of the paint
// it shows. While the card is lifted and fading, a new paint of other chrome
// waits for twins painted for it, and the twins upload only a paint that
// matches the card's. Without that, a hover or focus change drew the lifted
// card's CSS shadow at full weight for 1 frame on native and 2 on snapDOM
// (probe:gpu-pad-transitions, m2, 2026-12-08).
//
// Ownership: `surfaceSlots.ts` keeps one per Surface that sets
// `fadeCssShadow` and draws its pad, and holds the card's paint for it;
// `surfaceTick.ts` draws the plane with its material. The material binds the
// twins directly, in the way `surfacePadDraw.ts` binds its terms, so this lazy
// chunk does not carry the dynamic-texture driver (`tests/boundary.test.ts`).

import { ALPHA_DISCARD_FLOOR, createDomTextureSource, setParkedHittable, type DomTextureSource, type SurfaceChrome, type SurfaceOutline, type SurfaceShadowLayer } from '@munari/core'
import {
  createGpuSurfaceTexture,
  DEFAULT_UNLIT_SURFACE_WGSL,
  frameBindGroups,
  type GpuRenderer,
  type GpuSurfaceTexture,
} from './gpuGeometry'
import type { GpuMaterial } from './gpuDrawTypes'
import { recordedVertexStage, recordPipelineMeta, unlitSurfaceManifest } from './manifest'
import { dockSourceHost, uploadNewPaint, type PaintUploadState } from './surfaceDom'
import { cssShadowWeight } from './surfaceShadow'
import { createSurfacePipeline } from './surfacePipelineDepth'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_UNIFORM, GPU_COLOR_WRITE_ALL, GPU_SHADER_STAGE_FRAGMENT } from './gpuConstants'
import { createUniformWriter } from './gpuUniformWriter'

const SHADOW_APART_WGSL = DEFAULT_UNLIT_SURFACE_WGSL + /* wgsl */ `
struct ShadowApart {
  weight: f32,
  twinShare: vec2f,
  twinOrigin: vec2f,
};

@group(1) @binding(0) var<uniform> apart: ShadowApart;
@group(1) @binding(1) var twinSamp: sampler;
@group(1) @binding(2) var shadowedTex: texture_2d<f32>;
@group(1) @binding(3) var unshadowedTex: texture_2d<f32>;

@fragment
fn fsShadowApart(@location(0) uv: vec2f) -> @location(0) vec4f {
  let p = samplePlane(tex, samp, uv, frame._r1.zw, frame.paintOrigin.xy);
  let shadow = samplePlane(shadowedTex, twinSamp, uv, apart.twinShare, apart.twinOrigin)
    - samplePlane(unshadowedTex, twinSamp, uv, apart.twinShare, apart.twinOrigin);
  let c = max(p - (1.0 - apart.weight) * shadow, vec4f(0.0));
  if (c.a < ${ALPHA_DISCARD_FLOOR}) { discard; }
  return c;
}
`

const TERMS_BYTES = 32
const PIPELINE_KEY_PREFIX = 'shadow-apart'
const BLEND: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
}

interface ShadowApartDevice {
  readonly module: GPUShaderModule
  readonly termsLayout: GPUBindGroupLayout
}

const shadowApartDevices = new WeakMap<GPUDevice, ShadowApartDevice>()

function shadowApartDevice(device: GPUDevice): ShadowApartDevice {
  let entry = shadowApartDevices.get(device)
  if (!entry) {
    const visibility = GPU_SHADER_STAGE_FRAGMENT
    entry = {
      module: device.createShaderModule({ label: 'munari-shadow-apart', code: SHADOW_APART_WGSL }),
      termsLayout: device.createBindGroupLayout({
        label: 'munari-shadow-apart-terms',
        entries: [
          { binding: 0, visibility, buffer: { type: 'uniform' } },
          { binding: 1, visibility, sampler: { type: 'filtering' } },
          { binding: 2, visibility, texture: { sampleType: 'float' } },
          { binding: 3, visibility, texture: { sampleType: 'float' } },
        ],
      }),
    }
    shadowApartDevices.set(device, entry)
  }
  return entry
}

interface ShadowApartMaterial {
  readonly material: GpuMaterial
  /** Points the material's terms bind group at these views and writes the weight and twin placement. */
  apply(terms: ShadowApartTerms): void
}

/** The default plane's draw with the twins' terms at `@group(1)`; a direct material so the shadow-apart chunk carries no dynamic-texture driver. */
function createShadowApartMaterial(renderer: GpuRenderer): ShadowApartMaterial {
  const { device, format } = renderer
  const { module, termsLayout } = shadowApartDevice(device)
  const manifest = unlitSurfaceManifest
  const termsBuffer = device.createBuffer({ label: 'munari-shadow-apart-terms', size: TERMS_BYTES, usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST })
  const termsUniforms = createUniformWriter(device, termsBuffer, new Float32Array(TERMS_BYTES / 4))
  const cacheKey = `${PIPELINE_KEY_PREFIX}|${format}`
  const frameGroup = frameBindGroups(renderer)
  let colorPipe: GPURenderPipeline | null = null
  let warmPipe: GPURenderPipeline | null = null
  let built = false
  let disposed = false
  let group: GPUBindGroup | null = null
  let groupViews: readonly [GPUTextureView, GPUTextureView, GPUSampler] | null = null

  const ready = renderer
    .getOrCreatePipelines(cacheKey, async () => {
      const layouts = [renderer.surfaceBindGroupLayout, termsLayout]
      const layout = device.createPipelineLayout({ label: 'munari-shadow-apart-layout', bindGroupLayouts: layouts })
      const vertex: GPUVertexState = {
        module,
        entryPoint: 'vsMain',
        buffers: manifest.attributes.map((attr) => ({
          arrayStride: attr.stride,
          attributes: [{ shaderLocation: attr.location, offset: 0, format: attr.format }],
        })),
      }
      recordPipelineMeta(renderer, cacheKey, { module, layout, bindGroupLayouts: layouts, vertex }, manifest)
      const make = (colorWrite: boolean) =>
        createSurfacePipeline(device, manifest, colorWrite, {
          label: `munari-shadow-apart-${colorWrite ? 'color' : 'warm'}`,
          layout,
          vertex,
          fragment: { module, entryPoint: 'fsShadowApart', targets: [{ format, writeMask: colorWrite ? GPU_COLOR_WRITE_ALL : 0, blend: BLEND }] },
          primitive: { topology: 'triangle-list', cullMode: manifest.cullMode },
        })
      const [color, warm] = await Promise.all([make(true), make(false)])
      return { color, warm }
    })
    .then((pipes) => {
      if (disposed) return
      colorPipe = pipes.color
      warmPipe = pipes.warm
      built = true
    })

  const material: GpuMaterial = {
    ready,
    isReady: () => built,
    usesDynamicFrameOffset: true,
    extraLocations: [],
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    ensureBindGroup: (view, sampler) => (colorPipe ? frameGroup(view, sampler) : null),
    extraBindGroups: () => (group ? [group] : []),
    vertexStage: () => (disposed ? null : recordedVertexStage(renderer, cacheKey)),
    pipelineFor: (colorWrite) => (colorWrite ? colorPipe : warmPipe),
    dispose() {
      if (disposed) return
      disposed = true
      built = false
      colorPipe = null
      warmPipe = null
      group = null
      groupViews = null
      termsBuffer.destroy()
    },
  }

  return {
    material,
    apply({ weight, twinShare, twinOrigin, shadowed, unshadowed, sampler }) {
      if (disposed) return
      termsUniforms.data[0] = weight
      termsUniforms.data.set(twinShare, 2)
      termsUniforms.data.set(twinOrigin, 4)
      termsUniforms.flush()
      const boundViews = group !== null && groupViews !== null && groupViews[0] === shadowed && groupViews[1] === unshadowed && groupViews[2] === sampler
      if (boundViews) return
      groupViews = [shadowed, unshadowed, sampler]
      group = device.createBindGroup({
        layout: termsLayout,
        entries: [
          { binding: 0, resource: { buffer: termsBuffer, size: TERMS_BYTES } },
          { binding: 1, resource: sampler },
          { binding: 2, resource: shadowed },
          { binding: 3, resource: unshadowed },
        ],
      })
    },
  }
}

const px = (value: number) => `${value}px`

function boxShadowCss(layers: readonly SurfaceShadowLayer[]): string {
  return layers
    .map(({ x, y, blur, spread, color: [r, g, b, a] }) => `${x}px ${y}px ${blur}px ${spread}px rgb(${r * 255} ${g * 255} ${b * 255} / ${a})`)
    .join(', ')
}

function outlineCss({ width, offset, style, color, radii }: SurfaceOutline): string {
  return `position:absolute;inset:0;border-radius:${radii.map(px).join(' ')};outline:${width}px ${style} ${color};outline-offset:${offset}px`
}

/** One twin element, its capture and its texture. */
interface Twin {
  readonly element: HTMLDivElement
  readonly source: DomTextureSource
  readonly tex: GpuSurfaceTexture
  readonly upload: PaintUploadState
  /** The read the twin held when its capture last failed; null before any failure. */
  failedAt: number | null
  /** The first read that holds the twin as last styled or sized, and that style and size. */
  awaitedRead: number
  awaitedKey: string
  /** The style and size of the paint the texture holds. */
  shownKey: string
  readonly unsubscribe: () => void
}

function createTwin(renderer: GpuRenderer, label: string, invalidate: () => void): Twin {
  const element = document.createElement('div')
  const onError = () => {
    twin.failedAt = twin.source.currentPaint()?.read ?? 0
    invalidate()
  }
  const source = createDomTextureSource(element, 1, 1, { label, onError })
  setParkedHittable(source.element, false)
  const twin: Twin = {
    element, source, tex: createGpuSurfaceTexture(renderer),
    upload: { lastPaint: -1, extraUploads: 0 }, failedAt: null,
    awaitedRead: 0, awaitedKey: '', shownKey: '', unsubscribe: source.subscribePaint(invalidate),
  }
  return twin
}

/** Whether the twin's latest capture failed: no read since the failure has landed. */
const captureFailing = (twin: Twin) => twin.failedAt !== null && (twin.source.currentPaint()?.read ?? 0) <= twin.failedAt

function repaintTwin(twin: Twin, key: string): void {
  twin.awaitedRead = twin.source.nextRead()
  twin.awaitedKey = key
  twin.source.repaint({ immediate: true })
}

const paintedAwaited = (twin: Twin) => (twin.source.currentPaint()?.read ?? -1) >= twin.awaitedRead

function chromeKey(chrome: SurfaceChrome): string {
  return [chrome.radii.map(px).join(' '), `rgb(0 0 0 / ${chrome.boxAlpha})`, boxShadowCss(chrome.shadow), ...chrome.outlines.map(outlineCss)].join('|')
}

function disposeTwin(twin: Twin): void {
  twin.unsubscribe()
  twin.tex.dispose()
  twin.source.dispose()
}

/** What a draw needs to subtract the CSS shadow: its weight and both twins' paints. */
export interface ShadowApartTerms {
  readonly weight: number
  readonly twinShare: readonly [number, number]
  readonly twinOrigin: readonly [number, number]
  readonly shadowed: GPUTextureView
  readonly unshadowed: GPUTextureView
  readonly sampler: GPUSampler
}

export interface ShadowApart {
  /** Restyles the twins to the root's shadow, outlines and radii, and pads their stores as the Surface's. */
  sync(chrome: SurfaceChrome, pad: number): void
  /** Whether both twins have painted this chrome at this box and density, and the material that subtracts them is built. Sizes them to it first. */
  readyFor(chrome: SurfaceChrome, size: readonly [number, number], scale: number): boolean
  /** Whether the material that subtracts the twins failed to build, or a twin's latest capture failed. */
  failed(): boolean
  /** The terms at an altitude in CSS px, for the chrome, box and density of the paint the card shows; null until both twins hold a paint of them. */
  terms(altitude: number, chrome: SurfaceChrome, size: readonly [number, number], scale: number, mips: boolean): ShadowApartTerms | null
  /** The default plane's material with `terms` applied; null until it has built. */
  material(terms: ShadowApartTerms): GpuMaterial | null
  dispose(): void
}

interface ChromeKeyInputs {
  chrome: SurfaceChrome | null
  width: number
  height: number
  scale: number
  key: string
}

export function createShadowApart(renderer: GpuRenderer, invalidate: () => void, dock: () => HTMLElement | null): ShadowApart {
  const shadowed = createTwin(renderer, 'shadow-apart', invalidate)
  const unshadowed = createTwin(renderer, 'shadow-apart-base', invalidate)
  const twins = [shadowed, unshadowed]
  const { material: mat, apply } = createShadowApartMaterial(renderer)
  let failed = false
  void mat.ready.then(invalidate, () => { failed = true; invalidate() })
  let styled = ''
  let pad = 0
  let sized = ''
  const box = { width: 1, height: 1, scale: 1 }
  const layout = (twin: Twin) => {
    Object.assign(twin.element.style, { width: px(box.width), height: px(box.height) })
    twin.source.setSize(box.width, box.height)
    twin.source.setScale(box.scale)
    twin.source.setPad(pad)
    repaintTwin(twin, `${styled}|${sized}`)
  }
  const sizeTo = ([width, height]: readonly [number, number], scale: number) => {
    if (sized && width === box.width && height === box.height && scale === box.scale) return
    sized = `${width} ${height} ${scale}`
    Object.assign(box, { width, height, scale })
    for (const twin of twins) layout(twin)
  }
  const keyed: ChromeKeyInputs = { chrome: null, width: NaN, height: NaN, scale: NaN, key: '' }
  const keyOf = (chrome: SurfaceChrome, [width, height]: readonly [number, number], scale: number) => {
    const sameInputs = keyed.chrome === chrome && keyed.width === width && keyed.height === height && keyed.scale === scale
    if (!sameInputs) Object.assign(keyed, { chrome, width, height, scale, key: `${chromeKey(chrome)}|${width} ${height} ${scale}` })
    return keyed.key
  }
  return {
    sync(chrome, nextPad) {
      const next = chromeKey(chrome)
      if (next === styled && nextPad === pad) return
      styled = next
      pad = nextPad
      const radius = chrome.radii.map(px).join(' ')
      for (const twin of twins) {
        Object.assign(twin.element.style, { position: 'relative', background: `rgb(0 0 0 / ${chrome.boxAlpha})`, borderRadius: radius })
        twin.element.replaceChildren(...chrome.outlines.map((outline) => Object.assign(document.createElement('div'), { style: outlineCss(outline) })))
      }
      shadowed.element.style.boxShadow = boxShadowCss(chrome.shadow)
      if (sized) for (const twin of twins) layout(twin)
    },
    readyFor(chrome, size, scale) {
      sizeTo(size, scale)
      const key = keyOf(chrome, size, scale)
      return mat.isReady() && twins.every((twin) => twin.awaitedKey === key && paintedAwaited(twin))
    },
    failed: () => failed || twins.some(captureFailing),
    terms(altitude, chrome, size, scale, mips) {
      sizeTo(size, scale)
      const key = keyOf(chrome, size, scale)
      for (const twin of twins) {
        dockSourceHost(twin.source, dock())
        if (twin.awaitedKey !== key && twin.shownKey === key) continue
        if (uploadNewPaint(twin.source, twin.tex, twin.upload, mips) && paintedAwaited(twin)) twin.shownKey = twin.awaitedKey
      }
      const weight = cssShadowWeight(altitude, true)
      if (!twins.every((twin) => twin.tex.uploaded() && twin.shownKey === key)) return null
      const shadowedView = shadowed.tex.view('rgba8unorm')
      const unshadowedView = unshadowed.tex.view('rgba8unorm')
      if (!shadowedView || !unshadowedView) return null
      return { weight, twinShare: shadowed.tex.share(size), twinOrigin: shadowed.tex.origin(), shadowed: shadowedView, unshadowed: unshadowedView, sampler: shadowed.tex.sampler }
    },
    material(terms) {
      if (!mat.isReady()) return null
      apply(terms)
      return mat
    },
    dispose() {
      mat.dispose()
      for (const twin of twins) disposeTwin(twin)
    },
  }
}
