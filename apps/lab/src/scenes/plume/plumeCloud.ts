// Plume pool — released ink, held on the GPU until its smoke is gone: a ring
// of grain slots, and an atlas of ink copied out of the capture.
//
// The law: a unit's grains are written once, in the frame it releases, with
// homes in CSS px from the stage centre and ink copied into the atlas in that
// same frame. No later capture, layout or stage size reaches a grain in
// flight, and moving the stage moves only the group's position. Buffers and
// the atlas are allocated once, at mount; a release writes only its own
// slots and its own atlas region.
//
// The fault this replaces, measured 2026-12-15 on the M2: one grid over the
// writing box sampled the live capture and was restamped from the current
// anchors on every capture, so typing after a word had left moved its smoke
// in flight by +42 to +44 px, and each new line rebuilt 14-36 MB of geometry
// inside a frame. Ownership: this module owns the slots, the atlas's lifetime
// and when each copy runs. plumePoolLaw decides placement and order; plumeAtlas owns
// the atlas's sizes and the copy pass; plumeNodes owns motion and light.
//
// What one page of ink needs: the sheet is at most 1000×720 CSS px with 28/32
// px padding (plume.css), so its visible ink sits in 936×664 px. A unit's ink
// rect is its anchor (about 1.2em) padded 10% each side, so rects take about
// 1.24 times the line pitch (1.16em). Whatever the type size, one visible page
// is about 936 × 664 × 1.24 px of rect, which is all a Restore can release:
// units scrolled out of the sheet release no ink.

import * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { prebuildPipelines } from '@petepetrash/munari/advanced'
import {
  ATLAS_SIZE,
  GUTTER,
  SHELF,
  SHELF_COUNT,
  UNIT_CAP,
  atlasRegion,
  createInkCopy,
  drawCopy,
  queueCopy,
  type AtlasRegion,
  type TexelGrid,
} from './plumeAtlas'
import {
  cellGrid,
  placeOnShelves,
  placeSpan,
  roomIsFree,
  type Rect,
  type RingSpan,
  type ShelfBand,
} from './plumePoolLaw'

// ── sizes ───────────────────────────────────────────────────────────────

// three 0.186 draws instances from zero on both backends (no first
// instance), so one mesh over a wrapped ring would draw every dead slot.
// Pages bound that: each draws up to its highest live slot, so at most one
// page's worth of dead slots per page is drawn.
const PAGE_SLOTS = 16384
// 229,376 grains, 11 MB on the GPU. At the smallest pitch, 2px, one visible
// page is about 936 × 664 × 1.24 / 4 = 193,000 grains, so the ring holds that
// page and about a fifth more for other units still in the air. A finer
// spacing or a denser display can ask for more: units then wait, shown, until
// the oldest smoke leaves, since no release takes room from smoke in the air. A Restore
// retires its own units' smoke before it writes. Every page is drawn from
// mount, though most draw nothing: a page first drawn at a release would be
// a new object, which SurfaceCanvas draws with nothing until its pipelines
// are built (decisions.md #81), a blank handoff.
const PAGE_COUNT = 14
export const SLOT_CAPACITY = PAGE_SLOTS * PAGE_COUNT
// A dead slot's release time: its elapsed time is always negative, so the
// vertex stage drops it before any motion runs.
const DEAD = 1e9
// Grains written in one frame, and so the most one unit can take: a unit
// larger than that, such as a long unbroken word, gets wider grain spacing.
// A full-page Restore of up to 193,000 grains lands over six frames, in
// reading order.
export const GRAIN_CAP = 32768

// ── the grain ring ──────────────────────────────────────────────────────

/** One page of the grain ring: its own instanced buffers over a shared quad. */
interface GrainPage {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>
  readonly home: THREE.InstancedBufferAttribute
  readonly ink: THREE.InstancedBufferAttribute
  readonly seed: THREE.InstancedBufferAttribute
  readonly release: THREE.InstancedBufferAttribute
}

function createPage(corner: THREE.BufferAttribute, index: THREE.BufferAttribute): GrainPage {
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setAttribute('position', corner)
  geometry.setIndex(index)
  // Static usage, written by update range. three's WebGPU backend uploads a
  // DynamicDrawUsage attribute whole on every draw: with the ring's 11 MB
  // that was 830 ms of writeBuffer in a 4 s M2 profile, 2026-12-15.
  const instanced = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(PAGE_SLOTS * size), size)
  const home = instanced(4)
  const ink = instanced(4)
  const seed = instanced(3)
  const release = instanced(1)
  release.array.fill(DEAD)
  geometry.setAttribute('aHome', home)
  geometry.setAttribute('aInk', ink)
  geometry.setAttribute('aSeed', seed)
  geometry.setAttribute('aRelease', release)
  geometry.instanceCount = 0
  // Particles leave the source box. A source-fitted sphere would cull the
  // effect at the exact point it becomes visible.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4000)
  const mesh = new THREE.Mesh(geometry)
  mesh.frustumCulled = false
  mesh.raycast = () => {}
  return { mesh, home, ink, seed, release }
}

/** Visits each page a slot span reaches, with the span's part of it in that page's own slots. */
function eachPage(span: RingSpan, visit: (page: number, from: number, to: number) => void) {
  for (let page = Math.floor(span.start / PAGE_SLOTS); page * PAGE_SLOTS < span.end; page++) {
    const first = page * PAGE_SLOTS
    visit(page, Math.max(span.start, first) - first, Math.min(span.end, first + PAGE_SLOTS) - first)
  }
}

// Seeds hash a grain's home on a quarter-pixel lattice, so a Restore of the
// same text in the same place replays the same smoke.
function seedOf(x: number, y: number, salt: number): number {
  let h = Math.imul(Math.round(x * 4), 0x27d4eb2d) ^ Math.imul(Math.round(y * 4), 0x165667b1) ^ Math.imul(salt, 0x9e3779b9)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

// ── the pool ────────────────────────────────────────────────────────────

/** One released unit's smoke. */
export interface PlumeFlight {
  readonly unitId: string
  /** The ledger release time this flight was released for, in ms. */
  readonly releaseAt: number
  /** The grain clock, in seconds of `performance.now()`. */
  readonly clock: number
  readonly slots: RingSpan | null
  readonly shelves: RingSpan | null
  readonly grains: number
}

/** What one release copies and where its grains go. */
export interface PlumeRelease {
  readonly unitId: string
  readonly releaseAt: number
  readonly clock: number
  /** The unit's ink, in CSS px from the frame's top left. */
  readonly rect: Rect | null
  readonly frame: { readonly width: number; readonly height: number }
  readonly grid: TexelGrid
  readonly pitch: number
  /** How far the page shows the ink from where the frame does, in CSS px from their centres. */
  readonly shift: { readonly x: number; readonly y: number }
}

export type PlumePool = ReturnType<typeof createPlumePool>

/**
 * What `release` did with a unit. `flying`: its grains are in the air.
 * `no-ink`: its rect is empty, so it counts as released with nothing to fly.
 * `not-placed`: no ring slots or atlas shelves this frame; it stays held.
 */
export type ReleaseOutcome = 'flying' | 'no-ink' | 'not-placed'

export function createPlumePool() {
  const corner = new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3)
  const index = new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1)
  const pages = Array.from({ length: PAGE_COUNT }, () => createPage(corner, index))
  const group = new THREE.Group()
  for (const page of pages) group.add(page.mesh)

  // One texel until the first release: the material binds this texture once,
  // and a resize changes its storage, not its pipeline.
  const atlas = new THREE.RenderTarget(1, 1, {
    depthBuffer: false,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  })
  const copy = createInkCopy()
  let copies = 0

  const flights: PlumeFlight[] = []
  const liveFlights: readonly PlumeFlight[] = flights
  const released = new Map<string, number>()
  let slotHead = 0
  let band: ShelfBand | null = null
  let prepared: 'no' | 'building' | 'yes' = 'no'
  let building: Promise<void> | null = null
  let disposed = false

  const touch = (buffer: THREE.InstancedBufferAttribute, start: number, count: number) => {
    buffer.addUpdateRange(start * buffer.itemSize, count * buffer.itemSize)
    buffer.needsUpdate = true
  }

  // Each page draws up to its highest slot held by a flight still in the air.
  const recount = () => {
    const highest = new Array<number>(PAGE_COUNT).fill(0)
    for (const flight of flights) {
      if (!flight.slots) continue
      eachPage(flight.slots, (page, _, to) => { highest[page] = Math.max(highest[page] ?? 0, to) })
    }
    pages.forEach((page, number) => { page.mesh.geometry.instanceCount = highest[number] ?? 0 })
  }

  const kill = (slots: RingSpan) => {
    eachPage(slots, (page, from, to) => {
      const target = pages[page]
      if (!target) return
      target.release.array.fill(DEAD, from, to)
      touch(target.release, from, to - from)
    })
  }

  const retire = (predicate: (flight: PlumeFlight) => boolean) => {
    let changed = false
    for (let at = flights.length - 1; at >= 0; at--) {
      const flight = flights[at]
      if (!flight || !predicate(flight)) continue
      if (flight.slots) kill(flight.slots)
      flights.splice(at, 1)
      changed = true
    }
    if (changed) recount()
  }

  const writeGrains = (slots: RingSpan, rect: Rect, release: PlumeRelease, region: AtlasRegion) => {
    const { cols, rows } = cellGrid(rect.width, rect.height, release.pitch, GRAIN_CAP)
    const cellWidth = rect.width / cols
    const cellHeight = rect.height / rows
    const halfWidth = release.frame.width / 2
    const halfHeight = release.frame.height / 2
    const uScale = region.dx / ATLAS_SIZE
    const vScale = region.dy / ATLAS_SIZE
    let slot = slots.start
    for (let row = 0; row < rows; row++) {
      const y = rect.y + (row + 0.5) * cellHeight
      for (let col = 0; col < cols; col++, slot++) {
        const x = rect.x + (col + 0.5) * cellWidth
        const page = pages[Math.floor(slot / PAGE_SLOTS)]
        if (!page) continue
        const at = slot % PAGE_SLOTS
        const homeX = x - halfWidth + release.shift.x
        const homeY = halfHeight - y - release.shift.y
        const home = page.home.array
        home[at * 4] = homeX
        home[at * 4 + 1] = homeY
        home[at * 4 + 2] = cellWidth
        home[at * 4 + 3] = cellHeight
        const ink = page.ink.array
        ink[at * 4] = (region.x + (x - region.cssX) * region.dx) / ATLAS_SIZE
        ink[at * 4 + 1] = (region.y + (region.cssBottom - y) * region.dy) / ATLAS_SIZE
        ink[at * 4 + 2] = cellWidth * uScale
        ink[at * 4 + 3] = cellHeight * vScale
        const seed = page.seed.array
        seed[at * 3] = seedOf(homeX, homeY, 1)
        seed[at * 3 + 1] = seedOf(homeX, homeY, 2)
        seed[at * 3 + 2] = seedOf(homeX, homeY, 3)
        page.release.array[at] = release.clock
      }
    }
    eachPage(slots, (page, from, to) => {
      const target = pages[page]
      if (!target) return
      for (const buffer of [target.home, target.ink, target.seed, target.release]) touch(buffer, from, to - from)
    })
  }

  return {
    group,
    atlas,
    /** Live flights, oldest first. */
    flights: liveFlights,
    pageMeshes: pages.map((page) => page.mesh),

    setMaterial(material: THREE.Material) {
      for (const page of pages) page.mesh.material = material
    },

    /** The release time the unit last released at, in ms. */
    releasedAt: (unitId: string) => released.get(unitId),

    /**
     * True once the copy's pipelines are built for `map`'s texture kind. The
     * first call starts the build; `onReady` runs when it lands. The WebGL 2
     * fallback builds nothing ahead (`prebuildPipelines`).
     */
    prepare(renderer: WebGPURenderer, map: THREE.Texture, onReady: () => void): boolean {
      if (prepared === 'yes') return true
      if (prepared === 'building') return false
      prepared = 'building'
      copy.map.value = map
      const build = prebuildPipelines(renderer, () => drawCopy(renderer, atlas, copy))
      building = build
      // A failed build leaves the draw to build its pipelines when it runs:
      // one blocking frame, where waiting would hold every unit forever.
      const ready = () => {
        building = null
        if (disposed) return
        prepared = 'yes'
        onReady()
      }
      void build.then(ready, ready)
      return false
    },

    /**
     * Write one release: its grains and its atlas region, in room no smoke
     * still in the air holds. A unit with no ink counts as released and
     * flies nothing; one the pool cannot place stays unreleased, so its DOM
     * ink stays shown and a later frame retries it once older smoke has gone.
     * Taking room from a flight would end its smoke mid-air, and from one
     * released in the same frame would hide its ink with no smoke at all.
     */
    release(release: PlumeRelease): ReleaseOutcome {
      const rect = release.rect
      if (!rect) {
        released.set(release.unitId, release.releaseAt)
        retire((flight) => flight.unitId === release.unitId)
        return 'no-ink'
      }
      const region = atlasRegion(rect, release.grid)
      if (!region || copies >= UNIT_CAP) return 'not-placed'
      const { cols, rows } = cellGrid(rect.width, rect.height, release.pitch, GRAIN_CAP)
      const slots = placeSpan(SLOT_CAPACITY, slotHead, cols * rows)
      const placement = placeOnShelves(band, SHELF_COUNT, ATLAS_SIZE, region.texelsWide, Math.ceil(region.texelsTall / SHELF))
      if (!slots || !placement) return 'not-placed'
      const shelves = placement.band.shelves
      // Only a newly opened band claims shelves; a region beside others in
      // the open band shares shelves its neighbours already cleared.
      const opened = band?.shelves !== shelves
      // A unit released again replaces its own earlier smoke, so that smoke
      // holds no room against it.
      const others = flights.filter((flight) => flight.unitId !== release.unitId)
      if (!roomIsFree(others, slots, opened ? shelves : null)) return 'not-placed'
      retire((flight) => flight.unitId === release.unitId)
      released.set(release.unitId, release.releaseAt)
      if (atlas.width !== ATLAS_SIZE) atlas.setSize(ATLAS_SIZE, ATLAS_SIZE)
      slotHead = slots.end
      band = placement.band
      const placed: AtlasRegion = { ...region, x: placement.x + GUTTER, y: shelves.start * SHELF + GUTTER }
      writeGrains(slots, rect, release, placed)
      queueCopy(copy, copies++, placed, rect, release.frame)
      flights.push({ unitId: release.unitId, releaseAt: release.releaseAt, clock: release.clock, slots, shelves, grains: slots.end - slots.start })
      recount()
      return 'flying'
    },

    /** Draw this frame's queued ink copies into the atlas, before the scene draws. */
    drawCopies(renderer: WebGPURenderer, map: THREE.Texture) {
      if (copies === 0) return
      copy.map.value = map
      copy.quad.instanceCount = copies
      for (const buffer of [copy.target, copy.source, copy.ink]) touch(buffer, 0, copies)
      drawCopy(renderer, atlas, copy)
      copies = 0
      copy.quad.instanceCount = 0
    },

    /** Retire flights for units whose release time changed, as a Restore does. */
    retireRearmed(releaseAtOf: (unitId: string) => number | undefined) {
      retire((flight) => {
        const current = releaseAtOf(flight.unitId)
        return current !== undefined && current !== flight.releaseAt
      })
      for (const [unitId, releaseAt] of released) {
        const current = releaseAtOf(unitId)
        if (current === undefined || current !== releaseAt) released.delete(unitId)
      }
    },

    /** Retire every flight, as Clear does. */
    retireAll() {
      retire(() => true)
      released.clear()
      slotHead = 0
      band = null
    },

    /** Retire flights whose last grain has faded at `seconds`. */
    expire(seconds: number, duration: number) {
      retire((flight) => seconds >= flight.clock + duration)
    },

    alive: () => flights.length > 0,

    /**
     * Free the GPU objects. The pipeline build reads the atlas and the copy
     * until it resolves (`prebuildPipelines`), so those wait for it.
     */
    dispose() {
      disposed = true
      for (const page of pages) page.mesh.geometry.dispose()
      const freeCopy = () => {
        atlas.dispose()
        copy.quad.dispose()
        copy.material.dispose()
      }
      if (building) void building.then(freeCopy, freeCopy)
      else freeCopy()
    },
  }
}
