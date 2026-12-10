// GPU material lifetime — a factory may return the same handle to multiple owners.
// Each owner releases its claim once. The last release frees the material.

import type { GpuMaterial } from './gpuDrawTypes'

const counts = new WeakMap<GpuMaterial, number>()

export function retainGpuMaterial(material: GpuMaterial): () => void {
  counts.set(material, (counts.get(material) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const count = counts.get(material)
    if (count && count > 1) counts.set(material, count - 1)
    else {
      counts.delete(material)
      material.dispose()
    }
  }
}
