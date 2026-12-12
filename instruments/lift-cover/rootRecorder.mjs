// lift-cover root recorder — runs in the page on the R3F binding, once per canvas
// draw, through the `__liftCoverRootDraw` and `__liftCoverRootFrame` hooks the
// source patches add to SurfaceMesh and SurfaceCanvas.
//
// It fills the same `window.__liftCover` record as pageRecorder.mjs, so run.mjs
// scores both bindings with coverCases.ts. A Surface is held when its handle
// still holds the page and none of its meshes wrote color this draw; its phase is
// 'lifting' while it asks for the canvas and 'page' otherwise. A covering Surface
// is one whose mesh wrote color with its projected bounds over the held
// Surface's page box.
//
// Coverage is the mesh geometry's bounding box projected to the canvas, as a
// box. Stacking: the higher renderOrder is above, then the mesh nearer the
// camera; a tie is unranked. A held Surface that drew nothing this draw is
// ranked by the last draw it made; one that never drew is ranked by
// `__rootFixture.stack`, the order the fixture gives both the page and the scene,
// or unranked when the page names none. A Surface is seen once one of its meshes
// has drawn or the landing pass holds its page box for a part with no presenter,
// so a Surface that stays out of the scene for the whole load is not recorded.
// A Surface first seen while it lifts began its lift on the first draw after the visit, as
// the fixture lifts every card in the commit after `__liftCoverVisit`: one whose compile is
// held draws nothing, so it is first seen after the cards that drew over it.
// `selfCovers` lists each draw on which a Surface wrote color while it still held
// its page copy, by the labels of the parts that wrote: those pixels composite the
// part over its own page copy. `partsDrawn` names each part that wrote color since the
// last read. Each cover records how long the covering Surface's last landing wait ran
// before the law released it (`coverWaitMs`, 0 when it never waited), read from the
// wait clock before and after each landing pass, so switchVerdict.mjs can tell a cover
// at the 2 s bound from an early one, as on /gpu. The landing pass's cost is recorded
// on both bindings.
//
// `rootHold` keeps the raster of the part it names as `hidden` from counting as
// ready until `ms` after each lift starts, then wakes that Surface's canvas, as a
// raster that arrives does; without the wake an idle canvas never draws it. The
// wake reads the clock itself and waits again until the hold has passed, so the
// draw it asks for never finds the part held: setTimeout truncates its delay to
// whole ms, and in headless Chrome 23 of 400 timers fired up to 0.78 ms before
// their target and 6 of 200 frames they asked for ran before it (m2,
// 2026-12-12). A wake that asked for a draw on its first firing then left Front
// Card held on an idle canvas under root-late-front-unseen, which draws nothing
// else, and the switch failed as checking nothing (CI job 150792531626). With
// `fromGl` the raster counts as ready until the Surface may present, so every part
// proves and only the named one cannot write color.
//
// `finishHoldMs` holds the finish code's first load until that long after the first lift
// starts, so a Surface with a finish lifts while its finish loads.

export function installLiftCoverRootRecorder(rootHold, finishHoldMs) {
  const recorder = { frame: 0, times: [], instances: [], selfCovers: [], partsDrawn: new Set(), tracks: new Map(), boxes: new Map(), geometry: new Map(), overlaps: new Set(), listed: new Set() }
  window.__liftCover = recorder
  globalThis.__liftCoverLawMs = []
  globalThis.__liftCoverWaits = []
  globalThis.__liftCoverFlushWaits = () => {}
  const ids = new WeakMap()
  let nextId = 1
  const known = new Map()
  let draws = new Map()
  let visitAt = null
  let wake = null
  let visitFrame = null
  const releasedWaits = new Map()
  globalThis.__liftCoverVisit = () => { visitAt = performance.now(); clearTimeout(wake); wake = null; recorder.heldInGlAt = null; visitFrame = recorder.frame + 1; releasedWaits.clear() }
  globalThis.__liftCoverRootWaits = (before, lawNow) => {
    for (const [landing, since] of before) {
      if (since !== null && landing.waitSince === null && !landing.withheld) releasedWaits.set(idOf(landing.surface), lawNow - since)
    }
  }
  if (finishHoldMs) {
    globalThis.__liftCoverFinishGate = () => new Promise((resolve) => {
      const check = () => (visitAt !== null && performance.now() - visitAt >= finishHoldMs ? resolve() : setTimeout(check, 10))
      check()
    })
  }
  if (rootHold) {
    globalThis.__liftCoverRootWithhold = (store, invalidate, pageBox) => {
      const named = labelOf(pageBox()).startsWith(rootHold.hidden) && (!rootHold.fromGl || store.canvasPresents())
      const held = named && visitAt !== null && performance.now() - visitAt < rootHold.ms
      if (held && rootHold.fromGl) recorder.heldInGlAt ??= performance.now()
      if (held && wake === null) {
        const wakeAfterHold = () => {
          const left = visitAt + rootHold.ms - performance.now()
          if (left > 0) {
            wake = setTimeout(wakeAfterHold, Math.ceil(left))
            return
          }
          wake = null
          invalidate()
        }
        wakeAfterHold()
      }
      return held
    }
  }

  const multiply = (a, b) => {
    const out = new Array(16).fill(0)
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]
    return out
  }
  const projectBox = (mesh, camera) => {
    const geometry = mesh.geometry
    if (!geometry) return null
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    const box = geometry.boundingBox
    if (!box) return null
    const mv = multiply(camera.matrixWorldInverse.elements, mesh.matrixWorld.elements)
    const mvp = multiply(camera.projectionMatrix.elements, mv)
    let left = Infinity
    let top = Infinity
    let right = -Infinity
    let bottom = -Infinity
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const cx = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12]
      const cy = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13]
      const cw = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15]
      if (cw <= 0) return null
      left = Math.min(left, cx / cw)
      right = Math.max(right, cx / cw)
      top = Math.min(top, -cy / cw)
      bottom = Math.max(bottom, -cy / cw)
    }
    return { ndc: [left, top, right, bottom], depth: -mv[14] }
  }
  const toPage = (ndc, canvasRect) => [
    canvasRect.left + ((ndc[0] + 1) / 2) * canvasRect.width,
    canvasRect.top + ((ndc[1] + 1) / 2) * canvasRect.height,
    canvasRect.left + ((ndc[2] + 1) / 2) * canvasRect.width,
    canvasRect.top + ((ndc[3] + 1) / 2) * canvasRect.height,
  ]
  const overlap = (a, b) =>
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
  const labelOf = (el) => (el?.querySelector('strong')?.textContent ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
  const idOf = (store) => {
    let id = ids.get(store)
    if (id === undefined) {
      id = nextId++
      ids.set(store, id)
    }
    return id
  }

  globalThis.__liftCoverRootDraw = (store, mesh, camera, writing, pageBox) => {
    const projected = projectBox(mesh, camera)
    const entry = draws.get(store) ?? { store, wroteColor: false, meshes: [] }
    entry.wroteColor ||= writing
    entry.pageBox = pageBox
    if (writing) recorder.partsDrawn.add(labelOf(pageBox()))
    if (projected) entry.meshes.push({ ...projected, color: writing, renderOrder: mesh.renderOrder ?? 0, part: labelOf(pageBox()) })
    draws.set(store, entry)
    known.set(store, entry)
  }

  globalThis.__liftCoverRootHeld = (holds) => {
    for (const hold of holds) {
      for (const part of hold.parts()) {
        if (known.has(hold.surface)) continue
        known.set(hold.surface, { store: hold.surface, wroteColor: false, meshes: [], pageBox: () => part.pageContent?.() ?? part.pageRoot })
      }
    }
  }

  const declaredAbove = (held, cover) => {
    const stack = window.__rootFixture?.stack ?? []
    const at = (label) => stack.findIndex((name) => label.startsWith(name))
    const [h, c] = [at(held.label), at(cover.label)]
    return h < 0 || c < 0 ? null : h > c
  }

  const order = (held, cover, coverMesh) => {
    const heldMesh = held.entry.lastMeshes?.[0]
    if (!heldMesh) return declaredAbove(held, cover)
    const byOrder = heldMesh.renderOrder - coverMesh.renderOrder
    if (byOrder !== 0) return byOrder > 0
    if (Math.abs(heldMesh.depth - coverMesh.depth) < 1e-6) return null
    return heldMesh.depth < coverMesh.depth
  }

  const recordGeometry = (id, label, box, meshes) => {
    for (const mesh of meshes.filter((m) => m.color)) {
      const gap = Math.max(...mesh.rect.map((v, k) => Math.abs(v - box[k])))
      const best = recorder.geometry.get(id)
      if (!best || gap < best.gap) recorder.geometry.set(id, { gap, label })
    }
  }

  const readSurface = (store, entry, el, thisDraw, frame, canvasRect) => {
    const id = idOf(store)
    const rect = el.getBoundingClientRect()
    const box = rect.width > 0 && rect.height > 0 ? [rect.left, rect.top, rect.right, rect.bottom] : null
    const phase = store.getState().requested === 'canvas' ? 'lifting' : 'page'
    const track = recorder.tracks.get(id) ?? { liftFrame: null, colorFrame: null }
    if (phase === 'page') track.liftFrame = null
    else track.liftFrame ??= visitFrame ?? frame
    const drewColor = thisDraw?.wroteColor === true
    if (phase === 'page' && store.holdsPage()) track.colorFrame = null
    if (drewColor) track.colorFrame ??= frame
    recorder.tracks.set(id, track)
    const label = labelOf(el)
    if (thisDraw) entry.lastMeshes = thisDraw.meshes
    const meshes = (thisDraw?.meshes ?? []).map((mesh) => ({ ...mesh, rect: toPage(mesh.ndc, canvasRect) }))
    if (box) {
      recorder.boxes.set(id, { box, label })
      recordGeometry(id, label, box, meshes)
    }
    return { id, store, entry, box, label, phase, track, drewColor, meshes, pageHeld: store.holdsPage() }
  }

  const recordCovers = (held, surfaces, frame, now) => {
    const boxArea = (held.box[2] - held.box[0]) * (held.box[3] - held.box[1])
    for (const cover of surfaces) {
      if (cover === held || !cover.drewColor) continue
      for (const mesh of cover.meshes) {
        const area = mesh.color ? overlap(mesh.rect, held.box) : 0
        if (area < 1) continue
        recorder.instances.push({
          frame, t: now,
          hidden: held.id, hiddenLabel: held.label, phase: held.phase, liftFrame: held.track.liftFrame,
          cover: cover.id, coverLabel: cover.label, coverColorFrame: cover.track.colorFrame, coverWaitMs: releasedWaits.get(cover.id) ?? 0,
          above: order(held, cover, mesh),
          area, boxArea,
        })
      }
    }
  }

  globalThis.__liftCoverRootFrame = (canvas) => {
    const canvasRect = canvas?.getBoundingClientRect()
    const drawn = draws
    draws = new Map()
    if (!canvasRect || canvasRect.width === 0) return
    recorder.frame++
    const frame = recorder.frame
    const now = performance.now()
    recorder.times[frame] = now
    const surfaces = []
    for (const [store, entry] of known) {
      const el = entry.pageBox?.()
      if (el?.isConnected) surfaces.push(readSurface(store, entry, el, drawn.get(store), frame, canvasRect))
      else if (!drawn.has(store)) known.delete(store)
    }
    for (let a = 0; a < surfaces.length; a++) {
      for (let b = a + 1; b < surfaces.length; b++) {
        const both = surfaces[a].box && surfaces[b].box
        if (both && overlap(surfaces[a].box, surfaces[b].box) >= 1) recorder.overlaps.add([surfaces[a].label, surfaces[b].label].sort().join(' / '))
      }
    }
    for (const held of surfaces) {
      if (held.pageHeld && !held.drewColor && held.box) recordCovers(held, surfaces, frame, now)
      if (held.pageHeld && held.drewColor) recorder.selfCovers.push({ frame, t: now, parts: held.meshes.filter((mesh) => mesh.color).map((mesh) => mesh.part) })
    }
  }
}
