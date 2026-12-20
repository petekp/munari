// Surface draw types — what a material, a draw item and a pass receipt are,
// shared by the geometry, the renderer and the Surface tick.
//
// Ownership: `@petepetrash/munari/gpu`; `webgpu.ts` re-exports them.

import type { Mat4 } from './math'
import type { GpuRenderer } from './gpuGeometry'
import type { ExtraAttribute, GpuGeometry } from './surfacePlane'
import type { SurfaceDepth } from './surfacePipelineDepth'

/** A material's vertex stage and its bind group layouts, keyed by its compiled program. */
export interface SurfaceVertexStage {
  readonly key: string
  readonly bindGroupLayouts: readonly GPUBindGroupLayout[]
  /** A pipeline that places the material's vertices, culls and tests depth as it does, writes no depth, and shades with `fragment`. */
  readonly pipeline: (layout: GPUPipelineLayout, fragment: GPUFragmentState, colorWrite: boolean, label: string) => Promise<GPURenderPipeline>
}

/** The silhouette shadow's mask draw of a material's own vertex stage. */
export interface ShadowMaskDraw {
  /** The vertex stage drawing coverage into the mask; null until it compiles, then `onReady` runs. */
  readonly pipeline: (onReady?: () => void) => GPURenderPipeline | null
  /** Whether its compile failed, after which `pipeline` stays null. */
  readonly failed: () => boolean
  /**
   * The groups after `@group(0)` the mask pass binds, resolved in the task that
   * encodes and submits the frame, since an imported video texture expires in a
   * later task; null while the mask cannot draw in this task.
   */
  readonly bindGroups: () => readonly GPUBindGroup[] | null
}

export interface GpuMaterial {
  readonly ready: Promise<void>
  readonly isReady: () => boolean
  readonly isPending?: () => boolean
  readonly usesDynamicFrameOffset?: boolean
  readonly needsBackdrop?: boolean
  readonly deformsVertices?: boolean
  /**
   * Whether the shader reads the frame's `keyPos`, which moves when the page
   * scrolls the canvas. Undefined counts as true, so a Surface drawing a
   * custom material that leaves it out redraws on each scroll of a windowed canvas.
   */
  readonly readsKeyLightPosition?: boolean
  /**
   * Whether the shader reads the key light, which a `createSurfaceLight()`
   * move changes. Undefined counts as true, so a Surface drawing a custom
   * material that leaves it out redraws on each move of the key light.
   */
  readonly readsKeyLight?: boolean
  /**
   * The attributes past uv the vertex stage reads, in the order of the
   * pipeline's vertex buffers 2, 3, …. The draw feeds each one from the extra
   * attribute a scene set as slot `location - 2`, and encodes nothing while one
   * is unset or holds other than one stride per vertex (decisions.md #137).
   * Undefined reads none.
   */
  readonly extraAttributes?: readonly ExtraAttribute[]
  readonly writeCustomUniforms: (data: Float32Array<ArrayBuffer>) => void
  readonly ensureBindGroup: (view: GPUTextureView, sampler: GPUSampler) => GPUBindGroup | null
  readonly extraBindGroups?: () => readonly GPUBindGroup[]
  readonly pipelineFor: (colorWrite: boolean) => GPURenderPipeline | null
  /** Present on a material whose shader moves its vertices, so the silhouette shadow's mask runs that shader. */
  readonly shadowMask?: ShadowMaskDraw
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
  /** The id of the Surface whose draw this is. A texture the draw samples receives it with the receipt (decisions.md #95). */
  owner?: string
}
