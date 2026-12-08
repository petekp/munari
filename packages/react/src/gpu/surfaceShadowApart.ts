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
// Ownership: `surfaceSlots.ts` keeps one per Surface that sets
// `fadeCssShadow` and draws its pad; `surfaceTick.ts` draws the plane with
// its material once both twins hold a paint of the current box.

import { createDomTextureSource, setParkedHittable, type DomTextureSource, type SurfaceChrome, type SurfaceOutline, type SurfaceShadowLayer } from '@munari/core'
import { createDynamicManifestDriver } from './dynamicTextures'
import { createGpuSurfaceTexture, DEFAULT_UNLIT_SURFACE_WGSL, type GpuMaterial, type GpuRenderer, type GpuSurfaceTexture } from './gpuGeometry'
import { unlitSurfaceManifest, type MaterialManifest } from './manifest'
import { dockSourceHost, uploadNewPaint, type PaintUploadState } from './surfaceDom'
import { cssShadowWeight } from './surfaceShadow'

interface ShadowApartValues {
  readonly weight: number
  /** Where the twins' paint lies: both hold a paint of the current box at the same pad. */
  readonly twinShare: readonly [number, number]
  readonly twinOrigin: readonly [number, number]
}

const SHADOW_APART_WGSL = DEFAULT_UNLIT_SURFACE_WGSL + /* wgsl */ `
struct ShadowApart {
  weight: f32,
  twinShare: vec2f,
  twinOrigin: vec2f,
};

@group(1) @binding(0) var<uniform> apart: ShadowApart;
@group(1) @binding(1) var shadowedSamp: sampler;
@group(1) @binding(2) var shadowedTex: texture_2d<f32>;
@group(1) @binding(3) var unshadowedSamp: sampler;
@group(1) @binding(4) var unshadowedTex: texture_2d<f32>;

@fragment
fn fsShadowApart(@location(0) uv: vec2f) -> @location(0) vec4f {
  let p = samplePlane(tex, samp, uv, frame._r1.zw, frame.paintOrigin.xy);
  let shadow = samplePlane(shadowedTex, shadowedSamp, uv, apart.twinShare, apart.twinOrigin)
    - samplePlane(unshadowedTex, unshadowedSamp, uv, apart.twinShare, apart.twinOrigin);
  let c = max(p - (1.0 - apart.weight) * shadow, vec4f(0.0));
  if (c.a < 0.004) { discard; }
  return c;
}
`

const shadowApartManifest: MaterialManifest<ShadowApartValues> = {
  ...unlitSurfaceManifest,
  name: 'unlit-surface-shadow-apart',
  wgsl: SHADOW_APART_WGSL,
  fragmentEntry: 'fsShadowApart',
  customUniforms: {
    byteSize: 32,
    initial: { weight: 1, twinShare: [1, 1], twinOrigin: [0, 0] },
    pack(values, view, offset) {
      view.setFloat32(offset, values.weight, true)
      view.setFloat32(offset + 8, values.twinShare[0], true)
      view.setFloat32(offset + 12, values.twinShare[1], true)
      view.setFloat32(offset + 16, values.twinOrigin[0], true)
      view.setFloat32(offset + 20, values.twinOrigin[1], true)
    },
  },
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
  /** The first read that holds the twin as last styled or sized. */
  awaitedRead: number
  readonly unsubscribe: () => void
}

function createTwin(renderer: GpuRenderer, label: string, invalidate: () => void): Twin {
  const element = document.createElement('div')
  const source = createDomTextureSource(element, 1, 1, { label })
  setParkedHittable(source.element, false)
  return {
    element, source, tex: createGpuSurfaceTexture(renderer),
    upload: { lastPaint: -1, extraUploads: 0, paintReadAt: null },
    awaitedRead: 0, unsubscribe: source.subscribePaint(invalidate),
  }
}

function repaintTwin(twin: Twin): void {
  twin.awaitedRead = twin.source.nextRead()
  twin.source.repaint({ immediate: true })
}

function disposeTwin(twin: Twin): void {
  twin.unsubscribe()
  twin.tex.dispose()
  twin.source.dispose()
}

export interface ShadowApart {
  /** Restyles the twins to the root's shadow, outlines and radii, and pads their stores as the Surface's. */
  sync(chrome: SurfaceChrome, pad: number): void
  /** The plane's material at an altitude in CSS px, for a box and density; null until both twins hold a paint of them. */
  material(altitude: number, size: readonly [number, number], scale: number, mips: boolean): GpuMaterial | null
  dispose(): void
}

export function createShadowApart(renderer: GpuRenderer, invalidate: () => void, dock: () => HTMLElement | null): ShadowApart {
  const shadowed = createTwin(renderer, 'shadow-apart', invalidate)
  const unshadowed = createTwin(renderer, 'shadow-apart-base', invalidate)
  const twins = [shadowed, unshadowed]
  const driver = createDynamicManifestDriver(shadowApartManifest, [
    { textureBinding: 2, samplerBinding: 1, getView: () => shadowed.tex.view('rgba8unorm') },
    { textureBinding: 4, samplerBinding: 3, getView: () => unshadowed.tex.view('rgba8unorm') },
  ])
  const mat = driver.factory.create(renderer)
  void mat.ready.then(invalidate, invalidate)
  let styled = ''
  let pad = 0
  let sized = ''
  const box = { width: 1, height: 1, scale: 1 }
  let written = ''
  const layout = (twin: Twin) => {
    Object.assign(twin.element.style, { width: px(box.width), height: px(box.height) })
    twin.source.setSize(box.width, box.height)
    twin.source.setScale(box.scale)
    twin.source.setPad(pad)
    repaintTwin(twin)
  }
  return {
    sync(chrome, nextPad) {
      const radius = chrome.radii.map(px).join(' ')
      const shadowCss = boxShadowCss(chrome.shadow)
      const outlines = chrome.outlines.map(outlineCss)
      const box = `rgb(0 0 0 / ${chrome.boxAlpha})`
      const next = [nextPad, radius, box, shadowCss, ...outlines].join('|')
      if (next === styled) return
      styled = next
      pad = nextPad
      for (const twin of twins) {
        Object.assign(twin.element.style, { position: 'relative', background: box, borderRadius: radius })
        twin.element.replaceChildren(...outlines.map((css) => Object.assign(document.createElement('div'), { style: css })))
      }
      shadowed.element.style.boxShadow = shadowCss
      if (sized) for (const twin of twins) layout(twin)
    },
    material(altitude, [width, height], scale, mips) {
      const nextSized = `${width} ${height} ${scale}`
      if (nextSized !== sized) {
        sized = nextSized
        Object.assign(box, { width, height, scale })
        for (const twin of twins) layout(twin)
      }
      for (const twin of twins) {
        dockSourceHost(twin.source, dock())
        uploadNewPaint(twin.source, twin.tex, twin.upload, mips)
      }
      const current = twins.every((twin) => twin.tex.uploaded() && twin.tex.uploadedRead() >= twin.awaitedRead)
      if (!current || !mat.isReady()) return null
      const weight = cssShadowWeight(altitude, true)
      const twinShare = shadowed.tex.share([width, height])
      const twinOrigin = shadowed.tex.origin()
      const next = [weight, ...twinShare, ...twinOrigin].join(' ')
      if (next !== written) {
        written = next
        driver.writeUniforms(mat, { weight, twinShare, twinOrigin })
      }
      return mat
    },
    dispose() {
      mat.dispose()
      for (const twin of twins) disposeTwin(twin)
    },
  }
}
