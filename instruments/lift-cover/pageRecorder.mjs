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
// it is ranked where its card would sort at rest: its material's pass, its
// renderOrder, card layer, z 0, then registration order, which the renderer's list
// follows. A Surface that never registered has no registration order, so a tie
// there falls to document order, the order the page paints them in without a
// z-index; when one Surface's element holds the other's, it stays unranked and is
// counted apart. A material that is not loaded yet
// counts as the base pass. Resting order is a proxy: for a Surface that never
// lifts, the page's own stacking is what a reader sees.
//
// Coverage is the card quad, ±size/2 through the card draw's mvp, as a bounding box,
// where it overlaps the part of the page box inside the window: a cover in the
// canvas's overscan band hides a page copy no one sees.
// Shadow and pad draws, a bleed apron and a deformed mesh that spreads past the quad
// are not counted; transparent corners and translucent material are counted as cover.
// `geometry` keeps, per Surface, the smallest gap between that quad and the page
// box over the submissions it drew color in, so the run can check the projection.
//
// A landing wait is timed in performance.now() ms, whatever clock the law reads, from
// the law's run on the submission that first withholds the Surface to the first
// submission after its wait clock clears, by whichever path clears it. A clock that
// surfaceTick clears and the law then starts again closes one wait and opens the next. Each law run's time
// is the performance.now() reading the renderer passes the law (`__liftCoverLawNow`), so
// `heldMs` (the last run that withheld the Surface) and the release (the run on the
// submission its clock cleared) sit on the clock the bound is checked on. A long frame
// after the release lengthens neither. A wait still open when the run drains the
// recorder is recorded as open, at its length so far. Each cover records how long the
// covering Surface's last wait ran before the law released it (`coverWaitMs`, 0 when it
// never waited), so switchVerdict.mjs can tell a cover at the 2 s bound from an early one. A clock
// that clears on a submission with no law run was not released by the law, so its covers
// count as early (0).
// `landed` holds the label of each Surface that drew color since the last visit.
//
// `hold` keeps the glass from landing for `ms` after the Surface named `below` first
// could draw color, the submission its landing wait starts on. `withhold` keeps the glass
// write-free for that time, `finish` holds back the load of the finish module the
// glass draws, and `video` the source of the glass's video. Timed from the wait's start, a
// hold of less than 2 s stays inside the card's 2 s bound however long a frame runs: on any
// submission where the card has waited 2 s, it has waited `ms` too, so the glass is free to
// land on that submission. Under `finish` the glass still builds its material once the module
// loads, and under `video` it still prepares the video's first frame and lifts.
// `offscreen` keeps `below` lifting until the glass's first `gl` tick, sets the glass's
// scene pose off the canvas from that tick, and lets it land after one submission on
// which `below` could draw. `below`'s wait therefore starts with the glass already off
// the canvas, however long either lift runs. A window timed from `below` missed the
// glass whenever the glass's lift outlasted it: on CI (run 49482347050) submissions ran
// 189 ms apart, the glass never reached `gl` inside 750 ms, and the two landed together;
// Chrome CPU throttle 32 and 48 on m2 did the same in 4 of 4 runs (2026-12-15).
//
// `stall` keeps the glass lifting for `liftMs` from its own first chance to draw or,
// when it names `below`, from the submission on which that Surface first could draw.
//
// `waitStall` busy-waits in each submission that starts a wait of the Surface it names,
// and the glass keeps its page copy through the submission after that one. Submissions
// are counted on a counter no drain resets; run.mjs calls `__liftCoverVisit` before each
// switch, so a stall from the last visit releases no glass in this one.

export function installLiftCoverRecorder(hold, stall, waitStall) {
  if (hold?.offscreen && stall) throw new Error('an offscreen hold stalls the card below itself, so a fault cannot also declare a stall')
  const openWaits = new Map()
  let submissions = 0
  let stalledAt = null
  let belowReadyAt = null
  let belowAskedOn = null
  let offscreenOn = null
  let offscreenServed = false
  const releasedWaits = new Map()
  const recorder = { frame: 0, times: [], instances: [], tracks: new Map(), boxes: new Map(), geometry: new Map(), overlaps: new Set(), listed: new Set(), landed: new Set() }
  globalThis.__liftCoverVisit = () => {
    stalledAt = null
    belowReadyAt = null
    belowAskedOn = null
    offscreenOn = null
    offscreenServed = false
    releasedWaits.clear()
    recorder.landed.clear()
  }
  const lawNow = () => globalThis.__liftCoverLawNow ?? performance.now()
  window.__liftCover = recorder
  globalThis.__liftCoverLawMs = []
  globalThis.__liftCoverWaits = []
  globalThis.__liftCoverWaitStarted = (wait, id) => {
    if (openWaits.has(wait)) recordWait(wait, false, performance.now(), lawNow())
    openWaits.set(wait, { start: lawNow(), heldAt: null, id })
    if (!waitStall || !recorder.boxes.get(id)?.label.startsWith(waitStall.label)) return
    stalledAt = submissions
    const until = performance.now() + waitStall.ms
    while (performance.now() < until) { /* a frame that runs past the card's bound */ }
  }
  globalThis.__liftCoverHeld = (wait) => {
    const open = openWaits.get(wait)
    if (open) open.heldAt = lawNow()
  }
  const recordWait = (wait, open, now, releasedAt = now) => {
    const { start, heldAt, id } = openWaits.get(wait)
    openWaits.delete(wait)
    if (!open) releasedWaits.set(id, releasedAt === null ? 0 : releasedAt - start)
    globalThis.__liftCoverWaits.push({ ms: now - start, heldMs: (heldAt ?? start) - start, label: recorder.boxes.get(id)?.label ?? String(id), open })
  }
  globalThis.__liftCoverFlushWaits = () => {
    const now = performance.now()
    for (const wait of [...openWaits.keys()]) recordWait(wait, wait.since !== null, now)
  }
  globalThis.__liftCoverListed = (runtime) => {
    recorder.listed.add(runtime)
    return true
  }

  if (waitStall) {
    globalThis.__liftCoverWithhold = (_id, material) => material.needsBackdrop && (stalledAt === null || submissions <= stalledAt + 1)
  } else if (hold) {
    if ((hold.withhold || hold.finish || hold.video) && !Number.isFinite(hold.ms)) throw new Error('a withhold, finish or video hold needs its ms')
    const held = () => belowReadyAt === null || performance.now() - belowReadyAt < hold.ms
    globalThis.__liftCoverWithhold = (id, material) => {
      if (material.needsBackdrop) return hold.withhold && held()
      if (recorder.boxes.get(id)?.label.startsWith(hold.below)) {
        belowReadyAt ??= performance.now()
        belowAskedOn = submissions
      }
      return false
    }
    if (hold.offscreen) {
      globalThis.__liftCoverStall = (id) => offscreenOn === null && Boolean(recorder.boxes.get(id)?.label.startsWith(hold.below))
      globalThis.__liftCoverOffscreen = (phase) => {
        if (phase !== 'gl' || offscreenServed) return false
        offscreenOn = submissions
        return true
      }
    }
    const holdEnds = () => new Promise((resolve) => {
      const check = () => (held() ? setTimeout(check, 10) : resolve())
      check()
    })
    if (hold.finish) globalThis.__liftCoverFinishGate = holdEnds
    if (hold.video) globalThis.__liftCoverVideoGate = holdEnds
  }

  if (stall) {
    const firstAsked = new Map()
    globalThis.__liftCoverStall = (id, material, warmed) => {
      const now = performance.now()
      if (stall.below) {
        if (warmed && recorder.boxes.get(id)?.label.startsWith(stall.below)) belowReadyAt ??= now
        return Boolean(material?.needsBackdrop) && (belowReadyAt === null || now - belowReadyAt < stall.liftMs)
      }
      if (!material?.needsBackdrop) return false
      if (!firstAsked.has(id)) firstAsked.set(id, now)
      return now - firstAsked.get(id) < stall.liftMs
    }
  }
  const slowFrame = () => {
    if (!stall) return
    const until = performance.now() + stall.frameMs
    while (performance.now() < until) { /* stands in for a slow device */ }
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
  const inWindow = (box) => [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(innerWidth, box[2]), Math.min(innerHeight, box[3])]
  const overlap = (a, b) =>
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
  const sceneOrder = (a, b) =>
    (a.item.material.needsBackdrop ? 1 : 0) - (b.item.material.needsBackdrop ? 1 : 0) ||
    (a.item.renderOrder ?? 0) - (b.item.renderOrder ?? 0) || (a.item.layer ?? 0) - (b.item.layer ?? 0) ||
    (a.item.modelWorld[14] ?? 0) - (b.item.modelWorld[14] ?? 0) || a.index - b.index
  const finite = (value) => (Number.isFinite(value) ? value : 0)
  const laterInDocument = (a, b) => {
    if (!a || !b || a.contains(b) || b.contains(a)) return null
    return Boolean(b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING)
  }
  const restingAbove = (held, cover, draw) => {
    const { runtime } = held
    const readsBackdrop = runtime.gpu?.materialSlot?.material?.needsBackdrop ?? runtime.props.materialProp?.needsBackdrop
    const order = (readsBackdrop ? 1 : 0) - (draw.item.material.needsBackdrop ? 1 : 0) ||
      finite(runtime.props.renderOrder ?? 0) - finite(draw.item.renderOrder ?? 0) ||
      -(draw.item.layer ?? 0) || -(draw.item.modelWorld[14] ?? 0)
    if (order !== 0) return order > 0
    if (held.registeredAt === null || cover.registeredAt === null) return laterInDocument(held.el, cover.el)
    return held.registeredAt > cover.registeredAt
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
      if (el?.isConnected) out.push({ runtime, el, content: runtime.props.liveRoot, registeredAt: null })
    }
    return out
  }
  const readSurfaces = (registered, frame) => {
    const surfaces = new Map()
    const entries = registered
      .map((registration, registeredAt) => ({ runtime: registration.liftCoverState?.(), el: registration.pageEl(), content: registration.element?.(), registeredAt }))
      .filter((entry) => entry.runtime)
    entries.push(...pageSurfaces(new Set(entries.map((entry) => entry.runtime.id))))
    for (const { runtime, el, content, registeredAt } of entries) {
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
      surfaces.set(runtime.id, { id: runtime.id, runtime, registeredAt, phase, pageHeld: runtime.pageHeld, waiting, el, box, label, track, draws: [], drewColor: false })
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
      recorder.landed.add(surface.label)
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
      const area = overlap(quadRect(draw.item.mvp, draw.item.size, canvasRect), inWindow(held.box))
      if (area < 1) continue
      recorder.instances.push({
        frame, t: now,
        hidden: held.id, hiddenLabel: held.label, phase: held.phase, liftFrame: held.track.liftFrame,
        cover: cover.id, coverLabel: cover.label, coverColorFrame: cover.track.colorFrame, coverWaitMs: releasedWaits.get(cover.id) ?? 0,
        above: heldCard ? sceneOrder(heldCard, draw) > 0 : restingAbove(held, cover, draw),
        area, boxArea,
      })
    }
  }

  globalThis.__liftCoverFrame = (host, registered, items, encoded) => {
    const offscreenWhileBelowAsked = offscreenOn === submissions && belowAskedOn === submissions
    submissions++
    const submitted = performance.now()
    const released = globalThis.__liftCoverLawNow ?? null
    globalThis.__liftCoverLawNow = null
    for (const wait of [...openWaits.keys()]) if (wait.since === null) recordWait(wait, false, submitted, released)
    slowFrame()
    const canvasRect = host.canvas?.getBoundingClientRect()
    if (!canvasRect || canvasRect.width === 0) return
    if (offscreenWhileBelowAsked) offscreenServed = true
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
