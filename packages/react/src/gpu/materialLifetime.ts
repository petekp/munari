// GPU material lifetime — a factory may return the same handle to multiple owners.
// Each owner releases its claim once. The last release frees the material.

import { retain } from '../primitives/surface/retain'
import type { GpuMaterial } from './gpuDrawTypes'

const counts = new WeakMap<GpuMaterial, number>()

export function retainGpuMaterial(material: GpuMaterial): () => void {
  return retain(counts, material, () => {
    if (!counts.has(material)) material.dispose()
  })
}
