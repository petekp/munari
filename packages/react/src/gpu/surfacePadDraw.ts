// Surface pad draw — the second draw that shows a padded capture's pad
// beside a `/gpu` material that draws the box alone: a custom material or a
// finish.
//
// The law: the card's material samples the box, uv 0..1, and cuts its
// corners at the radii (its draw sets no `cornersCarried`). This draw runs
// first and lays under the card what the card leaves of the padded raster P:
// with C = P masked at the radii, X = (P - C) / (1 - Ca), so C over X is P.
// A card that draws S in place of C gives P + (S - C) - (Sa - Ca) X. X is 0
// where the box is opaque, so there it differs by the shading alone. Drawn over the card
// instead, X would need alpha 1 wherever the mask falls below 1 inside an
// opaque box, and would replace the shading there. It runs the material's
// own vertex stage, so the pad lands where that stage places the apron's
// vertices and bends with the card (decisions.md #97). With
// `fadeCssShadow`, P loses (1 - w) of the twins' shadow first, as the
// default plane's does (decisions.md #103).
//
// The fault: the shadow pass drew gpu-studio's flight card's CSS shadow
// analytically under a box-only material. At the handoff it differed from
// the page on 2,970 px at device scale 1 and 29,315 px at 2, by up to 16
// levels, at the rounded corners (gate:handoff-fidelity, m2, 2026-12-08).
//
// Ownership: `surfaceSlots.ts` keeps one per Surface whose material draws
// the box alone over a padded store; `surfaceTick.ts` appends its draw before
// the card's.

import {
  DEFAULT_UNLIT_SURFACE_WGSL,
  FRAME_UNIFORM_BYTES,
  GPU_BUFFER_USAGE,
  GPU_SHADER_STAGE,
  type GpuDrawItem,
  type GpuMaterial,
  type GpuRenderer,
  type SurfaceVertexStage,
} from './gpuGeometry'
import type { ShadowApartTerms } from './surfaceShadowApart'

const PAD_WGSL = DEFAULT_UNLIT_SURFACE_WGSL + /* wgsl */ `
struct PadTerms {
  weight: f32,
  twinShare: vec2f,
  twinOrigin: vec2f,
};

@group(3) @binding(0) var<uniform> terms: PadTerms;
@group(3) @binding(1) var twinSamp: sampler;
@group(3) @binding(2) var shadowedTex: texture_2d<f32>;
@group(3) @binding(3) var unshadowedTex: texture_2d<f32>;

@fragment
fn fsPad(@location(0) uv: vec2f) -> @location(0) vec4f {
  let p = samplePlane(tex, samp, uv, frame._r1.zw, frame.paintOrigin.xy);
  let shadow = samplePlane(shadowedTex, twinSamp, uv, terms.twinShare, terms.twinOrigin)
    - samplePlane(unshadowedTex, twinSamp, uv, terms.twinShare, terms.twinOrigin);
  let raster = max(p - (1.0 - terms.weight) * shadow, vec4f(0.0));
  let onBox = all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0));
  let content = select(vec4f(0.0), applyCornerMask(p, surfaceRadiusMask(uv, frame.size, frame.radii)), onBox);
  let c = max(raster - content, vec4f(0.0)) / max(1.0 - content.a, 1e-4);
  if (max(max(c.a, c.r), max(c.g, c.b)) < 0.004) {
    discard;
  }
  return c;
}
`

const TERMS_BYTES = 32
const BLEND: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
}

interface PadDevice {
  readonly module: GPUShaderModule
  readonly termsLayout: GPUBindGroupLayout
}

const padDevices = new WeakMap<GPUDevice, PadDevice>()

function padDevice(device: GPUDevice): PadDevice {
  let entry = padDevices.get(device)
  if (!entry) {
    const visibility = GPU_SHADER_STAGE.FRAGMENT
    entry = {
      module: device.createShaderModule({ label: 'munari-surface-pad', code: PAD_WGSL }),
      termsLayout: device.createBindGroupLayout({
        label: 'munari-surface-pad-terms',
        entries: [
          { binding: 0, visibility, buffer: { type: 'uniform' } },
          { binding: 1, visibility, sampler: { type: 'filtering' } },
          { binding: 2, visibility, texture: { sampleType: 'float' } },
          { binding: 3, visibility, texture: { sampleType: 'float' } },
        ],
      }),
    }
    padDevices.set(device, entry)
  }
  return entry
}

type PadPipelines = { readonly color: GPURenderPipeline; readonly warm: GPURenderPipeline }

export interface SurfacePad {
  /**
   * Whether the pad can draw under `card`, undefined while its pipelines build. False when the
   * card shares no vertex stage or the pad's pipeline failed to build on it.
   */
  drawsUnder(card: GpuMaterial): boolean | undefined
  /**
   * The pad's draw under the card's, sampling the store's bytes through
   * `raw` (its `rgba8unorm` view), with the twins' terms while the card
   * fades its CSS shadow.
   */
  item(card: GpuDrawItem, raw: GPUTextureView | null, terms: ShadowApartTerms | null): GpuDrawItem | null
  dispose(): void
}

/** `settled` runs when a pipeline beside a card finishes building or fails. */
export function createSurfacePad(renderer: GpuRenderer, settled: () => void): SurfacePad {
  const { device } = renderer
  const { module, termsLayout } = padDevice(device)
  const built = new Map<string, PadPipelines | null>()
  const termsBuffer = device.createBuffer({ label: 'munari-surface-pad-terms', size: TERMS_BYTES, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST })
  const termsData = new Float32Array(TERMS_BYTES / 4)
  let written = ''
  let group: GPUBindGroup | null = null
  let groupViews: readonly [GPUTextureView, GPUTextureView, GPUSampler] | null = null
  let disposed = false

  const build = (stage: SurfaceVertexStage) => {
    const bindGroupLayouts = [...stage.bindGroupLayouts]
    while (bindGroupLayouts.length < 3) bindGroupLayouts.push(renderer.emptyBindGroupLayout)
    bindGroupLayouts.push(termsLayout)
    const layout = device.createPipelineLayout({ label: 'munari-surface-pad', bindGroupLayouts })
    const make = (colorWrite: boolean) =>
      stage.pipeline(
        layout,
        { module, entryPoint: 'fsPad', targets: [{ format: renderer.format, writeMask: colorWrite ? 0xf : 0, blend: BLEND }] },
        colorWrite,
        `munari-surface-pad-${colorWrite ? 'color' : 'warm'}`,
      )
    renderer
      .getOrCreatePipelines(`pad|${stage.key}`, async () => {
        const [color, warm] = await Promise.all([make(true), make(false)])
        return { color, warm }
      })
      .then(
        (pipes) => built.set(stage.key, pipes),
        (error) => {
          built.set(stage.key, null)
          if (process.env.NODE_ENV !== 'production') console.error("[munari/gpu] the pad's pipeline failed to build under this material. Its vertex stage must pass the plane's uv at @location(0).", error)
        },
      )
      .finally(() => { if (!disposed) settled() })
  }

  const requested = new Set<string>()
  // undefined while building; null when the pad cannot draw under the material.
  const pipelinesFor = (card: GpuMaterial): PadPipelines | null | undefined => {
    const stage = card.vertexStage ? card.vertexStage() : null
    if (!stage) return stage
    if (!requested.has(stage.key)) {
      requested.add(stage.key)
      build(stage)
    }
    return built.get(stage.key)
  }

  let frameGroup: GPUBindGroup | null = null
  let frameKey: readonly [GPUTextureView, GPUSampler, GPUBuffer] | null = null
  const bindFrame = (view: GPUTextureView, sampler: GPUSampler) => {
    const buffer = renderer.frameUniformBuffer
    if (frameGroup && frameKey?.[0] === view && frameKey[1] === sampler && frameKey[2] === buffer) return frameGroup
    frameKey = [view, sampler, buffer]
    frameGroup = device.createBindGroup({
      layout: renderer.surfaceBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer, offset: 0, size: FRAME_UNIFORM_BYTES } },
        { binding: 1, resource: sampler },
        { binding: 2, resource: view },
      ],
    })
    return frameGroup
  }
  let drawn: { card: GpuMaterial; pipes: PadPipelines; group: GPUBindGroup; material: GpuMaterial } | null = null

  const bind = (views: readonly [GPUTextureView, GPUTextureView, GPUSampler]) => {
    if (group && groupViews && views.every((view, i) => view === groupViews?.[i])) return group
    groupViews = views
    group = device.createBindGroup({
      layout: termsLayout,
      entries: [
        { binding: 0, resource: { buffer: termsBuffer, size: TERMS_BYTES } },
        { binding: 1, resource: views[2] },
        { binding: 2, resource: views[0] },
        { binding: 3, resource: views[1] },
      ],
    })
    return group
  }

  return {
    drawsUnder(card) {
      const pipes = pipelinesFor(card)
      return pipes === undefined ? undefined : pipes !== null
    },
    item(card, raw, terms) {
      const pipes = pipelinesFor(card.material)
      if (!pipes || !raw) return null
      const weight = terms?.weight ?? 1
      const share = terms?.twinShare ?? [1, 1]
      const origin = terms?.twinOrigin ?? [0, 0]
      const next = `${weight} ${share.join(' ')} ${origin.join(' ')}`
      if (next !== written) {
        written = next
        termsData.set([weight, 0, share[0], share[1], origin[0], origin[1]])
        device.queue.writeBuffer(termsBuffer, 0, termsData)
      }
      const termsGroup = bind(terms ? [terms.shadowed, terms.unshadowed, terms.sampler] : [raw, raw, card.sampler])
      const cardMaterial = card.material
      if (drawn?.card !== cardMaterial || drawn.pipes !== pipes || drawn.group !== termsGroup) {
        drawn = {
          card: cardMaterial, pipes, group: termsGroup,
          material: {
            ...cardMaterial,
            isReady: () => true,
            ensureBindGroup: bindFrame,
            extraBindGroups: () => {
              const groups = [...(cardMaterial.extraBindGroups?.() ?? [])]
              while (groups.length < 2) groups.push(renderer.emptyBindGroup)
              groups.push(termsGroup)
              return groups
            },
            pipelineFor: (colorWrite) => (colorWrite ? pipes.color : pipes.warm),
          },
        }
      }
      return { ...card, view: raw, material: drawn.material, onPassComplete: undefined }
    },
    dispose() {
      disposed = true
      termsBuffer.destroy()
      group = null
      frameGroup = null
      drawn = null
    },
  }
}
