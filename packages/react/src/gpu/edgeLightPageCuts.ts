// Edge light page cuts — the storage buffer that tells the `/gpu` outer glow
// where cards on the page stop it.
//
// The law: the cuts are read in the glow's pre-pass, after the submission has
// settled which cards it lifts and before any draw encodes. The shader loops
// over the bound length, so the binding is exactly as long as the cuts, and one
// clear cut stands in for none.
//
// Ownership: surfaceEdgeLightDraw.ts keeps one per light and binds `groups`
// with its glow. primitives/surface/pageCardCuts.ts decides what is cut.

import { CUT_FLOATS, createPageCardCuts, type GlowDraw } from '../primitives/surface/pageCardCuts'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_STORAGE } from './gpuConstants'
import { retireGpuResource } from './gpuRetire'
import type { GpuDrawItem } from './gpuDrawTypes'
import type { GpuRenderer } from './gpuGeometry'
import type { DrawList } from './webgpuDraws'

type PageGlow = Omit<GlowDraw, 'isLifting' | 'target'> & { readonly items: DrawList }

const NO_CUT = new Float32Array(CUT_FLOATS)

/** The Surfaces this submission is the first to show. */
function liftingOwners(items: DrawList, draws: (item: GpuDrawItem) => boolean): ReadonlySet<unknown> {
  const owners = new Set<unknown>()
  for (const landing of items.landings ?? []) {
    const card = landing.kind === 'drawn' ? items[landing.card] : undefined
    if (card?.colorWrite && draws(card)) owners.add(card.owner)
  }
  return owners
}

export function createEdgeLightPageCuts(renderer: GpuRenderer, layout: GPUBindGroupLayout, uniforms: GPUBuffer, redraw: () => void) {
  const { device } = renderer
  const cuts = createPageCardCuts(redraw)
  let written = new Float32Array(0)
  let buffer: GPUBuffer | null = null
  let capacity = 0
  const groups = [renderer.emptyBindGroup, renderer.emptyBindGroup, renderer.emptyBindGroup]
  const bound: readonly GPUBindGroup[] = groups

  const write = (next: Float32Array<ArrayBuffer>) => {
    const isSame = next.length === written.length && next.every((value, i) => value === written[i])
    if (buffer && isSame) return
    const isResized = next.length !== written.length
    if (!buffer || next.byteLength > capacity) {
      // Retires through gpuRetire.ts so an open frame finishes reading the old buffer first.
      retireGpuResource(device, buffer)
      capacity = Math.max(next.byteLength, capacity * 2)
      buffer = device.createBuffer({ label: 'munari-edge-light-cuts', size: capacity, usage: GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_DST })
      bind(buffer, next.byteLength)
    } else if (isResized) bind(buffer, next.byteLength)
    device.queue.writeBuffer(buffer, 0, next)
    written = next
  }
  // In place: a submission takes its bindings from this array before the pre-passes run.
  const bind = (storage: GPUBuffer, size: number) => {
    groups[2] = device.createBindGroup({
      layout,
      entries: [{ binding: 0, resource: { buffer: uniforms } }, { binding: 1, resource: { buffer: storage, size } }],
    })
  }
  write(NO_CUT)

  return {
    groups: bound,
    update({ items, ...glow }: PageGlow, draws: (item: GpuDrawItem) => boolean) {
      const lifting = liftingOwners(items, draws)
      const { canvas } = glow
      const next = cuts.read({ ...glow, frame: items, target: [canvas.width, canvas.height], isLifting: ({ owner }) => lifting.has(owner) })
      write(next.length > 0 ? next : NO_CUT)
    },
    rest: cuts.rest,
    dispose() {
      cuts.rest()
      retireGpuResource(device, buffer)
    },
  }
}
