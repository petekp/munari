// Shadow terms — what a `/gpu` draw binds to subtract the CSS shadow that the
// twins carry (decisions.md #103), and the WGSL that reads it.
//
// The law: the buffer's layout, the binding order and the WGSL struct change
// together, so one module holds them. `ShadowTerms` packs the weight at float
// 0, the share at 2 and the origin at 4, which is where WGSL aligns them.
//
// Ownership: `surfaceShadowApart.ts` paints the twins and binds these terms for
// the default plane at `@group(1)`; `surfacePadDraw.ts` binds them for the pad at
// `@group(3)`. Each keeps its own fragment stage. This module imports only
// what both lazy chunks already carry.

import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_UNIFORM, GPU_SHADER_STAGE_FRAGMENT } from './gpuConstants'
import { retireGpuResource } from './gpuRetire'
import { createUniformWriter } from './gpuUniformWriter'

/** What a draw needs to subtract the CSS shadow: its weight and both twins' paints. */
export interface ShadowApartTerms {
  readonly weight: number
  readonly twinShare: readonly [number, number]
  readonly twinOrigin: readonly [number, number]
  readonly shadowed: GPUTextureView
  readonly unshadowed: GPUTextureView
  readonly resolveShadowed?: () => GPUTextureView | null
  readonly resolveUnshadowed?: () => GPUTextureView | null
  readonly sampler: GPUSampler
}

/** The terms at `@group(group)` as `apart`, and `twinShadow(uv)`; the shader also needs `samplePlane`. */
export const shadowTermsWgsl = (group: number) => /* wgsl */ `
struct ShadowTerms {
  weight: f32,
  twinShare: vec2f,
  twinOrigin: vec2f,
};

@group(${group}) @binding(0) var<uniform> apart: ShadowTerms;
@group(${group}) @binding(1) var twinSamp: sampler;
@group(${group}) @binding(2) var shadowedTex: texture_2d<f32>;
@group(${group}) @binding(3) var unshadowedTex: texture_2d<f32>;

fn twinShadow(uv: vec2f) -> vec4f {
  return samplePlane(shadowedTex, twinSamp, uv, apart.twinShare, apart.twinOrigin)
    - samplePlane(unshadowedTex, twinSamp, uv, apart.twinShare, apart.twinOrigin);
}
`

const TERMS_BYTES = 32

const layouts = new WeakMap<GPUDevice, GPUBindGroupLayout>()

export function shadowTermsLayout(device: GPUDevice): GPUBindGroupLayout {
  let layout = layouts.get(device)
  if (!layout) {
    const visibility = GPU_SHADER_STAGE_FRAGMENT
    layout = device.createBindGroupLayout({
      label: 'munari-shadow-terms',
      entries: [
        { binding: 0, visibility, buffer: { type: 'uniform' } },
        { binding: 1, visibility, sampler: { type: 'filtering' } },
        { binding: 2, visibility, texture: { sampleType: 'float' } },
        { binding: 3, visibility, texture: { sampleType: 'float' } },
      ],
    })
    layouts.set(device, layout)
  }
  return layout
}

export interface ShadowTermsBinding {
  /** Writes the terms and returns their bind group, the same one until a view or the sampler changes. */
  bind(terms: ShadowApartTerms): GPUBindGroup
  dispose(): void
}

export function createShadowTerms(device: GPUDevice, label: string): ShadowTermsBinding {
  const layout = shadowTermsLayout(device)
  const buffer = device.createBuffer({ label, size: TERMS_BYTES, usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST })
  const uniforms = createUniformWriter(device, buffer, new Float32Array(TERMS_BYTES / 4))
  let bound: Pick<ShadowApartTerms, 'shadowed' | 'unshadowed' | 'sampler'> & { readonly group: GPUBindGroup } | null = null
  return {
    bind({ weight, twinShare, twinOrigin, shadowed, unshadowed, sampler }) {
      uniforms.data[0] = weight
      uniforms.data.set(twinShare, 2)
      uniforms.data.set(twinOrigin, 4)
      uniforms.flush()
      if (bound?.shadowed === shadowed && bound.unshadowed === unshadowed && bound.sampler === sampler) return bound.group
      const group = device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer, size: TERMS_BYTES } },
          { binding: 1, resource: sampler },
          { binding: 2, resource: shadowed },
          { binding: 3, resource: unshadowed },
        ],
      })
      bound = { shadowed, unshadowed, sampler, group }
      return group
    },
    dispose() {
      retireGpuResource(device, buffer)
      bound = null
    },
  }
}
