// The flight scene — the page has a third dimension, on `@petepetrash/munari/gpu`.
//
// The DOM owns the task board. The renderer handles lift and landing once
// ready, while the page slot keeps the card's space.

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
import { COLS, SEED, START, type Card, type CardBodyProps, type ColId } from './FlightCardBody'
import { CANVAS_ID, CardSurface, FLIGHT_LIGHTING } from './FlightCardSurface'
import {
  FOV,
  LIFT_Z,
  createCrumpleFlight,
  createHeldFlight,
  crumpleInFlight,
  regrabFlight,
  sampleRelease,
  type Flight,
  type PressSample,
} from './flightDriver'
import {
  attachFlightGestures, capturePointer, dropHand, floatFlight, hasDragged, takeHand, type PendingTap,
} from './flightGestures'
import { findDropTarget, placeCarried, startPlainCarry, type Carry } from './flightCarry'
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
  const [flyingId, setFlyingId] = useState<string | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [view, setView] = useState<SurfacePresentation>('page')
  const [presented, setPresented] = useState<SurfacePresentation>('page')
  const [atAltitude, setAtAltitude] = useState(false)

  const glHolds = presented === 'scene'
  const ending = useRef(false)
  const pendingDelete = useRef<string | null>(null)
  const pendingMove = useRef<{ id: string; column: ColId; position: number } | null>(null)
  const moveFocus = useRef<{ id: string } | null>(null)
  const focusedDelete = useRef<string | null>(null)
  const deleteFocus = useRef<DeleteFocus | null>(null)
  const pendingMoveOpen = useRef<{ open: () => void; cancel: () => void } | null>(null)

  const requestLift = useCallback((inScene: boolean) => {
    setView(inScene ? 'scene' : 'page')
    requestGpuFrame(CANVAS_ID)
  }, [])

  const flight = useRef<Flight | null>(null)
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

  // The gesture listeners outlive a render, so they read the hold from a ref
  // that the layout effect below sets before it applies a waiting drop. A
  // render's closure would still say the scene does not hold the card, and
  // the drop would wait for a hold that has already arrived.
  const sceneHolds = useRef(false)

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
      moveTo(drop.col, drop.index, f.id)
    },
    [snapshot, moveTo],
  )

  const mountedBoard = useCallback(() => {
    const board = boardEl.current
    if (!board) throw new Error('Flight: a card was pressed with no board mounted')
    return board
  }, [])

  // The trusted press a relayed press follows: the gate cancels the trusted
  // one at the canvas, and the relay carries its own event time.
  const trustedPress = useRef<(PressSample & { readonly pointerId: number }) | null>(null)
  const pressOf = useCallback((pointerId: number): PressSample | null => {
    const press = trustedPress.current
    return press && press.pointerId === pointerId ? press : null
  }, [])

  const toLiftPlane = useCallback((anchor: Vec3) => {
    const viewport = getCanvasViewport(CANVAS_ID)
    if (viewport) carryToPlane(anchor, viewport.cameraZ, LIFT_Z)
  }, [])

  const lift = useCallback((next: Flight) => {
    flight.current = next
    ending.current = false
    setAtAltitude(false)
    setDraggingId(next.mode === 'held' ? next.id : null)
    requestLift(true)
    setFlyingId(next.id)
  }, [requestLift])

  const floatCard = useCallback((tap: PendingTap) => {
    if (!supported) return
    if (!rendererReady.current) {
      pendingTap.current = tap
      return
    }
    const rect = slotRect(tap.id)
    const viewport = getCanvasViewport(CANVAS_ID)
    if (!rect || !viewport || flight.current || carry.current) return
    const next = createHeldFlight(tap.id, rect, rect.left + tap.x, rect.top + tap.y, performance.now(), viewport)
    floatFlight(next, toLiftPlane, scrollTop())
    lift(next)
  }, [supported, slotRect, toLiftPlane, scrollTop, lift])

  const carryPlainly = useCallback(
    (id: string, e: React.PointerEvent<HTMLDivElement>) => startPlainCarry({
      id, event: e, carry, finishCarry, board: mountedBoard(), place: placeCarriedCard, step: carryStep, onTap: floatCard,
    }),
    [carryStep, placeCarriedCard, floatCard, mountedBoard],
  )

  const beginDrag = useCallback(
    (id: string, e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || closestFrom(e.target, '[data-nodrag]')) return
      if (flight.current || carry.current) return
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
    [lift, canAnimate, carryPlainly, mountedBoard],
  )


  const commitDelete = useCallback((id: string) => {
    deleteFocus.current = focusAfterDelete(id, focusedDelete, boardRef.current)
    const title = cardsRef.current[id]?.title
    if (title) setAnnouncement(`${title} deleted.`)
    setCards((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    setBoard((prev) => ({
      queue: prev.queue.filter((x) => x !== id),
      today: prev.today.filter((x) => x !== id),
    }))
    pendingDelete.current = null
    pendingMove.current = null
    pendingMoveOpen.current?.cancel()
    pendingMoveOpen.current = null
    ending.current = false
    setDraggingId(null)
    setFlyingId(null)
    setAtAltitude(false)
    setView('page')
    setPresented('page')
    document.querySelectorAll<HTMLElement>('.l14-slot').forEach((el) => {
      el.style.removeProperty('--l14-near')
    })
  }, [])

  const deleteCard = useCallback(
    (id: string, e?: React.PointerEvent<HTMLButtonElement>) => {
      if (ending.current || carry.current) return
      const viewport = getCanvasViewport(CANVAS_ID)
      if (!canAnimate() || !viewport) {
        if (e) e.preventDefault()
        rememberFocusedDelete(focusedDelete, id, e)
        snapshot()
        commitDelete(id)
        return
      }
      const cardEl = e ? closestFrom(e.target, '.l14-card') : null
      const f = flight.current
      if (f) {
        if (f.id !== id || f.mode === 'crumple') return
        // A second finger's press, or the click that follows it, must not
        // crumple the card out of the hand that holds it.
        if (f.pointerId !== null && f.pointerId !== e?.pointerId) return
        if (e && cardEl) takeHand(f, e.pointerId, mountedBoard())
        rememberFocusedDelete(focusedDelete, id, e)
        crumpleInFlight(f, e, cardEl, viewport, e ? pressOf(e.pointerId) : null)
        requestGpuFrame(CANVAS_ID)
        return
      }
      const el = slots.current.get(id)?.querySelector<HTMLElement>('.l14-card')
      if (!el) return
      const r = el.getBoundingClientRect()
      if (e) e.preventDefault()
      const next = createCrumpleFlight(id, r, e, viewport)
      if (e) takeHand(next, e.pointerId, mountedBoard())
      rememberFocusedDelete(focusedDelete, id, e)
      flight.current = next
      ending.current = false
      setAtAltitude(false)
      requestLift(true)
      setFlyingId(id)
    },
    [requestLift, canAnimate, snapshot, commitDelete, mountedBoard, pressOf],
  )

  const regrab = useCallback((localX: number, localY: number, pointerId: number) => {
    const f = flight.current
    const viewport = getCanvasViewport(CANVAS_ID)
    if (!f || !viewport || f.mode === 'crumple' || ending.current) return
    if (f.pointerId !== null && f.pointerId !== pointerId) return
    takeHand(f, pointerId, mountedBoard())
    regrabFlight(f, localX, localY, viewport, pressOf(pointerId))
    setDraggingId(f.id)
    requestGpuFrame(CANVAS_ID)
  }, [mountedBoard, pressOf])

  const onFloat = useCallback(() => {
    setDraggingId(null)
  }, [])

  useEffect(() => {
    const board = boardEl.current
    if (!board) return
    const onReleaseSample = (event: PointerEvent) => {
      if (!event.isTrusted) return
      const f = flight.current
      const viewport = getCanvasViewport(CANVAS_ID)
      if (!f || !viewport || event.pointerId !== f.pointerId) return
      if (f.mode !== 'held' && !(f.mode === 'crumple' && f.crumpleHeld)) return
      sampleRelease(f, event, viewport)
      if (event.type === 'pointerup') f.handVel.copy(f.releaseVel)
      requestGpuFrame(CANVAS_ID)
    }
    const onPress = (event: PointerEvent) => {
      if (event.isTrusted) trustedPress.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp }
    }
    const onPressEnd = (event: PointerEvent) => {
      if (event.isTrusted && trustedPress.current?.pointerId === event.pointerId) trustedPress.current = null
    }
    window.addEventListener('pointerdown', onPress, true)
    // The gate stops a release it claims at document capture.
    window.addEventListener('pointerup', onPressEnd, true)
    window.addEventListener('pointercancel', onPressEnd, true)
    // A cancel carries no position (Chrome reports 0, 0), so it is no sample.
    window.addEventListener('pointermove', onReleaseSample, true)
    window.addEventListener('pointerup', onReleaseSample, true)

    const detach = attachFlightGestures({
      flight,
      dropTarget,
      sceneHolds: () => sceneHolds.current,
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
  }, [dropTarget, moveTo, snapshot, scrollTop, toLiftPlane, onFloat, cancelTapIntent])

  useLayoutEffect(() => {
    sceneHolds.current = glHolds
    if (!glHolds) return
    const f = flight.current
    if (!f) return
    if (f.pendingDrop) {
      applyPendingDrop(f)
      return
    }
    if (f.mode !== 'held' || !hasDragged(f)) return
    const target = dropTarget(f.px, f.py, f.id)
    if (target) {
      snapshot()
      moveTo(target.col, target.index, f.id)
    }
  }, [glHolds, dropTarget, snapshot, moveTo, applyPendingDrop])

  const onLanded = useCallback(() => {
    if (ending.current) return
    ending.current = true
    requestLift(false)
  }, [requestLift])

  const onCrumpled = useCallback(() => {
    const f = flight.current
    if (!f || ending.current) return
    ending.current = true
    snapshot()
    pendingDelete.current = f.id
    requestLift(false)
  }, [requestLift, snapshot])

  const applyMove = useCallback(
    (id: string, column: ColId, position: number) => {
      const current = boardRef.current
      const from = current.queue.includes(id) ? 'queue' : 'today'
      const index = Math.max(0, Math.min(position, current[column].length - (from === column ? 1 : 0)))
      if (from === column && current[from].indexOf(id) === index) return
      snapshot()
      moveFocus.current = { id }
      moveTo(column, index, id)
      const card = cards[id]
      const destination = COLS.find((item) => item.id === column)
      if (card && destination) {
        setAnnouncement(`${card.title} moved to ${destination.name}, position ${index + 1}.`)
      }
    },
    [cards, moveTo, snapshot],
  )

  useLayoutEffect(() => {
    focusMovedCard(moveFocus, slots.current)
  }, [board])

  useLayoutEffect(() => {
    const focus = deleteFocus.current
    deleteFocus.current = null
    if (focus) restoreDeleteFocus(focus, slots.current, boardEl.current)
  }, [board])

  const releaseFlight = useCallback(() => {
    ending.current = false
    const f = flight.current
    flight.current = null
    const board = boardEl.current
    if (f && board) dropHand(f, board)
    const id = pendingDelete.current
    if (id) {
      commitDelete(id)
      return
    }
    if (f?.pendingDrop) applyPendingDrop(f)
    setDraggingId(null)
    setFlyingId(null)
    setAtAltitude(false)
    setView('page')
    setPresented('page')
    document.querySelectorAll<HTMLElement>('.l14-slot').forEach((el) => {
      el.style.removeProperty('--l14-near')
    })
    const move = pendingMove.current
    pendingMove.current = null
    if (move) applyMove(move.id, move.column, move.position)
  }, [applyMove, commitDelete, applyPendingDrop])

  const onPresentationChange = useCallback((next: SurfacePresentation) => {
    setPresented(next)
  }, [])

  useLayoutEffect(() => {
    if (ending.current && view === 'page' && presented === 'page') {
      releaseFlight()
    }
  }, [flyingId, view, presented, releaseFlight])

  useLayoutEffect(() => {
    if (flyingId === null && pendingDelete.current === null && !ending.current) {
      const f = flight.current
      const board = boardEl.current
      if (f && board) dropHand(f, board)
      flight.current = null
    }
  }, [flyingId])

  useLayoutEffect(() => {
    if (flyingId !== null) return
    const request = pendingMoveOpen.current
    pendingMoveOpen.current = null
    request?.open()
  }, [flyingId])

  const openMove: CardBodyProps['onOpenMove'] = (request) => {
    const f = flight.current
    if (!f) return 'open'
    if (f.mode === 'crumple' || pendingDelete.current) return 'blocked'
    pendingMoveOpen.current?.cancel()
    pendingMoveOpen.current = request
    f.mode = 'home'
    dropHand(f, mountedBoard())
    ending.current = true
    requestLift(false)
    return 'deferred'
  }

  const moveCard = (id: string, column: ColId, position: number) => {
    finishCarry.current?.()
    const f = flight.current
    if (f) {
      if (f.mode === 'crumple' || pendingDelete.current) return
      pendingMove.current = { id, column, position }
      f.pendingDrop = null
      f.mode = 'home'
      dropHand(f, mountedBoard())
      ending.current = true
      requestLift(false)
      return
    }
    applyMove(id, column, position)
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

  useEffect(() => {
    if (!flyingId) return
    const scrollEl = scroller.current
    scrollEl?.addEventListener('scroll', requestFlightFrame, { passive: true })
    window.addEventListener('resize', requestFlightFrame)
    return () => {
      scrollEl?.removeEventListener('scroll', requestFlightFrame)
      window.removeEventListener('resize', requestFlightFrame)
    }
  }, [flyingId])

  const handleRendererLost = useCallback(() => {
    rendererReady.current = false
    cancelTapIntent()
    const activeFlight = flight.current
    if (activeFlight?.mode === 'crumple' && !pendingDelete.current) {
      snapshot()
      pendingDelete.current = activeFlight.id
    }
    releaseFlight()
  }, [cancelTapIntent, releaseFlight, snapshot])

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
                  if (!card || !loc) return null
                  return (
                    <li
                      className="l14-slot"
                      key={id}
                      ref={slotRef(id)}
                      data-away={flyingId === id && glHolds && atAltitude ? 'true' : undefined}
                      data-deleting={pendingDelete.current === id ? '' : undefined}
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
          const isFlying = flyingId === card.id
          return (
            <CardSurface
              key={card.id}
              card={card}
              column={loc.column}
              position={loc.position}
              counts={counts}
              target={cardTarget(card.id)}
              flight={flight}
              isFlying={isFlying}
              dragging={draggingId === card.id}
              inScene={isFlying && view === 'scene'}
              atAltitude={atAltitude}
              slotRect={slotRect}
              scrollTop={scrollTop}
              onChange={(change) => patch(card.id, change)}
              onGrab={(event) => beginDrag(card.id, event)}
              onDelete={(event) => deleteCard(card.id, event)}
              onMove={(toCol, pos) => moveCard(card.id, toCol, pos)}
              onOpenMove={openMove}
              onRegrab={regrab}
              onAltitude={setAtAltitude}
              onLanded={onLanded}
              onCrumpled={onCrumpled}
              onStep={onFlightStep}
              onPresentationChange={onPresentationChange}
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
