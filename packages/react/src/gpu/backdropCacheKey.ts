// Backdrop cache key — conservative dependency fingerprint for pass-1 output.
//
// The law: a cached backdrop blur may be reused only when every pixel that
// pass 1 can write is proven identical and no scroll-band scissor limits the
// frame. Because `createGpuSurfaceTexture.syncUpload` mutates pixel contents
// in place on the same `GPUTextureView`, identity alone never proves equality;
// every sampled view must carry a tracked `textureContentVersion` or the key
// returns `null` (ineligible).
//
// Ownership: imported only by `backdropBlur.ts` (lazy chunk) so pages without
// `needsBackdrop` materials pay zero bytes.

import type { Box } from '../primitives/surface/canvasScroll'
import type { GpuDrawItem } from './gpuDrawTypes'
import { usesUnlitSurfaceShader } from './manifest'
import { textureContentVersion } from './surfaceTextureViews'
import type { BindDraw } from './webgpuDraws'

const viewIds = new WeakMap<GPUTextureView, number>()
const samplerIds = new WeakMap<GPUSampler, number>()
const geometryIds = new WeakMap<GpuDrawItem['geometry'], number>()
const pipelineIds = new WeakMap<GPURenderPipeline, number>()
const bufferIds = new WeakMap<GPUBuffer, number>()
let nextId = 1

function objectId<T extends object>(map: WeakMap<T, number>, obj: T): number {
  let id = map.get(obj)
  if (id === undefined) {
    id = nextId++
    map.set(obj, id)
  }
  return id
}

function finiteStr(n: number): string | null {
  if (!Number.isFinite(n)) return null
  return String(Object.is(n, -0) ? 0 : n)
}

function appendNumbers(parts: string[], values: ArrayLike<number>): boolean {
  for (let i = 0; i < values.length; i++) {
    const s = finiteStr(values[i]!)
    if (s === null) return false
    parts.push(s)
  }
  return true
}

function isBaseItemCacheable(item: GpuDrawItem): boolean {
  if (item.prePass !== undefined) return false
  if (!usesUnlitSurfaceShader(item.material)) return false
  if (item.material.deformsVertices === true) return false
  if ((item.material.extraBindGroups?.().length ?? 0) > 0) return false
  if ((item.material.extraAttributes?.length ?? 0) > 0) return false
  if (item.geometry.deformed) return false
  return true
}

function appendBaseItemKey(
  parts: string[],
  item: GpuDrawItem,
  idx: number,
  bind: BindDraw,
  slice: number,
): boolean {
  if (!isBaseItemCacheable(item)) return false
  const view = item.resolveView ? item.resolveView() : item.view
  const bound = bind(item)
  if (!bound || !view) {
    parts.push(`s:${idx}`)
    return true
  }
  const ver = textureContentVersion(view)
  if (ver === undefined) return false
  parts.push(
    `i:${idx}`,
    String(slice),
    String(objectId(pipelineIds, bound.pipe)),
    String(objectId(viewIds, view)),
    String(ver),
    String(objectId(samplerIds, item.sampler)),
    String(objectId(geometryIds, item.geometry)),
    String(objectId(bufferIds, item.geometry.indexBuffer)),
    String(item.geometry.positionsVersion),
    String(item.geometry.indexCount),
    String(item.geometry.boxIndices.first),
    String(item.geometry.boxIndices.count),
    item.cutAtBox ?? '',
    item.colorWrite ? '1' : '0',
    item.cornersCarried ? '1' : '0',
  )
  if (!appendNumbers(parts, item.size)) return false
  if (!appendNumbers(parts, item.radii)) return false
  parts.push(item.uvRect ? 'u' : 'd')
  if (item.uvRect && !appendNumbers(parts, item.uvRect)) return false
  if (!appendNumbers(parts, item.surfaceShare ?? [1, 1])) return false
  if (!appendNumbers(parts, item.paintOrigin ?? [0, 0])) return false
  const strength = finiteStr(item.strength ?? 1)
  if (strength === null) return false
  parts.push(strength)
  return appendNumbers(parts, item.mvp)
}

export interface DepthSliceInfo {
  readonly count: number
  readonly of: ReadonlyMap<number, number>
}

export interface BackdropCacheKeyInput {
  readonly width: number
  readonly height: number
  readonly dpr: number
  readonly isSolid: boolean
  readonly band: Box | null
  readonly items: readonly GpuDrawItem[]
  readonly baseIndices: readonly number[]
  readonly bind: BindDraw
  readonly slices: DepthSliceInfo
}

/**
 * Returns a deterministic cache key for pass 1's output, or `null` whenever
 * any base draw or frame option cannot be proven invariant from CPU state.
 */
export function computeBackdropCacheKey(input: BackdropCacheKeyInput): string | null {
  if (input.band !== null) return null
  const dpr = finiteStr(input.dpr)
  if (dpr === null) return null
  const parts: string[] = [
    String(input.width),
    String(input.height),
    dpr,
    input.isSolid ? '1' : '0',
    String(input.slices.count),
    String(input.baseIndices.length),
  ]
  for (const idx of input.baseIndices) {
    const slice = input.slices.of.get(idx) ?? 0
    if (!appendBaseItemKey(parts, input.items[idx]!, idx, input.bind, slice)) return null
  }
  return parts.join(',')
}
