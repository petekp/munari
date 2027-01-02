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

import { ALPHA_DISCARD_FLOOR } from '@munari/core'
import {
  DEFAULT_UNLIT_SURFACE_WGSL,
  type GpuRenderer,
} from './gpuGeometry'
import { frameBindGroups, PREMULTIPLIED_BLEND } from './surfaceDrawState'
import type { GpuDrawItem, GpuMaterial, SurfaceVertexStage } from './gpuDrawTypes'
import { GPU_COLOR_WRITE_ALL } from './gpuConstants'
import { fragmentConstants } from './surfacePipelineDepth'
import { createShadowTerms, shadowTermsLayout, shadowTermsWgsl, type ShadowApartTerms } from './surfaceShadowTerms'

const PAD_WGSL = DEFAULT_UNLIT_SURFACE_WGSL + shadowTermsWgsl(3) + /* wgsl */ `
@fragment
fn fsPad(@location(0) uv: vec2f) -> @location(0) vec4f {
  // Where the samples cut the card, a pixel across a straight edge shows the pad in the samples the card leaves.
  // A little under half a pixel, so an upright card on whole pixels, whose edge its samples cover in full, shows none.
  let halfPixel = fwidth(uv) * 0.49;
  let beside = abs(uv - 0.5) > 0.5 - halfPixel;
  let onCut = samplesCutEdges() && any(beside) && !inCorner(uv);
  let past = 0.5 + sign(uv - 0.5) * max(abs(uv - 0.5), 0.5 + halfPixel);
  let at = select(uv, select(uv, past, beside), onCut);
  let p = samplePlane(tex, samp, at, frame._r1.zw, frame.paintOrigin.xy);
  let raster = max(p - (1.0 - apart.weight) * twinShadow(at), vec4f(0.0));
  let onBox = all(at >= vec2f(0.0)) && all(at <= vec2f(1.0));
  let content = select(vec4f(0.0), applyCornerMask(p, surfaceRadiusMask(uv, frame.size, frame.radii)), onBox);
  let c = max(raster - content, vec4f(0.0)) / max(1.0 - content.a, 1e-4);
  if (max(max(c.a, c.r), max(c.g, c.b)) < ${ALPHA_DISCARD_FLOOR}) {
    discard;
  }
  return c;
}
`

const modules = new WeakMap<GPUDevice, GPUShaderModule>()

function padModule(device: GPUDevice): GPUShaderModule {
  let module = modules.get(device)
  if (!module) {
    module = device.createShaderModule({ label: 'munari-surface-pad', code: PAD_WGSL })
    modules.set(device, module)
  }
  return module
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
  item(
    card: GpuDrawItem,
    raw: GPUTextureView | null,
    terms: ShadowApartTerms | null,
    resolveRaw?: () => GPUTextureView | null,
  ): GpuDrawItem | null
  dispose(): void
}

/** `settled` runs when a pipeline beside a card finishes building or fails. */
export function createSurfacePad(renderer: GpuRenderer, settled: () => void): SurfacePad {
  const { device } = renderer
  const module = padModule(device)
  const built = new Map<string, PadPipelines | null>()
  const shadowTerms = createShadowTerms(device, 'munari-surface-pad-terms')
  let disposed = false

  const build = (stage: SurfaceVertexStage) => {
    const bindGroupLayouts = [...stage.bindGroupLayouts]
    while (bindGroupLayouts.length < 3) bindGroupLayouts.push(renderer.emptyBindGroupLayout)
    bindGroupLayouts.push(shadowTermsLayout(device))
    const layout = device.createPipelineLayout({ label: 'munari-surface-pad', bindGroupLayouts })
    const make = (colorWrite: boolean) =>
      stage.pipeline(
        layout,
        { module, entryPoint: 'fsPad', constants: fragmentConstants({ wgsl: PAD_WGSL }), targets: [{ format: renderer.format, writeMask: colorWrite ? GPU_COLOR_WRITE_ALL : 0, blend: PREMULTIPLIED_BLEND }] },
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

  const bindFrame = frameBindGroups(renderer)
  let drawn: { card: GpuMaterial; pipes: PadPipelines; group: GPUBindGroup; material: GpuMaterial } | null = null
  let latestTerms: ShadowApartTerms | null = null

  return {
    drawsUnder(card) {
      const pipes = pipelinesFor(card)
      return pipes === undefined ? undefined : pipes !== null
    },
    item(card, raw, terms, resolveRaw) {
      const pipes = pipelinesFor(card.material)
      if (!pipes || !raw) return null
      const activeTerms = terms ?? { weight: 1, twinShare: [1, 1], twinOrigin: [0, 0], shadowed: raw, unshadowed: raw, resolveShadowed: resolveRaw, resolveUnshadowed: resolveRaw, sampler: card.sampler }
      latestTerms = activeTerms
      const termsGroup = shadowTerms.bind(activeTerms)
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
              if (latestTerms) {
                const shadowed = latestTerms.resolveShadowed?.() ?? latestTerms.shadowed
                const unshadowed = latestTerms.resolveUnshadowed?.() ?? latestTerms.unshadowed
                if (shadowed !== latestTerms.shadowed || unshadowed !== latestTerms.unshadowed) {
                  latestTerms = { ...latestTerms, shadowed, unshadowed }
                  const nextGroup = shadowTerms.bind(latestTerms)
                  if (drawn) drawn.group = nextGroup
                }
                groups.push(drawn?.group ?? termsGroup)
              }
              return groups
            },
            pipelineFor: (colorWrite) => (colorWrite ? pipes.color : pipes.warm),
          },
        }
      }
      return { ...card, view: raw, resolveView: resolveRaw, material: drawn.material, cutAtBox: card.cutAtBox && 'pad', onPassComplete: undefined }
    },
    dispose() {
      disposed = true
      shadowTerms.dispose()
      drawn = null
      latestTerms = null
    },
  }
}
