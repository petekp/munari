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

/** Draws the outline of a material's moved vertices, which the cast shadow is built from. */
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
  /**
   * Whether the material waits for a download that failed and is being tried
   * again. Its Surface then stays on the page and asks for no frames, and
   * `ready` settles once the download arrives. Undefined counts as false.
   */
  readonly unavailable?: () => boolean
  readonly usesDynamicFrameOffset?: boolean
  readonly needsBackdrop?: boolean
  readonly deformsVertices?: boolean
  /**
   * Whether the shader reads `keyPos`, which moves when the page scrolls the
   * canvas. Undefined counts as true, so the canvas redraws on such a scroll.
   */
  readonly readsKeyLightPosition?: boolean
  /**
   * Whether the shader reads `cameraPos`, which moves when the page scrolls.
   * Undefined counts as true, so the canvas redraws on such a scroll.
   */
  readonly readsCameraPosition?: boolean
  /**
   * Whether the shader reads the key light. Undefined counts as true, so the
   * canvas redraws whenever a `createSurfaceLight()` light moves.
   */
  readonly readsKeyLight?: boolean
  /**
   * The attributes past uv the vertex stage reads, in the order of the
   * pipeline's vertex buffers 2, 3, …. The draw feeds each one from the extra
   * attribute a scene set as slot `location - 2`, or that the plane filled, and
   * encodes nothing while one is unset or holds other than one stride per
   * vertex (decisions.md #137).
   * Undefined reads none.
   */
  readonly extraAttributes?: readonly ExtraAttribute[]
  readonly writeCustomUniforms: (data: Float32Array<ArrayBuffer>) => void
  readonly ensureBindGroup: (view: GPUTextureView, sampler: GPUSampler) => GPUBindGroup | null
  readonly extraBindGroups?: () => readonly GPUBindGroup[]
  readonly pipelineFor: (colorWrite: boolean) => GPURenderPipeline | null
  /**
   * Draws this material's vertex shader into the shadow mask. The shadow uses
   * it only when `deformsVertices` is true.
   */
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
  /** Resolves the current view inside `render()` after batched mipmaps flush into the frame encoder. */
  readonly resolveView?: () => GPUTextureView | null
  readonly sampler: GPUSampler
  readonly modelWorld: Mat4
  readonly mvp: Mat4
  readonly size: readonly [number, number]
  readonly radii: readonly [number, number, number, number]
  /** The capture's alpha at the rounded corners is the card's alone (`alphaCoversCard`), and the corner mask may read it. */
  readonly cornersCarried?: boolean
  /** The mesh's rectangle in box uv, wider than the box where the draw covers a margin; omitted, the box. */
  readonly uvRect?: readonly [number, number, number, number]
  /**
   * Set where the samples of a solid frame cut a card with a margin at its box's straight edges: `card` draws the mesh
   * without its margin, and `pad` fills what the card leaves (decisions.md #150).
   */
  readonly cutAtBox?: 'card' | 'pad'
  /**
   * The share of the texture the Surface's box covers on each axis. It differs
   * from 1 when the texture has a pad, or while a paint lags a resize
   * (decisions.md #15).
   */
  readonly surfaceShare?: readonly [number, number]
  /**
   * The texture's `GpuSurfaceTexture.origin`, the frame's `paintOrigin.xy`:
   * where the box's paint starts, in texture coordinates. 0 unless the store
   * holds a pad; omitted, 0.
   */
  readonly paintOrigin?: readonly [number, number]
  /** How much of an effect shows as it fades, the frame's `paintOrigin.z`: 0 to 1; omitted, 1. */
  readonly strength?: number
  readonly colorWrite: boolean
  /** The Surface's scene places it each frame, so it can turn or bend. */
  readonly canTurn?: boolean
  /** The Surface's `renderOrder`: a higher value draws later within its pass. */
  readonly renderOrder?: number
  /** Orders draws that share a `renderOrder`: shadows at -1 draw before cards at 0. */
  readonly layer?: number
  /** Runs before the submission's passes. `draws` says whether an item of the same list will encode. */
  readonly prePass?: (encoder: GPUCommandEncoder, draws: (item: GpuDrawItem) => boolean) => void
  readonly onPassComplete?: (receipt: GpuPassReceipt) => void
  /** The id of the Surface whose draw this is. A texture the draw samples receives it with the receipt (decisions.md #95). */
  owner?: string
}
