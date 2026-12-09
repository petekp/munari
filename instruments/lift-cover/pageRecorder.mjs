// lift-cover page recorder — runs in the page, once per submission, through the
// `__liftCoverFrame` hook the source patches call after the renderer submits.
//
// For each Surface that still shows its page copy (it holds the page, wrote no color
// this submission, and sits in no unopened reveal, whose content waits at opacity 0),
// it finds every color-written card draw of another Surface whose quad overlaps the
// page box, and records one instance (coverCases.ts). Besides the Surfaces registered
// with the canvas host, it sees every mounted Surface in phase 'page' through the
// `__liftCoverListed` hook: a Surface outside the scene, or one whose content was
// refused, never registers.
//
// Stacking: when the held Surface submitted a draw, the renderer's own order
// decides which is above (the backdrop pass, then renderOrder, layer, z and list
// position, as orderDraws sorts them). A Surface in phase 'page' submits nothing, so
// the page decides: the nearest positioned z-index on each branch below the
// common ancestor, then document order. That approximation ignores stacking
// contexts made by transforms, opacity and filters.
//
// Coverage is the card quad, ±size/2 through the card draw's mvp, as a bounding box.
// Shadow and pad draws, a bleed apron and a deformed mesh that spreads past the quad
// are not counted; transparent corners and translucent material are counted as cover.
// `geometry` keeps, per Surface, the smallest gap between that quad and the page
// box over the submissions it drew color in, so the run can check the projection.

export function installLiftCoverRecorder(fault) {
  const recorder = { frame: 0, times: [], instances: [], tracks: new Map(), boxes: new Map(), geometry: new Map(), overlaps: new Set(), listed: new Set() }
  window.__liftCover = recorder
  globalThis.__liftCoverListed = (runtime) => {
    recorder.listed.add(runtime)
    return true
  }

  if (fault === 'landed-first') {
    const calls = new Map()
    globalThis.__liftCoverWithhold = (id, material) => {
      if (!material.needsBackdrop) return false
      const count = (calls.get(id) ?? 0) + 1
      calls.set(id, count)
      return count <= 20
    }
  }

  const quadRect = (mvp, size, canvasRect) => {
    let left = Infinity
    let top = Infinity
    let right = -Infinity
    let bottom = -Infinity
    for (const [x, y] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
      const px = x * size[0]
      const py = y * size[1]
      const cx = mvp[0] * px + mvp[4] * py + mvp[12]
      const cy = mvp[1] * px + mvp[5] * py + mvp[13]
      const cw = mvp[3] * px + mvp[7] * py + mvp[15]
      const sx = canvasRect.left + ((cx / cw + 1) / 2) * canvasRect.width
      const sy = canvasRect.top + ((1 - cy / cw) / 2) * canvasRect.height
      left = Math.min(left, sx)
      right = Math.max(right, sx)
      top = Math.min(top, sy)
      bottom = Math.max(bottom, sy)
    }
    return [left, top, right, bottom]
  }
  const overlap = (a, b) =>
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
  const sceneOrder = (a, b) =>
    (a.item.material.needsBackdrop ? 1 : 0) - (b.item.material.needsBackdrop ? 1 : 0) ||
    (a.item.renderOrder ?? 0) - (b.item.renderOrder ?? 0) || (a.item.layer ?? 0) - (b.item.layer ?? 0) ||
    (a.item.modelWorld[14] ?? 0) - (b.item.modelWorld[14] ?? 0) || a.index - b.index
  const zOn = (chain, from) => {
    for (let k = from; k < chain.length; k++) {
      const style = getComputedStyle(chain[k])
      if (style.position !== 'static' && style.zIndex !== 'auto') return Number(style.zIndex)
    }
    return 0
  }
  const pagePaintsAbove = (a, b) => {
    if (!a || !b) return null
    const chainOf = (el) => {
      const chain = []
      for (let node = el; node; node = node.parentElement) chain.unshift(node)
      return chain
    }
    const ca = chainOf(a)
    const cb = chainOf(b)
    let i = 0
    while (i < ca.length && i < cb.length && ca[i] === cb[i]) i++
    if (i === ca.length) return false
    if (i === cb.length) return true
    const za = zOn(ca, i)
    const zb = zOn(cb, i)
    if (za !== zb) return za > zb
    return Boolean(cb[i].compareDocumentPosition(ca[i]) & Node.DOCUMENT_POSITION_FOLLOWING)
  }
  const labelOf = (el) => (el?.querySelector('strong')?.textContent ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)

  const pageSurfaces = (registeredIds) => {
    const out = []
    for (const runtimeOf of recorder.listed) {
      const runtime = runtimeOf()
      if (!runtime.mounted) {
        recorder.listed.delete(runtimeOf)
        continue
      }
      if (registeredIds.has(runtime.id) || runtime.crossing.phase !== 'page') continue
      const el = runtime.props.pageEl ?? runtime.props.liveRoot
      if (el?.isConnected) out.push({ runtime, el, content: runtime.props.liveRoot })
    }
    return out
  }
  const readSurfaces = (registered, frame) => {
    const surfaces = new Map()
    const entries = registered
      .map((registration) => ({ runtime: registration.liftCoverState?.(), el: registration.pageEl(), content: registration.element?.() }))
      .filter((entry) => entry.runtime)
    entries.push(...pageSurfaces(new Set(entries.map((entry) => entry.runtime.id))))
    for (const { runtime, el, content } of entries) {
      const rect = el?.getBoundingClientRect()
      const box = rect && rect.width > 0 && rect.height > 0 ? [rect.left, rect.top, rect.right, rect.bottom] : null
      const phase = runtime.crossing.phase
      const track = recorder.tracks.get(runtime.id) ?? { liftFrame: null, colorFrame: null }
      if (phase === 'page') track.liftFrame = null
      else track.liftFrame ??= frame
      recorder.tracks.set(runtime.id, track)
      const label = labelOf(content) || labelOf(el)
      const waiting = Boolean(el?.closest('[data-munari-reveal]') || content?.closest('[data-munari-reveal]'))
      if (box) recorder.boxes.set(runtime.id, { box, label })
      surfaces.set(runtime.id, { id: runtime.id, phase, pageHeld: runtime.pageHeld, waiting, el, box, label, track, draws: [], drewColor: false })
    }
    return surfaces
  }
  const attachDraws = (surfaces, items, encoded) => {
    const wroteColor = new Map((encoded ?? []).map((entry) => [entry.item, entry.color]))
    items.forEach((item, index) => {
      const owner = surfaces.get(item.__liftCoverOwner)
      if (!owner) return
      const draw = { item, index, color: wroteColor.get(item) === true, card: item.__liftCoverCard === true }
      owner.draws.push(draw)
      owner.drewColor ||= draw.color
    })
  }
  const trackColor = (surfaces, frame, canvasRect) => {
    for (const surface of surfaces.values()) {
      if (surface.phase === 'page') surface.track.colorFrame = null
      if (!surface.drewColor) continue
      surface.track.colorFrame ??= frame
      const card = surface.draws.find((draw) => draw.card && draw.color)
      if (!card || !surface.box || !card.item.mvp || !card.item.size) continue
      const rect = quadRect(card.item.mvp, card.item.size, canvasRect)
      const gap = Math.max(...rect.map((v, k) => Math.abs(v - surface.box[k])))
      const best = recorder.geometry.get(surface.id)
      if (!best || gap < best.gap) recorder.geometry.set(surface.id, { gap, label: surface.label })
    }
  }
  const recordOverlaps = (surfaces) => {
    const boxed = [...surfaces.values()].filter((surface) => surface.box)
    for (let a = 0; a < boxed.length; a++) {
      for (let b = a + 1; b < boxed.length; b++) {
        if (overlap(boxed[a].box, boxed[b].box) >= 1) recorder.overlaps.add([boxed[a].label, boxed[b].label].sort().join(' / '))
      }
    }
  }
  const recordCovers = (held, cover, frame, now, canvasRect) => {
    const heldCard = held.draws.find((draw) => draw.card)
    const boxArea = (held.box[2] - held.box[0]) * (held.box[3] - held.box[1])
    for (const draw of cover.draws) {
      if (!draw.color || !draw.card || !draw.item.mvp || !draw.item.size) continue
      const area = overlap(quadRect(draw.item.mvp, draw.item.size, canvasRect), held.box)
      if (area < 1) continue
      recorder.instances.push({
        frame, t: now,
        hidden: held.id, hiddenLabel: held.label, phase: held.phase, liftFrame: held.track.liftFrame,
        cover: cover.id, coverLabel: cover.label, coverColorFrame: cover.track.colorFrame,
        above: heldCard ? sceneOrder(heldCard, draw) > 0 : pagePaintsAbove(held.el, cover.el),
        area, boxArea,
      })
    }
  }

  globalThis.__liftCoverFrame = (host, registered, items, encoded) => {
    const canvasRect = host.canvas?.getBoundingClientRect()
    if (!canvasRect || canvasRect.width === 0) return
    recorder.frame++
    const frame = recorder.frame
    const now = performance.now()
    recorder.times[frame] = now
    const surfaces = readSurfaces(registered, frame)
    attachDraws(surfaces, items, encoded)
    trackColor(surfaces, frame, canvasRect)
    recordOverlaps(surfaces)
    for (const held of surfaces.values()) {
      if (!held.pageHeld || held.drewColor || held.waiting || !held.box) continue
      for (const cover of surfaces.values()) {
        if (cover !== held && cover.drewColor) recordCovers(held, cover, frame, now, canvasRect)
      }
    }
  }
}
