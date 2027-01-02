// Draw-list encoding — binds, orders and encodes one frame's draw items for `./webgpu`.
//
// The law: the renderer builds a draw's bindings through its `BindDraw`, so it
// knows which draw a texture's `getView` serves (`decisions.md #95`). A draw in
// a withheld reveal section encodes nothing, and neither does a draw the landing
// law holds back (`decisions.md #111`). A ready section opens only when the law
// lands all its members.
//
// A draw binds a plane's extra attribute only at a `@location` its material
// declares, reading the buffer a scene set as slot `location - 2`
// (packages/cli/src/author.ts) or the plane filled (planeNormals.ts). A
// material that declares none draws from position and uv alone. The draw used
// to bind each extra buffer at its slot number for such a material, so slots 0
// and 1 replaced position and uv: a finish on a Surface that had drawn
// fisheyeLens drew nothing, and the stress page saw 0 of 21 finishes answer the key light
// (gate:stress-page, m2, 2026-12-20).
//
// A draw whose material declares a location the scene has not set encodes
// nothing. It used to skip that buffer and draw anyway, so it read what an
// earlier draw in the pass had bound there, another Surface's attribute
// sized for another plane, or, as the pass's first draw, failed validation
// and took the whole frame's command buffer with it: fisheyeLens mounted
// with no `setExtraAttribute` raised 855 validation errors and blanked every
// Surface on the stress page (gate:stress-page, m2, 2026-12-19;
// decisions.md #137).
//
// Depth is settled inside one Surface, and the draw order decides between
// Surfaces (decisions.md #150). Each Surface that follows one which wrote depth
// draws in a nearer slice of the depth range, so it lands on top wherever its
// vertices stand, and a card's own edge light shares the card's slice. While
// every draw shared one range, a finish could write no depth without hiding a
// menu drawn after a tilted card: the card hid 57 % of it (m2, 2026-12-26). So
// a folded card showed its hidden side over its front.
//
// Ownership: `./webgpu` owns the device, the passes and submission; this
// module owns what each draw item encodes into a pass.

import type { RevealAdmission, RevealSection } from './surfaceRevealContext'
import { withholdLandings, type LandingDraw } from './surfaceLanding'
import { submittedDepth } from './surfacePipelineDepth'
import type { GpuDrawItem, GpuPassReceipt } from './gpuDrawTypes'
import type { GpuFrameContext } from './gpuGeometry'
import { bindExtraAttributes, extraAttributesFit } from './surfacePlane'

export function drawBindings(item: GpuDrawItem) {
  const view = item.resolveView ? item.resolveView() : item.view
  if (!view || item.geometry.indexCount < 3) return null
  if (!extraAttributesFit(item.geometry, item.material.extraAttributes)) return null
  const pipe = item.material.pipelineFor(item.colorWrite)
  if (!pipe) return null
  const bg = item.material.ensureBindGroup(view, item.sampler)
  if (!bg) return null
  return { pipe, bg, extras: item.material.extraBindGroups?.() }
}

export type DrawBindings = NonNullable<ReturnType<typeof drawBindings>>
/** One frame's draw items, with the reveal sections and landings that decide which of them encode. */
export type FrameDrawItems = GpuDrawItem[] & { sections?: Set<RevealSection>; landings?: LandingDraw[] }
export type DrawList = readonly GpuDrawItem[] & { readonly sections?: ReadonlySet<RevealSection>; readonly landings?: readonly LandingDraw[] }

export type BindDraw = (item: GpuDrawItem) => DrawBindings | null
export interface DrawReceipt { readonly item: GpuDrawItem; readonly receipt: GpuPassReceipt }

/** `bindDraw` run once a draw, since each run records which textures the draw samples. `prepared` holds the draws bound already. */
export function bindOnce(bindDraw: BindDraw, prepared?: ReadonlyMap<GpuDrawItem, DrawBindings>): BindDraw {
  const bindings = new Map<GpuDrawItem, DrawBindings | null>(prepared)
  return (item) => {
    const known = bindings.get(item)
    if (known !== undefined) return known
    const draw = bindDraw(item)
    bindings.set(item, draw)
    return draw
  }
}

/** Whether a draw showed a card that can turn or bend. */
export function showsTurnableCard({ item }: DrawReceipt): boolean {
  return item.colorWrite && (item.canTurn === true || item.material.deformsVertices === true)
}

export function admitDraws(items: DrawList, hasBackdrop: boolean, bindDraw: BindDraw, now: number) {
  const bindings = new Map<GpuDrawItem, DrawBindings>()
  const withheld = new Set<GpuDrawItem>()
  const admitted: RevealSection[] = []
  // Once per item: a reveal section and the landing law can both ask about one card.
  const prepared = new Map<GpuDrawItem, boolean>()
  const prepare = (item: GpuDrawItem) => {
    const known = prepared.get(item)
    if (known !== undefined) return known
    const draw = item.material.needsBackdrop && !hasBackdrop ? null : bindDraw(item)
    if (draw) bindings.set(item, draw)
    prepared.set(item, draw !== null)
    return draw !== null
  }
  const admissions = new Map<RevealSection, RevealAdmission | null>()
  for (const section of items.sections ?? []) {
    const admission = section.admission(items, prepare)
    admissions.set(section, admission)
    if (admission === 'waiting' || admission === 'retired') section.withhold(items, withheld)
  }
  const heldSections = items.landings ? withholdLandings(items, items.landings, withheld, prepare, landingOrder(items), now, admissions) : new Set()
  for (const [section, admission] of admissions) {
    const opens = admission === 'released' || (admission === 'ready' && !heldSections.has(section))
    if (opens) {
      section.admit(items, withheld)
      admitted.push(section)
    } else if (admission === 'ready') {
      section.withhold(items, withheld)
    }
  }
  return {
    bindings, withheld,
    draws: (item: GpuDrawItem) => !withheld.has(item) && prepare(item),
    submitted() { for (const section of admitted) section.open() },
  }
}

export function orderDraws(items: DrawList, withheld?: ReadonlySet<GpuDrawItem>) {
  const baseIndices: number[] = []
  const backdropIndices: number[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (!item || withheld?.has(item)) continue
    if (item.material.needsBackdrop) backdropIndices.push(i)
    else baseIndices.push(i)
  }
  const sortOrder = passOrder(items)
  baseIndices.sort(sortOrder)
  backdropIndices.sort(sortOrder)
  return { baseIndices, backdropIndices }
}

/** Orders two draws within one pass: by `renderOrder`, then layer, then depth, then list order (decisions.md #102). */
function passOrder(items: DrawList) {
  return (a: number, b: number) => {
    const left = items[a]
    const right = items[b]
    if (!left || !right) throw new Error('Missing draw item in render order')
    return (left.renderOrder ?? 0) - (right.renderOrder ?? 0) || (left.layer ?? 0) - (right.layer ?? 0) ||
      (left.modelWorld[14] ?? 0) - (right.modelWorld[14] ?? 0) || a - b
  }
}

/** Orders two draws as they reach the canvas: the backdrop pass after the base pass. */
function landingOrder(items: DrawList) {
  const withinPass = passOrder(items)
  const pass = (i: number) => (items[i]?.material.needsBackdrop ? 1 : 0)
  return (a: number, b: number) => pass(a) - pass(b) || withinPass(a, b)
}

/** The slice of the depth range each draw lands in, counted from the farthest. */
export interface DepthSlices {
  readonly of: ReadonlyMap<number, number>
  readonly count: number
}

/** Slices for the draws at `drawn`, given in the order they reach the canvas. A pipeline Munari did not build counts as writing depth. */
export function depthSlices(items: DrawList, drawn: readonly number[], bindDraw: BindDraw): DepthSlices {
  const of = new Map<number, number>()
  let slice = 0
  let wroteDepth = false
  let owner: string | undefined
  for (const index of drawn) {
    const item = items[index]
    const draw = item && bindDraw(item)
    if (!item || !draw) continue
    const isSameSurface = item.owner !== undefined && item.owner === owner
    if (wroteDepth && !isSameSurface) {
      slice += 1
      wroteDepth = false
    }
    owner = item.owner
    wroteDepth ||= submittedDepth(draw.pipe)?.depthWrite ?? true
    of.set(index, slice)
  }
  return { of, count: slice + 1 }
}

/** Points a pass's later draws at `slice` of `count` equal slices of the depth range. */
export function setDepthSlice(pass: GPURenderPassEncoder, { width, height }: GPUTexture, slice: number, count: number): void {
  pass.setViewport(0, 0, width, height, 1 - (slice + 1) / count, 1 - slice / count)
}

/** Keeps a pass to the part of the canvas its frame draws. */
export function cutToBand(pass: GPURenderPassEncoder, { width, height }: GPUTexture, { band, viewportW }: GpuFrameContext): void {
  if (!band) return
  const scale = width / viewportW
  const x = Math.floor(band.left * scale)
  const y = Math.floor(band.top * scale)
  pass.setScissorRect(x, y, Math.min(width, Math.ceil(band.right * scale)) - x, Math.min(height, Math.ceil(band.bottom * scale)) - y)
}

type Admission = Pick<ReturnType<typeof admitDraws>, 'withheld' | 'draws'>

export function encodePrePasses(encoder: GPUCommandEncoder, items: DrawList, admission: Admission | null) {
  const draws = admission?.draws ?? (() => true)
  for (const item of items) {
    if (!admission?.withheld.has(item)) item.prePass?.(encoder, draws)
  }
}

export function encodeDrawItem(
  pass: GPURenderPassEncoder,
  item: GpuDrawItem,
  dynamicOffset: number,
  backdropBindGroup: GPUBindGroup | null,
  bindDraw: BindDraw,
  isSolid: boolean,
): GpuPassReceipt | null {
  const bindings = bindDraw(item)
  if (!bindings) return null
  const { pipe, bg, extras } = bindings
  pass.setPipeline(pipe)
  if (item.material.usesDynamicFrameOffset) {
    pass.setBindGroup(0, bg, [dynamicOffset])
  } else {
    pass.setBindGroup(0, bg)
  }
  if (extras) {
    for (let i = 0; i < extras.length; i++) {
      pass.setBindGroup(i + 1, extras[i]!)
    }
  }
  if (item.material.needsBackdrop && backdropBindGroup) {
    pass.setBindGroup(2, backdropBindGroup)
  }
  pass.setVertexBuffer(0, item.geometry.posBuffer)
  pass.setVertexBuffer(1, item.geometry.uvBuffer)
  bindExtraAttributes(pass, item.geometry, item.material.extraAttributes)
  pass.setIndexBuffer(item.geometry.indexBuffer, 'uint32')
  const drawsBox = isSolid && item.cutAtBox === 'card'
  const { first, count } = drawsBox ? item.geometry.boxIndices : { first: 0, count: item.geometry.indexCount }
  pass.drawIndexed(count, 1, first)
  return { colorWritten: item.colorWrite, triangles: Math.floor(count / 3), depth: submittedDepth(pipe) }
}
