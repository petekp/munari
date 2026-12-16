// The flight scene — the page has a third dimension, on `@petepetrash/munari/gpu`.
//
// The DOM owns the task board. The renderer handles lift and landing once
// ready, while the page slot keeps the card's space. Each card flies on its
// own (flightAirborne.ts).

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  SurfaceCanvas,
  carryToPlane,
  createPageTarget,
  getCanvasViewport,
  requestGpuFrame,
  screenToPlane,
  supportsCapture,
  type PageTarget,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import { closestFrom } from '../../lib/dom'
import { COLS, SEED, START, type Card, type ColId } from './FlightCardBody'
import { CANVAS_ID, CardSurface, FLIGHT_LIGHTING } from './FlightCardSurface'
import {
  FOV,
  LIFT_Z,
  createCrumpleFlight,
  createHeldFlight,
  crumpleInFlight,
  regrabFlight,
  releaseAim,
  sampleRelease,
  type Flight,
  type PressSample,
} from './flightDriver'
import {
  attachFlightGestures, capturePointer, dropHand, floatFlight, hasDragged, heldBy, takeHand, type PendingTap,
} from './flightGestures'
import { findAimTarget, findDropTarget, placeCarried, slotIndex, startPlainCarry, type Carry } from './flightCarry'
import { useAirborneCards } from './flightAirborne'
import { useDeferredMove } from './flightMoveOpen'
import { focusAfterDelete, focusMovedCard, rememberFocusedDelete, restoreDeleteFocus, type DeleteFocus } from './flightFocus'
import { Vec3 } from './flightMath'
import { captureRects, playFlip } from './flightFlip'
import './flight.css'

const requestFlightFrame = () => requestGpuFrame(CANVAS_ID)

const _home = new Vec3()


export function FlightApp() {
  const [announcement, setAnnouncement] = useState('')
  const [cards, setCards] = useState<Record<string, Card>>(() => {
    const byId: Record<string, Card> = {}
    for (const c of SEED) byId[c.id] = c
    return byId
  })
  const [board, setBoard] = useState<Record<ColId, string[]>>(() => ({ ...START }))
  const cardLocations = useMemo(() => {
    const locations = new Map<string, { column: ColId; position: number }>()
    for (const { id: column } of COLS) {
      board[column].forEach((id, position) => locations.set(id, { column, position }))
    }
    return locations
  }, [board])

  const supported = supportsCapture()
  const rendererReady = useRef(false)
  const canAnimate = useCallback(() => supported && rendererReady.current, [supported])
  const { flights, views, viewsNow, top, lift: liftCard, touch, patch: patchView, land, remove } = useAirborneCards()

  const moveFocus = useRef<{ id: string } | null>(null)
  const focusedDeletes = useRef(new Set<string>()).current
  const deleteFocus = useRef<DeleteFocus | null>(null)
  const committedDeletes = useRef(new Set<string>()).current

  const slots = useRef(new Map<string, HTMLLIElement>())
  const cardTargets = useMemo(() => new Map<string, PageTarget>(), [])
  const slotRefCallbacks = useMemo(() => new Map<string, (el: HTMLLIElement | null) => void>(), [])
  const cardTarget = useCallback(
    (id: string) => {
      let target = cardTargets.get(id)
      if (!target) {
        target = createPageTarget()
        cardTargets.set(id, target)
      }
      return target
    },
    [cardTargets],
  )
  const slotRef = useCallback(
    (id: string) => {
      let cb = slotRefCallbacks.get(id)
      if (!cb) {
        const target = cardTarget(id)
        cb = (el: HTMLLIElement | null) => {
          if (el) slots.current.set(id, el)
          else slots.current.delete(id)
          target.ref(el)
        }
        slotRefCallbacks.set(id, cb)
      }
      return cb
    },
    [slotRefCallbacks, cardTarget],
  )
  const boardEl = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

  const slotRect = useCallback((id: string) => {
    const el = slots.current.get(id)
    return el ? el.getBoundingClientRect() : null
  }, [])

  const scrollTop = useCallback(() => scroller.current?.scrollTop ?? 0, [])

  const patch = useCallback((id: string, p: Partial<Card>) => {
    setCards((prev) => ({ ...prev, [id]: { ...prev[id], ...p } }))
  }, [])

  const boardRef = useRef(board)
  const cardsRef = useRef(cards)
  useLayoutEffect(() => {
    boardRef.current = board
    cardsRef.current = cards
  }, [board, cards])

  const dropTarget = useCallback(
    (x: number, y: number, id: string) => findDropTarget(boardEl.current, boardRef.current, slotRect, x, y, id),
    [slotRect],
  )
  const aimTarget = useCallback((f: Flight) => {
    const viewport = getCanvasViewport(CANVAS_ID)
    const aim = viewport ? releaseAim(f, viewport) : { x: f.px, y: f.py }
    return findAimTarget(boardEl.current, boardRef.current, slotRect, { x: f.px, y: f.py }, aim, f.id)
  }, [slotRect])

  const moveTo = useCallback((col: ColId, index: number, id: string) => {
    setBoard((prev) => {
      const cur = COLS.map((c) => c.id).find((c) => prev[c].includes(id))
      if (!cur) return prev
      if (cur === col && prev[cur].indexOf(id) === index) return prev
      const next = { queue: [...prev.queue], today: [...prev.today] }
      next[cur].splice(next[cur].indexOf(id), 1)
      next[col].splice(index, 0, id)
      return next
    })
  }, [])

  const pending = useRef<Map<Element, DOMRect> | null>(null)
  const snapshot = useCallback(() => {
    if (boardEl.current) pending.current = captureRects(boardEl.current)
  }, [])

  const carry = useRef<Carry | null>(null)
  const finishCarry = useRef<(() => void) | null>(null)
  const pendingTap = useRef<PendingTap | null>(null)
  const cancelTapIntent = useCallback(() => {
    pendingTap.current = null
    if (carry.current) carry.current.tapArmed = false
  }, [])
  useEffect(() => () => {
    cancelTapIntent()
    finishCarry.current?.()
  }, [cancelTapIntent])

  const placeCarriedCard = useCallback(() => {
    const c = carry.current
    if (c) placeCarried(c, slots.current.get(c.id)?.querySelector<HTMLElement>('.l14-card'))
  }, [])

  useLayoutEffect(() => {
    if (pending.current && boardEl.current) playFlip(boardEl.current, pending.current)
    pending.current = null
    placeCarriedCard()
  }, [board, placeCarriedCard])

  const carryStep = useCallback(
    (x: number, y: number, id: string) => {
      const to = dropTarget(x, y, id)
      if (!to) return
      snapshot()
      moveTo(to.col, to.index, id)
    },
    [dropTarget, snapshot, moveTo],
  )

  const applyPendingDrop = useCallback(
    (f: Flight) => {
      const drop = f.pendingDrop
      if (!drop) return
      f.pendingDrop = null
      snapshot()
      moveTo(drop.col, slotIndex(boardRef.current[drop.col], drop, f.id), f.id)
    },
    [snapshot, moveTo],
  )

  const mountedBoard = useCallback(() => {
    const board = boardEl.current
    if (!board) throw new Error('Flight: a card was pressed with no board mounted')
    return board
  }, [])

  // Move and its panel take an airborne card home on its own flight, as
  // Escape does, and act once it lands.
  const sendHome = (f: Flight) => {
    if (f.mode !== 'home') f.mode = 'home'
    dropHand(f, mountedBoard(), flights)
    patchView(f.id, { dragging: false })
    requestGpuFrame(CANVAS_ID)
  }

  const { openMove, cancelMove } = useDeferredMove(flights, views, sendHome)

  // The trusted press a relayed press follows, by pointer: the gate cancels
  // the trusted one at the canvas, and the relay carries its own event time.
  const trustedPresses = useMemo(() => new Map<number, PressSample>(), [])
  const pressOf = useCallback((pointerId: number) => trustedPresses.get(pointerId) ?? null, [trustedPresses])

  const toLiftPlane = useCallback((anchor: Vec3) => {
    const viewport = getCanvasViewport(CANVAS_ID)
    if (viewport) carryToPlane(anchor, viewport.cameraZ, LIFT_Z)
  }, [])

  const lift = useCallback((next: Flight) => {
    liftCard(next)
    requestGpuFrame(CANVAS_ID)
  }, [liftCard])

  const floatCard = useCallback((tap: PendingTap) => {
    if (!supported) return
    if (!rendererReady.current) {
      pendingTap.current = tap
      return
    }
    const rect = slotRect(tap.id)
    const viewport = getCanvasViewport(CANVAS_ID)
    if (!rect || !viewport || flights.has(tap.id) || carry.current) return
    const next = createHeldFlight(tap.id, rect, rect.left + tap.x, rect.top + tap.y, performance.now(), viewport)
    floatFlight(next, toLiftPlane, scrollTop())
    lift(next)
  }, [supported, slotRect, toLiftPlane, scrollTop, lift, flights])

  const carryPlainly = useCallback(
    (id: string, e: React.PointerEvent<HTMLDivElement>) => startPlainCarry({
      id, event: e, carry, finishCarry, board: mountedBoard(), place: placeCarriedCard, step: carryStep, onTap: floatCard,
    }),
    [carryStep, placeCarriedCard, floatCard, mountedBoard],
  )

  const beginDrag = useCallback(
    (id: string, e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || closestFrom(e.target, '[data-nodrag]')) return
      if (flights.has(id) || carry.current) return
      const viewport = getCanvasViewport(CANVAS_ID)
      if (!canAnimate() || !viewport) {
        capturePointer(mountedBoard(), e.pointerId)
        return carryPlainly(id, e)
      }
      e.preventDefault()
      const next = createHeldFlight(id, e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY, e.timeStamp, viewport)
      takeHand(next, e.pointerId, mountedBoard())
      lift(next)
    },
    [lift, canAnimate, carryPlainly, mountedBoard, flights],
  )


  const commitDelete = useCallback((id: string) => {
    // Deletes that commit together share one board update: the first focus
    // target stands, and a card already committed is leaving too.
    const focus = focusAfterDelete(id, focusedDeletes, boardRef.current, (other) => committedDeletes.has(other) || Boolean(flights.get(other)?.deleting || flights.get(other)?.mode === 'crumple'))
    deleteFocus.current ??= focus
    committedDeletes.add(id)
    const title = cardsRef.current[id]?.title
    if (title) setAnnouncement(`${title} deleted.`)
    snapshot()
    const held = flights.get(id)
    if (held && boardEl.current) dropHand(held, boardEl.current, flights)
    setCards((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    setBoard((prev) => ({
      queue: prev.queue.filter((x) => x !== id),
      today: prev.today.filter((x) => x !== id),
    }))
    remove(id)
  }, [remove, flights, focusedDeletes, committedDeletes, snapshot])

  const deleteCard = useCallback(
    (id: string, e?: React.PointerEvent<HTMLButtonElement>) => {
      const f = flights.get(id)
      if (f?.ending || carry.current) return
      const viewport = getCanvasViewport(CANVAS_ID)
      if (!canAnimate() || !viewport) {
        if (e) e.preventDefault()
        cancelMove(id)
        rememberFocusedDelete(focusedDeletes, id, Boolean(e))
        commitDelete(id)
        return
      }
      const cardEl = e ? closestFrom(e.target, '.l14-card') : null
      if (f) {
        if (f.mode === 'crumple') return
        // A second finger's press, or the click that follows it, must not
        // crumple the card out of the hand that holds it.
        if (f.pointerId !== null && f.pointerId !== e?.pointerId) return
        if (e && cardEl) takeHand(f, e.pointerId, mountedBoard())
        cancelMove(id)
        rememberFocusedDelete(focusedDeletes, id, Boolean(e))
        crumpleInFlight(f, e, cardEl, viewport, e ? pressOf(e.pointerId) : null)
        touch(id)
        patchView(id, { dragging: false })
        requestGpuFrame(CANVAS_ID)
        return
      }
      const el = slots.current.get(id)?.querySelector<HTMLElement>('.l14-card')
      if (!el) return
      const r = el.getBoundingClientRect()
      if (e) e.preventDefault()
      const next = createCrumpleFlight(id, r, e, viewport)
      if (e) takeHand(next, e.pointerId, mountedBoard())
      cancelMove(id)
      rememberFocusedDelete(focusedDeletes, id, Boolean(e))
      lift(next)
    },
    [lift, canAnimate, commitDelete, mountedBoard, pressOf, flights, touch, patchView, cancelMove, focusedDeletes],
  )

  const regrab = useCallback((id: string, localX: number, localY: number, pointerId: number) => {
    const f = flights.get(id)
    const viewport = getCanvasViewport(CANVAS_ID)
    if (!f || !viewport || f.mode === 'crumple' || f.ending) return
    if (f.pointerId !== null && f.pointerId !== pointerId) return
    takeHand(f, pointerId, mountedBoard())
    regrabFlight(f, localX, localY, viewport, pressOf(pointerId))
    touch(id)
    patchView(id, { dragging: true })
    requestGpuFrame(CANVAS_ID)
  }, [mountedBoard, pressOf, flights, touch, patchView])

  const onFloat = useCallback((f: Flight) => patchView(f.id, { dragging: false }), [patchView])

  useEffect(() => {
    const board = boardEl.current
    if (!board) return
    const onReleaseSample = (event: PointerEvent) => {
      if (!event.isTrusted) return
      const viewport = getCanvasViewport(CANVAS_ID)
      const f = heldBy(flights, event.pointerId)
      if (!f || !viewport) return
      if (f.mode !== 'held' && !(f.mode === 'crumple' && f.crumpleHeld)) return
      sampleRelease(f, event, viewport)
      if (event.type === 'pointerup') f.handVel.copy(f.releaseVel)
      requestGpuFrame(CANVAS_ID)
    }
    const onPress = (event: PointerEvent) => {
      if (event.isTrusted) trustedPresses.set(event.pointerId, { x: event.clientX, y: event.clientY, at: event.timeStamp })
    }
    const onPressEnd = (event: PointerEvent) => {
      if (event.isTrusted) trustedPresses.delete(event.pointerId)
    }
    window.addEventListener('pointerdown', onPress, true)
    // The gate stops a release it claims at document capture.
    window.addEventListener('pointerup', onPressEnd, true)
    window.addEventListener('pointercancel', onPressEnd, true)
    // A cancel carries no position (Chrome reports 0, 0), so it is no sample.
    window.addEventListener('pointermove', onReleaseSample, true)
    window.addEventListener('pointerup', onReleaseSample, true)

    const detach = attachFlightGestures({
      flights,
      dropTarget,
      aimTarget,
      sceneHolds: (id) => viewsNow()[id]?.presented === 'scene',
      moveTo,
      snapshot,
      scrollTop,
      toLiftPlane,
      onFloat,
      cancelTapIntent,
      requestFrame: requestFlightFrame,
      board,
    })
    return () => {
      window.removeEventListener('pointerdown', onPress, true)
      window.removeEventListener('pointerup', onPressEnd, true)
      window.removeEventListener('pointercancel', onPressEnd, true)
      window.removeEventListener('pointermove', onReleaseSample, true)
      window.removeEventListener('pointerup', onReleaseSample, true)
      detach()
    }
  }, [dropTarget, aimTarget, moveTo, snapshot, scrollTop, toLiftPlane, onFloat, cancelTapIntent, flights, viewsNow, trustedPresses])

  // A card the scene has just taken from the page applies the drop that
  // waited for it, or the slot under a hand that already dragged it.
  const sceneHeld = useRef(new Set<string>())
  useLayoutEffect(() => {
    for (const id of sceneHeld.current) if (views[id]?.presented !== 'scene') sceneHeld.current.delete(id)
    for (const [id, view] of Object.entries(views)) {
      const f = flights.get(id)
      if (view.presented !== 'scene' || sceneHeld.current.has(id) || !f) continue
      sceneHeld.current.add(id)
      if (f.pendingDrop) applyPendingDrop(f)
      const target = f.mode === 'held' && hasDragged(f) ? dropTarget(f.px, f.py, f.id) : null
      if (target) {
        snapshot()
        moveTo(target.col, target.index, f.id)
      }
    }
  }, [views, flights, dropTarget, snapshot, moveTo, applyPendingDrop])

  const onLanded = useCallback((id: string) => {
    if (flights.get(id)?.ending) return
    land(id)
    requestGpuFrame(CANVAS_ID)
  }, [flights, land])

  const onCrumpled = useCallback((id: string) => {
    const f = flights.get(id)
    if (!f || f.ending) return
    f.deleting = true
    land(id)
    requestGpuFrame(CANVAS_ID)
  }, [flights, land])

  const applyMove = useCallback(
    (id: string, column: ColId, position: number) => {
      const current = boardRef.current
      const from = current.queue.includes(id) ? 'queue' : 'today'
      const index = Math.max(0, Math.min(position, current[column].length - (from === column ? 1 : 0)))
      if (from === column && current[from].indexOf(id) === index) return
      snapshot()
      moveFocus.current = { id }
      moveTo(column, index, id)
      const card = cardsRef.current[id]
      const destination = COLS.find((item) => item.id === column)
      if (card && destination) {
        setAnnouncement(`${card.title} moved to ${destination.name}, position ${index + 1}.`)
      }
    },
    [moveTo, snapshot],
  )

  useLayoutEffect(() => {
    focusMovedCard(moveFocus, slots.current)
  }, [board])

  useLayoutEffect(() => {
    const focus = deleteFocus.current
    deleteFocus.current = null
    committedDeletes.clear()
    if (focus) restoreDeleteFocus(focus, slots.current, boardEl.current)
  }, [board, committedDeletes])

  const releaseFlight = useCallback((id: string) => {
    const f = flights.get(id)
    if (!f) return
    remove(id)
    const board = boardEl.current
    if (board) dropHand(f, board, flights)
    slots.current.get(id)?.style.removeProperty('--l14-near')
    if (f.deleting) {
      commitDelete(id)
      return
    }
    if (f.pendingDrop) applyPendingDrop(f)
    if (f.pendingMove) applyMove(id, f.pendingMove.column, f.pendingMove.position)
  }, [flights, remove, applyMove, commitDelete, applyPendingDrop])

  // A flight the scene can no longer draw, because the renderer was lost or
  // the card's Surface was refused, ends where the page shows the card: a
  // crumple deletes it and any other flight takes its slot.
  const endOnPage = useCallback((id: string) => {
    const f = flights.get(id)
    if (f?.mode === 'crumple') f.deleting = true
    releaseFlight(id)
  }, [flights, releaseFlight])

  const onPresentationChange = useCallback((id: string, next: SurfacePresentation) => {
    patchView(id, { presented: next })
  }, [patchView])

  useLayoutEffect(() => {
    for (const [id, view] of Object.entries(views)) {
      if (flights.get(id)?.ending && !view.inScene && view.presented === 'page') releaseFlight(id)
    }
  }, [views, flights, releaseFlight])

  const moveCard = (id: string, column: ColId, position: number) => {
    finishCarry.current?.()
    const f = flights.get(id)
    if (!f) return applyMove(id, column, position)
    if (f.mode === 'crumple' || f.deleting) return
    f.pendingMove = { column, position }
    f.pendingDrop = null
    sendHome(f)
  }

  const onFlightStep = useCallback((f: Flight) => {
    const r = slotRect(f.id)
    const el = slots.current.get(f.id)
    const viewport = getCanvasViewport(CANVAS_ID)
    if (!r || !el || !viewport) return
    if (f.mode === 'crumple') {
      el.style.removeProperty('--l14-near')
      return
    }
    const home = screenToPlane(r.left + r.width / 2, r.top + r.height / 2, viewport, 0, _home)
    const d = Math.hypot(f.plate.p.x - home.x, f.plate.p.y - home.y, f.plate.p.z)
    el.style.setProperty('--l14-near', String(Math.max(0, 1 - d / 260).toFixed(3)))
  }, [slotRect])

  const airborneNow = Object.keys(views).length > 0
  useEffect(() => {
    if (!airborneNow) return
    const scrollEl = scroller.current
    scrollEl?.addEventListener('scroll', requestFlightFrame, { passive: true })
    window.addEventListener('resize', requestFlightFrame)
    return () => {
      scrollEl?.removeEventListener('scroll', requestFlightFrame)
      window.removeEventListener('resize', requestFlightFrame)
    }
  }, [airborneNow])

  const handleRendererLost = useCallback(() => {
    rendererReady.current = false
    cancelTapIntent()
    for (const id of [...flights.keys()]) endOnPage(id)
  }, [cancelTapIntent, endOnPage, flights])

  const onAltitude = useCallback((id: string, hi: boolean) => patchView(id, { atAltitude: hi }), [patchView])

  const counts = useMemo(
    () => ({ queue: board.queue.length, today: board.today.length }),
    [board.queue.length, board.today.length],
  )

  return (
    <div className="l14" ref={scroller}>
      <p className="sr-only" role="status">
        {announcement}
      </p>

      <div className="l14-inner">
        <div className="l14-board" ref={boardEl}>
          {COLS.map((col) => (
            <section className="l14-col" data-col={col.id} key={col.id}>
              <h2 tabIndex={-1}>
                {col.name}
                <span className="l14-count">{board[col.id].length}</span>
              </h2>
              <ul>
                {board[col.id].map((id) => {
                  const card = cards[id]
                  const loc = cardLocations.get(id)
                  const view = views[id]
                  if (!card || !loc) return null
                  return (
                    <li
                      className="l14-slot"
                      key={id}
                      ref={slotRef(id)}
                      data-away={view?.presented === 'scene' && view.atAltitude ? 'true' : undefined}
                      data-deleting={flights.get(id)?.deleting ? '' : undefined}
                    />
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      </div>

      <div style={{ display: 'contents' }}>
        {Object.values(cards).map((card) => {
          const loc = cardLocations.get(card.id)
          if (!loc) return null
          const view = views[card.id]
          return (
            <CardSurface
              key={card.id}
              card={card}
              column={loc.column}
              position={loc.position}
              counts={counts}
              target={cardTarget(card.id)}
              flights={flights}
              isFlying={Boolean(view)}
              isTop={top === card.id}
              dragging={view?.dragging ?? false}
              inScene={view?.inScene ?? false}
              atAltitude={view?.atAltitude ?? false}
              slotRect={slotRect}
              scrollTop={scrollTop}
              onChange={(change) => patch(card.id, change)}
              onGrab={(event) => beginDrag(card.id, event)}
              onDelete={(event) => deleteCard(card.id, event)}
              onMove={(toCol, pos) => moveCard(card.id, toCol, pos)}
              onOpenMove={(request) => openMove(card.id, request)}
              onRegrab={regrab}
              onBringForward={(id) => { touch(id); requestFlightFrame() }}
              onAltitude={onAltitude}
              onLanded={onLanded}
              onCrumpled={onCrumpled}
              onStep={onFlightStep}
              onPresentationChange={onPresentationChange}
              onRefused={endOnPage}
            />
          )
        })}
      </div>

      <div className="l14-overlay">
        <SurfaceCanvas
          softwareRendering="allow"
          id={CANVAS_ID}
          pointerMode="surfaces"
          frameloop="demand"
          fov={FOV}
          lighting={FLIGHT_LIGHTING}
          style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
          onReady={() => {
            rendererReady.current = true
            const tap = pendingTap.current
            pendingTap.current = null
            if (tap) floatCard(tap)
          }}
          onRendererLost={handleRendererLost}
        />
      </div>
    </div>
  )
}
