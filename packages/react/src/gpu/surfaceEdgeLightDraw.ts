// Surface edge light draw — the two draws that light a `/gpu` card's rounded
// outline: a glow on what is behind the card, and over the card the line on
// its outline with the glow just inside it.
//
// The law: the light is two draws beside the card's own, so the card draws
// the same with it and without it. The face runs the
// card material's own vertex stage, so it lands on the card's pixels and
// bends with it. A material that shares no stage, as one that samples a
// video, draws a flat plane, and the face draws that plane. One that moves
// its vertices and shares no stage gets no light, since nothing here can
// follow it. The outer glow lights the ground under a flat card and stays off
// under a bent one.
//
// The page copy has no edge light, so the light fades in once the page has
// let go and out before it takes the content back (edgeLightLaw.ts).
//
// Ownership: the `edgeLight()` effect loads this module, and
// `surfaceEffects.ts` keeps one per Surface that lists it; `surfaceTick.ts`
// puts the glow before the card and the face after it. The shaders are compiled from
// packages/cli/src/edgeLight/, twins of SurfaceEdgeLightMeshes.tsx.
// `edgeLightPageCuts.ts` tells the glow which cards on the page stop it.

import { EDGE_LOOK } from '@munari/core'
import { createEdgeFade, edgeLightValues, type EdgeFadeFrame, type SurfaceEdgeLight } from '../primitives/surface/edgeLightLaw'
import { createEdgeLightPageCuts } from './edgeLightPageCuts'
import { retireGpuResource } from './gpuRetire'
import { edgeLightFaceManifest } from './edgeLight/edgeLightFace.gen'
import { edgeLightGlowManifest } from './edgeLight/edgeLightGlow.gen'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_UNIFORM, GPU_SHADER_STAGE_FRAGMENT } from './gpuConstants'
import type { GpuDrawItem, GpuMaterial } from './gpuDrawTypes'
import { DEFAULT_UNLIT_SURFACE_WGSL, resolveKeyLight, type CanvasKeyLight, type GpuRenderer } from './gpuGeometry'
import { createUniformWriter } from './gpuUniformWriter'
import { hexToLinearRgb } from '../lib/linearColor'
import type { ViewportState } from './host'
import type { MaterialManifest } from './manifest'
import { transformPoint, type Mat4 } from './math'
import { BEHIND_LAYER, frameBindGroups, SCREEN_BLEND } from './surfaceDrawState'
import type { EffectEnvironment, EffectRuntime } from './surfaceEffect'
import { landingCover } from './surfaceLanding'
import { createBorderRingGeometry, hasNoApron, PLAIN_FACE_RING_WGSL } from './edgeLightRing'
import { createSurfacePipeline, DEPTH_TEST_ONLY, fragmentConstants, submittedDepth } from './surfacePipelineDepth'
import { PLANE_VERTEX_BUFFERS } from './surfacePlane'
import type { DrawList } from './webgpuDraws'

export interface EdgeLightFrame {
  readonly edgeLight: SurfaceEdgeLight
  readonly card: GpuDrawItem
  /** The store's bytes: its `rgba8unorm` view. */
  readonly raw: GPUTextureView | null
  readonly fade: EdgeFadeFrame
  readonly key: CanvasKeyLight | null
  readonly worldToCard: Mat4
  /** The color the card's material draws where the capture is clear, sRGB hex; null when the capture draws all of it. */
  readonly body: string | null
  /** The lit Surface's id and page element. */
  readonly owner: string
  readonly element: Element | null
  readonly canvas: HTMLCanvasElement
  readonly viewport: ViewportState
  /** The frame's draw list, complete once the frame's pre-passes run. */
  readonly items: DrawList
}

export interface EdgeLightDraws {
  /** Draws before the card; null under a bent one. */
  readonly glow: GpuDrawItem | null
  /** Draws after the card. */
  readonly face: GpuDrawItem
}

export interface SurfaceEdgeLightDraw {
  /** How far the outer glow reaches past the card's box, CSS px. */
  readonly reach: number
  /** Whether the light can draw with `card`: undefined while a pipeline builds, false when it cannot follow the card's vertices. */
  drawsWith(card: GpuMaterial): boolean | undefined
  /** Asks for every pipeline that lights `card`, the plain plane's too, and says whether none is still building. */
  prewarm(card: GpuMaterial): boolean
  /** This frame's draws, or null while the light is out. Steps the fade, so it runs once a frame. */
  draws(frame: EdgeLightFrame): EdgeLightDraws | null
  /** Whether the next frame's light differs with nothing else moving. */
  fading(): boolean
  /** Whether a landing has to wait at `now` for the light to go out. */
  holdsLanding(now: number): boolean
  dispose(): void
}

interface EdgeLightProgram {
  readonly uniformLayout: GPUBindGroupLayout
  /** The uniforms, and the cuts of `edgeLightPageCuts.ts`. */
  readonly glowLayout: GPUBindGroupLayout
  readonly face: GPUShaderModule
  readonly glow: GPUShaderModule
}

const programs = new WeakMap<GPUDevice, EdgeLightProgram>()

function edgeLightProgram(device: GPUDevice): EdgeLightProgram {
  let program = programs.get(device)
  if (!program) {
    const uniforms: GPUBindGroupLayoutEntry = { binding: 0, visibility: GPU_SHADER_STAGE_FRAGMENT, buffer: { type: 'uniform' } }
    const cuts: GPUBindGroupLayoutEntry = { binding: 1, visibility: GPU_SHADER_STAGE_FRAGMENT, buffer: { type: 'read-only-storage' } }
    program = {
      uniformLayout: device.createBindGroupLayout({ label: 'munari-edge-light', entries: [uniforms] }),
      glowLayout: device.createBindGroupLayout({ label: 'munari-edge-light-glow', entries: [uniforms, cuts] }),
      face: device.createShaderModule({ label: 'munari-edge-light-face', code: edgeLightFaceManifest.wgsl }),
      glow: device.createShaderModule({ label: 'munari-edge-light-glow', code: edgeLightGlowManifest.wgsl }),
    }
    programs.set(device, program)
  }
  return program
}

/** Undefined while it builds, null when it cannot. */
type BuiltPipeline = GPURenderPipeline | null | undefined

interface FacePipeline {
  readonly pipeline: BuiltPipeline
  /** It draws the flat plane rather than the card material's own vertices. */
  readonly plain: boolean
  /** It draws the hollow border ring rather than the card's full geometry. */
  readonly ring: boolean
}

/** The pipelines of one renderer's edge lights, by the vertex stage they run. */
function edgeLightPipelines(renderer: GpuRenderer, program: EdgeLightProgram, settled: () => void) {
  const { device } = renderer
  const built = new Map<string, GPURenderPipeline | null>()
  const requested = new Set<string>()

  const layout = (label: string, groups: readonly GPUBindGroupLayout[], own = program.uniformLayout) => {
    const bindGroupLayouts = [...groups]
    while (bindGroupLayouts.length < 3) bindGroupLayouts.push(renderer.emptyBindGroupLayout)
    bindGroupLayouts.push(own)
    return device.createPipelineLayout({ label, bindGroupLayouts })
  }
  const fragment = (module: GPUShaderModule, manifest: Pick<MaterialManifest, 'wgsl' | 'fragmentEntry' | 'constants'>): GPUFragmentState => ({
    module, entryPoint: manifest.fragmentEntry, constants: fragmentConstants(manifest), targets: [{ format: renderer.format, blend: SCREEN_BLEND }],
  })
  const request = (key: string, build: () => Promise<GPURenderPipeline>): BuiltPipeline => {
    if (!requested.has(key)) {
      requested.add(key)
      renderer
        .getOrCreatePipelines(key, async () => {
          const color = await build()
          return { color, warm: color }
        })
        .then(
          ({ color }) => built.set(key, color),
          (error) => {
            built.set(key, null)
            if (process.env.NODE_ENV !== 'production') console.error("[munari/gpu] an edge light's pipeline failed to build. A material's vertex stage must pass the plane's uv at @location(0).", error)
          },
        )
        .finally(settled)
    }
    return built.get(key)
  }

  const plainFaceKey = (depthTest: boolean, useRing: boolean) => `edge-light-face|plain${useRing ? '-ring' : ''}|${String(depthTest)}`
  const plainFace = (depthTest: boolean, useRing: boolean) => request(plainFaceKey(depthTest, useRing), () => {
    const vertex = device.createShaderModule({
      label: useRing ? 'munari-edge-light-plain-ring' : 'munari-edge-light-plain',
      code: useRing ? PLAIN_FACE_RING_WGSL : DEFAULT_UNLIT_SURFACE_WGSL,
    })
    return createSurfacePipeline(device, { depthTest, depthWrite: false, onCard: true }, true, {
      label: useRing ? 'munari-edge-light-plain-ring' : 'munari-edge-light-plain',
      // A card that reads the backdrop has it bound at group 2 whatever its material binds.
      layout: layout('munari-edge-light-plain', [renderer.surfaceBindGroupLayout, renderer.emptyBindGroupLayout, renderer.backdropBindGroupLayout]),
      vertex: { module: vertex, entryPoint: 'vsMain', buffers: [...PLANE_VERTEX_BUFFERS] },
      fragment: fragment(program.face, edgeLightFaceManifest),
      primitive: { topology: 'triangle-list', cullMode: 'back' },
    })
  })

  const plainFaceFor = (card: GpuMaterial, useRing: boolean): BuiltPipeline => {
    if (card.deformsVertices) return null
    const own = card.pipelineFor(true)
    return own ? plainFace(submittedDepth(own)?.depthTest ?? true, useRing) : undefined
  }
  const readyPlainFace = (card: GpuMaterial, useRing: boolean): GPURenderPipeline | null => {
    if (card.deformsVertices) return null
    const own = card.pipelineFor(true)
    return own ? built.get(plainFaceKey(submittedDepth(own)?.depthTest ?? true, useRing)) ?? null : null
  }
  const face = (card: GpuMaterial, useRing: boolean): FacePipeline => {
    const stage = card.vertexStage ? card.vertexStage() : null
    if (stage === null) return { pipeline: plainFaceFor(card, useRing), plain: true, ring: useRing }
    if (stage === undefined) return { pipeline: undefined, plain: false, ring: false }
    const pipeline = request(`edge-light-face|${stage.key}`, () =>
      stage.pipeline(layout('munari-edge-light-face', stage.bindGroupLayouts), fragment(program.face, edgeLightFaceManifest), true, 'munari-edge-light-face'))
    return { pipeline, plain: false, ring: false }
  }

  return {
    face,
    plainFaceFor,
    /** The face to draw this frame. A finish that changes kind swaps its vertex stage while the card shows, and a ready plain plane stands in until the new pipeline builds. */
    faceNow(card: GpuMaterial, useRing: boolean): FacePipeline {
      const own = face(card, useRing)
      const standIn = plainFaceFor(card, useRing)
      if (own.pipeline !== undefined) return own
      if (standIn) return { pipeline: standIn, plain: true, ring: useRing }
      const alt = readyPlainFace(card, !useRing)
      return alt ? { pipeline: alt, plain: true, ring: !useRing } : own
    },
    glow: () => request('edge-light-glow', () => createSurfacePipeline(device, DEPTH_TEST_ONLY, true, {
      label: 'munari-edge-light-glow',
      layout: layout('munari-edge-light-glow', [renderer.surfaceBindGroupLayout], program.glowLayout),
      vertex: { module: program.glow, entryPoint: edgeLightGlowManifest.vertexEntry, buffers: [...PLANE_VERTEX_BUFFERS] },
      fragment: fragment(program.glow, edgeLightGlowManifest),
      primitive: { topology: 'triangle-list', cullMode: edgeLightGlowManifest.cullMode },
    })),
  }
}

/** The point under the key on the card, CSS px from its center, y down. The key hangs over the card's own depth, as it does over the page's. */
function keyOnCard({ card, key, viewport: { cameraX, cameraY, cameraZ }, worldToCard }: EdgeLightFrame & { readonly key: CanvasKeyLight }): readonly [number, number] {
  const depth = card.modelWorld[14] ?? 0
  const scale = (cameraZ - depth) / cameraZ
  const [x, y, z] = key.position
  const [localX, localY] = transformPoint(worldToCard, cameraX + (x - cameraX) * scale, cameraY + (y - cameraY) * scale, depth + z * scale)
  return [localX, -localY]
}

/** `settled` runs when a pipeline finishes building or fails, and `redraw` draws the canvas before the browser next paints. */
export function createSurfaceEdgeLight(renderer: GpuRenderer, settled: () => void, redraw: () => void): SurfaceEdgeLightDraw {
  const { device } = renderer
  const { customUniforms } = edgeLightFaceManifest
  if (!customUniforms) throw new Error('munari: the edge light shader declares no uniforms.')
  const program = edgeLightProgram(device)
  let disposed = false
  const pipelines = edgeLightPipelines(renderer, program, () => { if (!disposed) settled() })
  const buffer = device.createBuffer({ label: 'munari-edge-light', size: customUniforms.byteSize, usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST })
  const uniforms = createUniformWriter(device, buffer, new Float32Array(customUniforms.byteSize / 4))
  const uniformView = new DataView(uniforms.data.buffer)
  const group = device.createBindGroup({ layout: program.uniformLayout, entries: [{ binding: 0, resource: { buffer } }] })
  const pageCuts = createEdgeLightPageCuts(renderer, program.glowLayout, buffer, redraw)
  const ring = createBorderRingGeometry(device)
  const bindFace = frameBindGroups(renderer)
  const bindGlow = frameBindGroups(renderer)
  const fade = createEdgeFade()

  let glowMaterial: { readonly pipeline: GPURenderPipeline; readonly material: GpuMaterial } | null = null
  const glowWith = (pipeline: GPURenderPipeline): GpuMaterial => {
    if (glowMaterial?.pipeline !== pipeline) {
      glowMaterial = {
        pipeline,
        material: {
          ready: Promise.resolve(),
          isReady: () => true,
          usesDynamicFrameOffset: true,
          writeCustomUniforms() {},
          ensureBindGroup: bindGlow,
          extraBindGroups: () => pageCuts.groups,
          pipelineFor: () => pipeline,
          updateFrameUniforms() {},
          dispose() {},
        },
      }
    }
    return glowMaterial.material
  }

  const glowOf = (frame: EdgeLightFrame, beside: GpuDrawItem, pipeline: GPURenderPipeline): GpuDrawItem => {
    const { card, owner, element, canvas, viewport, items } = frame
    const reach = () => landingCover(card.mvp, card.size[0] + EDGE_LOOK.outerReach * 2, card.size[1] + EDGE_LOOK.outerReach * 2, viewport)
    return {
      ...beside,
      geometry: ring,
      material: glowWith(pipeline),
      layer: BEHIND_LAYER,
      prePass: (_encoder, draws) => pageCuts.update({ owner, element, renderOrder: card.renderOrder ?? 0, canvas, reach, items }, draws),
    }
  }

  let faceMaterial: { readonly card: GpuMaterial; readonly pipeline: GPURenderPipeline; readonly material: GpuMaterial } | null = null
  const faceWith = (card: GpuMaterial, pipeline: GPURenderPipeline, plain: boolean): GpuMaterial => {
    if (faceMaterial?.card !== card || faceMaterial.pipeline !== pipeline) {
      const plainGroups = [renderer.emptyBindGroup, renderer.dummyBackdropBindGroup, group]
      faceMaterial = {
        card, pipeline,
        material: {
          ...card,
          isReady: () => true,
          usesDynamicFrameOffset: true,
          extraAttributes: plain ? undefined : card.extraAttributes,
          ensureBindGroup: bindFace,
          extraBindGroups: () => {
            if (plain) return plainGroups
            const groups = [...(card.extraBindGroups?.() ?? [])]
            while (groups.length < 2) groups.push(renderer.emptyBindGroup)
            groups.push(group)
            return groups
          },
          pipelineFor: () => pipeline,
        },
      }
    }
    return faceMaterial.material
  }

  return {
    reach: EDGE_LOOK.outerReach,
    drawsWith(card) {
      const { pipeline } = pipelines.face(card, true)
      const glow = pipelines.glow()
      if (pipeline === null) return false
      return pipeline === undefined || glow === undefined ? undefined : true
    },
    prewarm: (card) => {
      const own = pipelines.face(card, true).pipeline
      const standIn = own === undefined || own === null ? pipelines.plainFaceFor(card, true) : null
      return [own, standIn, pipelines.glow()].every((pipeline) => pipeline !== undefined)
    },
    draws(frame) {
      const { card, key, raw, edgeLight, body } = frame
      const flat = !card.geometry.deformed && !card.material.deformsVertices
      const useRing = flat && hasNoApron(card.uvRect)
      const { pipeline, plain, ring: drawRing } = pipelines.faceNow(card.material, useRing)
      const glowPipeline = pipelines.glow()
      // The two draws fade in together, once both are built. A glow that failed to build is null and holds nothing back.
      const built = Boolean(pipeline) && glowPipeline !== undefined
      const canvasMayDraw = frame.fade.canvasMayDraw && built && key !== null
      const share = fade.step({ ...frame.fade, canvasMayDraw })
      const isLit = share > 0 && pipeline && key && raw
      const values = edgeLightValues(edgeLight, share)
      const hasGlow = isLit && flat && glowPipeline && values.outerGlow > 0
      if (!hasGlow) pageCuts.rest()
      if (!isLit) return null
      customUniforms.pack({
        ...values,
        light: keyOnCard({ ...frame, key }),
        power: key.brightness,
        color: hexToLinearRgb(edgeLight.color ?? key.color),
        body: hexToLinearRgb(body ?? '#000000'),
      }, uniformView, 0)
      uniforms.flush()
      const beside = { ...card, view: raw, onPassComplete: undefined }
      return {
        glow: hasGlow ? glowOf(frame, beside, glowPipeline) : null,
        face: { ...beside, geometry: plain && drawRing ? ring : card.geometry, material: faceWith(card.material, pipeline, plain) },
      }
    },
    fading: fade.moving,
    holdsLanding: fade.holdsLanding,
    dispose() {
      disposed = true
      pageCuts.dispose()
      retireGpuResource(renderer.device, buffer)
      ring.dispose()
      glowMaterial = null
      faceMaterial = null
    },
  }
}

export function createEffect({ renderer, changed, redraw }: EffectEnvironment, options: SurfaceEdgeLight): EffectRuntime<SurfaceEdgeLight> {
  const light = createSurfaceEdgeLight(renderer, changed, redraw)
  let edgeLight = options
  return {
    reach: light.reach,
    readsKeyLight: true,
    update(next) { edgeLight = next },
    isSettled: (material) => light.drawsWith(material) !== undefined,
    prewarm: (material) => light.prewarm(material),
    draws({ tick: { frame, surface, lighting }, card, tex, shown }) {
      const { canvas } = surface.inputs.host
      if (!canvas) return null
      const drawn = light.draws({
        edgeLight,
        card,
        raw: tex.view('rgba8unorm'),
        // The page copy has no light, so the canvas shows none until the page lets go.
        fade: {
          canvasMayDraw: card.colorWrite && !surface.pageHeld,
          targetInScene: surface.headedToScene(),
          progress: surface.crossing.ramp,
          time: frame.nowMs,
        },
        key: resolveKeyLight(frame.viewport, lighting),
        worldToCard: surface.invWorldMat,
        body: shown.kind === 'finish' ? shown.material.body.color : null,
        owner: surface.id,
        element: surface.props.placeEl,
        canvas,
        viewport: frame.viewport,
        items: frame.items,
      })
      return drawn && { behind: drawn.glow ? [drawn.glow] : undefined, front: [drawn.face] }
    },
    isMoving: light.fading,
    holdsLanding: light.holdsLanding,
    dispose: light.dispose,
  }
}
