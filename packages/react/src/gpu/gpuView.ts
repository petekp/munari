// WebGPU view — one more draw from an existing Surface's uploaded paint.
// When Surface.HTML draws itself, a missing view cannot delay its handoff.
// With drawInScene disabled, views are samplers under decision #95. Only a
// submitted color draw can take the content away from the page.

import { crossingDraws, crossingPresentation } from '@munari/core'
import { createManifestMaterial, unlitSurfaceManifest, type MaterialManifest, type ManifestMaterial } from './manifest'
import { SURFACE_PLANE_WGSL } from './gpuGeometry'
import { createPlaneGeometry, type GpuGeometry } from './surfacePlane'
import { freeAfterFrame, hostInternals, type RegisteredSurface, type ViewMapping } from './host'
import { buildWorldAndMvp, matchDomPose, resolveRenderOrder } from './surfaceDom'
import { mat4Identity } from './math'
import { inWindow } from '../primitives/surface/canvasScroll'
import { placeView, samePicture, watchView, type ViewOptions } from '../primitives/surface/viewPlacement'
import type { ViewSource } from './SurfaceView'

type ViewInk = Pick<NonNullable<ReturnType<typeof placeView>>, 'opacity' | 'clip'>

const fullInk: ViewInk = { opacity: 1, clip: [0, 0, 1, 1] }
const viewManifest: MaterialManifest<ViewInk> = {
  ...unlitSurfaceManifest,
  name: 'surface-view',
  depthTest: false,
  customUniforms: {
    byteSize: 32, initial: fullInk,
    pack({ opacity, clip }, data, offset) {
      clip.forEach((v, i) => data.setFloat32(offset + 4 * i, v, true))
      data.setFloat32(offset + 16, opacity, true)
    },
  },
  wgsl: SURFACE_PLANE_WGSL + /* wgsl */ `
struct ViewInk {
  clip: vec4f,
  opacity: f32,
}
@group(1) @binding(0) var<uniform> ink: ViewInk;

@fragment
fn fsMain(@location(0) uv: vec2f) -> @location(0) vec4f {
  let at = frame.paintOrigin.xy + vec2f(uv.x, 1.0 - uv.y) * frame._r1.zw;
  let color = textureSample(tex, samp, at);
  let pixel = applyCornerMask(color, surfaceRadiusMask(uv, frame.size, frame.radii)) * ink.opacity;
  let visible = all(uv >= ink.clip.xy) && all(uv <= ink.clip.zw);
  return select(vec4f(0.0), pixel, visible);
}
`,
}

export interface GpuView {
  update(options: ViewOptions): void
  dispose(): void
}

let sequence = 0

export function mountView(
  { runtime: source, host, captureRoot, root }: ViewSource,
  box: HTMLDivElement,
  changeNearby: (delta: 1 | -1) => void,
): GpuView {
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('Surface.View needs a mounted Surface.HTML.')
  const id = `gpu-view-${sequence++}`
  const world = mat4Identity()
  const inverse = mat4Identity()
  let options: ViewOptions = {}
  let mapping: ViewMapping | null = null
  let plane: GpuGeometry | null = null
  let material: ManifestMaterial<ViewInk> | null = null
  let ink = fullInk
  let drawn: ReturnType<typeof placeView> = null
  let owner = {}
  let available = false
  let shown = false
  let mounted = true

  const publish = () => {
    if (!mounted) return
    const state = shown ? 'ready' : 'pending'
    if (box.dataset.munariView !== state) box.dataset.munariView = state
  }

  const release = () => {
    mapping = null
    available = shown = false
    freeAfterFrame(host, plane)
    freeAfterFrame(host, material)
    plane = null
    material = null
    publish()
  }

  const prepare = () => {
    const renderer = host.renderer
    if (!mounted || !renderer || material) return
    plane = createPlaneGeometry(renderer.device, 1, 1)
    ink = fullInk
    const next = createManifestMaterial(renderer, viewManifest)
    material = next
    void next.ready.then(() => {
      if (material === next) host.invalidate()
    }, error => {
      if (material === next) globalThis.reportError(error)
    })
  }

  const attached = () => mounted && source.mounted && source.inputs.host === host && source.inputs.captureRoot === captureRoot && source.props.liveRoot === root
  const active = () => attached() && source.presentation() === 'scene'
  const canDraw = () => source.props.drawInScene ? active() : attached() && crossingDraws(source.crossing.phase).gl
  // The box also moves in the window when the page carries it along with the
  // canvas. Only a picture that differs from the last frame's takes a draw
  // (decisions/canvas-frames.md #153).
  const follow = () => {
    const paint = source.gpu.tex?.uploadedPaint()
    const { canvas } = host
    if (!paint || !canvas || !canDraw() || !inWindow(canvas.getBoundingClientRect())) return
    const now = placeView(paint, root, box, box.getBoundingClientRect(), options, canvas)
    if (!samePicture(drawn, now)) internal.drawBeforePaint()
  }
  const view: RegisteredSurface = {
    id,
    pointerEvents: () => options.pointerEvents ?? source.props.pointerEvents,
    pointerRoute: () => 'relay',
    exclusive: () => false,
    deformed: () => false,
    hears: () => active() && shown,
    viewOwner: () => attached() && available && source.inScene ? owner : null,
    observesKeyLight: () => false,
    element: () => root,
    sourceHost: () => source.source?.host ?? null,
    captureRoot: () => captureRoot,
    pageEl: () => null,
    placeEl: () => box,
    resting: () => false,
    size: () => mapping?.size ?? [0, 0],
    radii: () => mapping?.radii ?? [0, 0, 0, 0],
    geometry: () => plane,
    worldMat: () => world,
    invWorldMat: () => inverse,
    viewMapping: () => mapping,
    onRendererLost: release,
    drawsInScene: () => available,
    hasSamplers: () => false,
    submitted() {},
    upload: () => null,
    tick(frame, _capture, bounds) {
      shown = false
      internal.deferPostRender(publish)
      const texture = source.gpu.tex
      const paint = texture?.uploadedPaint()
      const presentsSource = !source.props.drawInScene
      if (!bounds || !host.canvas || !canDraw()) {
        available = false
        drawn = null
        return
      }
      if (!texture || !paint || !material?.isReady() || !plane) return
      const placement = placeView(paint, root, box, bounds, options, host.canvas)
      drawn = placement
      available = placement !== null
      const sampled = texture.view('rgba8unorm')
      if (!placement || !sampled) return
      const { width, height, uMin, uMax, vMin, vMax, radii, size } = placement
      const pose = matchDomPose(bounds, frame.viewport, [1, 1])
      pose.sx = width
      pose.sy = height
      const [x, y] = texture.origin()
      const [sx, sy] = texture.share(paint.paintedSize)
      if (ink.opacity !== placement.opacity || ink.clip.some((v, i) => v !== placement.clip[i])) {
        ink = placement
        material.setUniforms(ink)
      }
      frame.items.push({
        owner: id, geometry: plane, material, view: sampled, resolveView: () => texture.view('rgba8unorm'), sampler: texture.sampler,
        modelWorld: world, mvp: buildWorldAndMvp(pose, frame.viewport.viewProj, world, inverse),
        size, radii, paintOrigin: [x + sx * uMin, y + sy * (1 - vMax)],
        surfaceShare: [sx * (uMax - uMin), sy * (vMax - vMin)],
        colorWrite: crossingPresentation(source.crossing.phase).gl,
        renderOrder: resolveRenderOrder(options.renderOrder ?? source.props.renderOrder + 1),
        onPassComplete(receipt) {
          if (!attached() || source.gpu.tex !== texture) return
          if (presentsSource) source.recordSampledDraw(receipt, id, true)
          if (!active() || !receipt.colorWritten || !receipt.triangles || receipt.samplesPending) return
          shown = true
          mapping = placement
          frame.drewColor.add(id)
          frame.surfaceDrawOrder.add(id)
        },
      })
    },
  }
  let near = false
  const proximity = (next: boolean) => {
    if (near === next) return
    near = next
    changeNearby(near ? 1 : -1)
  }
  const stop = internal.observeProximity(box, proximity)
  const unregister = host.registerSurface(view)
  const unwatch = watchView(box, follow, () => host.canvas?.parentElement ?? null)
  const unsubscribe = host.onReady(prepare)
  prepare()
  publish()
  return {
    update(next) {
      if (next.from !== options.from || next.through !== options.through) {
        owner = {}
        mapping = null
        shown = false
      }
      options = next
      host.invalidate()
    },
    dispose() {
      mounted = false
      stop()
      proximity(false)
      unwatch()
      unsubscribe()
      unregister()
      release()
      delete box.dataset.munariView
      box.style.removeProperty('--munari-view-ratio')
    },
  }
}
