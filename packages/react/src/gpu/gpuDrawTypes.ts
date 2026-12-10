// Surface draw types — what a material, a draw item and a pass receipt are,
// shared by the geometry, the renderer and the Surface tick.
//
// Ownership: `@petepetrash/munari/gpu`; `webgpu.ts` re-exports them.

import type { Mat4 } from './math'
import type { GpuRenderer } from './gpuGeometry'
import type { GpuGeometry } from './surfacePlane'
import type { SurfaceDepth } from './surfacePipelineDepth'

/** A material's vertex stage and its bind group layouts, keyed by its compiled program. */
export interface SurfaceVertexStage {
  readonly key: string
  readonly bindGroupLayouts: readonly GPUBindGroupLayout[]
  /** A pipeline that places the material's vertices, culls and tests depth as it does, writes no depth, and shades with `fragment`. */
  readonly pipeline: (layout: GPUPipelineLayout, fragment: GPUFragmentState, colorWrite: boolean, label: string) => Promise<GPURenderPipeline>
}

export interface GpuMaterial {
  readonly ready: Promise<void>
  readonly isReady: () => boolean
  readonly isPending?: () => boolean
  readonly usesDynamicFrameOffset?: boolean
  readonly needsBackdrop?: boolean
  readonly deformsVertices?: boolean
  readonly extraLocations?: readonly number[]
  readonly writeCustomUniforms: (data: Float32Array<ArrayBuffer>) => void
  readonly ensureBindGroup: (view: GPUTextureView, sampler: GPUSampler) => GPUBindGroup | null
  readonly extraBindGroups?: () => readonly GPUBindGroup[]
  readonly pipelineFor: (colorWrite: boolean) => GPURenderPipeline | null
  readonly getShadowMaskPipeline?: (onReady?: () => void) => GPURenderPipeline | null
  /**
   * The material's vertex stage, so another draw can place the same vertices: undefined until
   * its shader module exists, null when no other draw can share it.
   */
  readonly vertexStage?: () => SurfaceVertexStage | null | undefined
  readonly updateFrameUniforms: (
    mvp: Mat4,
    modelWorld: Mat4,
    size: readonly [number, number],
    radii: readonly [number, number, number, number],
  ) => void
  readonly dispose: () => void
}

export interface GpuMaterialFactory {
  readonly sampleViewFormat?: 'rgba8unorm-srgb' | 'rgba8unorm'
  readonly create: (renderer: GpuRenderer) => GpuMaterial
}

export interface GpuPassReceipt {
  readonly depth?: SurfaceDepth
  readonly colorWritten: boolean
  readonly triangles: number
  /** The draw bound a placeholder for a texture that had nothing to show yet. */
  readonly samplesPending?: boolean
}

export interface GpuDrawItem {
  readonly geometry: GpuGeometry
  readonly material: GpuMaterial
  readonly view: GPUTextureView | null
  readonly sampler: GPUSampler
  readonly modelWorld: Mat4
  readonly mvp: Mat4
  readonly size: readonly [number, number]
  readonly radii: readonly [number, number, number, number]
  /** The capture carries the rounded corners in its own alpha (`SurfaceChrome.cornersCarried`). */
  readonly cornersCarried?: boolean
  readonly uvRect?: readonly [number, number, number, number]
  /**
   * The box's share of the texture on each axis, the frame's `_r1.zw`: the
   * box's CSS size times the uploaded paint's pitch over the uploaded store.
   * 1 while the paint fills the box; it differs while the paint lags a
   * resize, which shows the paint at its own size (decisions.md #15).
   */
  readonly surfaceShare?: readonly [number, number]
  /**
   * The texture's `GpuSurfaceTexture.origin`, the frame's `paintOrigin.xy`:
   * where the box's paint starts, in texture coordinates. 0 unless the store
   * holds a pad; omitted, 0.
   */
  readonly paintOrigin?: readonly [number, number]
  readonly colorWrite: boolean
  /** The Surface's `renderOrder`: a higher value draws later within its pass. */
  readonly renderOrder?: number
  /** Orders draws that share a `renderOrder`: shadows at -1 draw before cards at 0. */
  readonly layer?: number
  readonly prePass?: (encoder: GPUCommandEncoder) => void
  readonly onPassComplete?: (receipt: GpuPassReceipt) => void
}
