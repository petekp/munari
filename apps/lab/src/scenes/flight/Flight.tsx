// The flight scene — the page has a third dimension, on `@petepetrash/munari/gpu`.
//
// An ordinary scrollable HTML board of task cards. Press a card and it lifts
// off the page as a GPU Surface running rigid-body physics, casting a cast
// shadow back down onto the document, while keeping the page slot at full height.
// Drop or tap again and it settles back to pixel-identical page DOM at 0 idle fps.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  SurfaceCanvas,
  createPageTarget,
  requestGpuFrame,
  supportsCapture,
  type PageTarget,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import { closestFrom } from '../../lib/dom'
import { COLS, SEED, START, type Card, type CardBodyProps, type ColId } from './FlightCardBody'
import { CANVAS_ID, CardSurface, FLIGHT_LIGHTING } from './FlightCardSurface'
import { densitySupply } from './flightDensityLaw'
import {
  FLAT,
  FOV,
  LIFT_Z,
  crumpleInFlight,
  resetReleaseSample,
  sampleRelease,
  type Flight,
} from './flightDriver'
import { attachFlightGestures } from './flightGestures'
import { Vec3, cameraDistance, carryToPlane, planeScale } from './flightMath'
import { makePlate } from './flightPhysicsLaw'
import './flight.css'

const MOTION_QUERY = '(prefers-reduced-motion: reduce)'
const reducedMotion = () => window.matchMedia(MOTION_QUERY).matches
const reducedMotionOnServer = () => true
function subscribeMotion(listener: () => void) {
  const media = window.matchMedia(MOTION_QUERY)
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}

interface Carry {
  id: string
  x: number
  y: number
  tx: number
  ty: number
  el: HTMLElement | null
}

const _pressWorld = new Vec3()

function captureRects(root: HTMLElement) {
  const out = new Map<Element, DOMRect>()
  root.querySelectorAll('.l14-slot').forEach((el) => out.set(el, el.getBoundingClientRect()))
  return out
}

function playFlip(root: HTMLElement, before: Map<Element, DOMRect>) {
  root.querySelectorAll('.l14-slot').forEach((el) => {
    const b = before.get(el)
    if (!b) return
    const a = el.getBoundingClientRect()
    const dx = b.left - a.left
    const dy = b.top - a.top
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return
    el.animate(
      [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
      { duration: 230, easing: 'cubic-bezier(.22,.61,.36,1)' },
    )
  })
}

const canvasDpr = () => Math.min(2, Math.max(1, window.devicePixelRatio))

export function FlightApp() {
  const reduced = useSyncExternalStore(subscribeMotion, reducedMotion, reducedMotionOnServer)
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
  const physicalMotion = supported && !reduced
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
  const pendingMoveOpen = useRef<{ open: () => void; cancel: () => void } | null>(null)

  const requestLift = useCallback((inScene: boolean) => {
    setView(inScene ? 'scene' : 'page')
    requestGpuFrame(CANVAS_ID)
  }, [])

  const density = densitySupply(
    atAltitude,
    canvasDpr(),
    cameraDistance(window.innerHeight, FOV),
    LIFT_Z,
  )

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
  useLayoutEffect(() => {
    boardRef.current = board
  }, [board])

  const dropTarget = useCallback(
    (x: number, y: number, id: string): { col: ColId; index: number } | null => {
      for (const { id: col } of COLS) {
        const list = boardRef.current[col]
        const ul = boardEl.current?.querySelector(`[data-col="${col}"] ul`)
        if (!ul) continue
        const r = ul.getBoundingClientRect()
        if (x < r.left - 24 || x > r.right + 24) continue
        let index = list.length
        for (let i = 0; i < list.length; i++) {
          const sr = slotRect(list[i])
          if (sr && y < sr.top + sr.height / 2) {
            index = i
            break
          }
        }
        const from = list.indexOf(id)
        if (from >= 0 && index > from) index--
        return { col, index }
      }
      return null
    },
    [slotRect],
  )

  const ownedDropTarget = useCallback(
    (x: number, y: number, id: string) => {
      if (!glHolds) return null
      return dropTarget(x, y, id)
    },
    [dropTarget, glHolds],
  )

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
    if (!reduced && boardEl.current) pending.current = captureRects(boardEl.current)
  }, [reduced])

  const carry = useRef<Carry | null>(null)
  const finishCarry = useRef<(() => void) | null>(null)
  useEffect(() => () => finishCarry.current?.(), [])

  const placeCarried = useCallback(() => {
    const c = carry.current
    if (!c) return
    const el = slots.current.get(c.id)?.querySelector<HTMLElement>('.l14-card')
    if (!el) return
    if (el !== c.el) {
      c.el?.classList.remove('l14-carrying')
      c.el?.style.removeProperty('transform')
      el.classList.add('l14-carrying')
      c.el = el
      c.tx = 0
      c.ty = 0
    }
    const at = el.getBoundingClientRect()
    c.tx += c.x - at.left
    c.ty += c.y - at.top
    el.style.transform = `translate(${c.tx}px, ${c.ty}px)`
  }, [])

  useLayoutEffect(() => {
    if (!reduced && pending.current && boardEl.current) playFlip(boardEl.current, pending.current)
    pending.current = null
    placeCarried()
  }, [board, placeCarried, reduced])

  const carryStep = useCallback(
    (x: number, y: number, id: string) => {
      const to = dropTarget(x, y, id)
      if (!to) return
      snapshot()
      moveTo(to.col, to.index, id)
    },
    [dropTarget, snapshot, moveTo],
  )

  const carryPlainly = useCallback(
    (id: string, e: React.PointerEvent<HTMLDivElement>) => {
      const card = e.currentTarget
      const rect = card.getBoundingClientRect()
      const grabX = e.clientX - rect.left
      const grabY = e.clientY - rect.top
      let raf = 0
      e.preventDefault()
      card.classList.add('l14-carrying')
      carry.current = { id, x: rect.left, y: rect.top, tx: 0, ty: 0, el: card }

      const frame = () => {
        placeCarried()
        raf = requestAnimationFrame(frame)
      }
      raf = requestAnimationFrame(frame)

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return
        const c = carry.current
        if (!c) return
        c.x = ev.clientX - grabX
        c.y = ev.clientY - grabY
        carryStep(ev.clientX, ev.clientY, id)
      }
      const finish = () => {
        if (finishCarry.current !== finish) return
        finishCarry.current = null
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onDone)
        window.removeEventListener('pointercancel', onDone)
        cancelAnimationFrame(raf)
        const el = carry.current?.el
        carry.current = null
        el?.classList.remove('l14-carrying')
        el?.style.removeProperty('transform')
      }
      const onDone = (ev: PointerEvent) => {
        if (ev.pointerId === e.pointerId) finish()
      }
      finishCarry.current = finish
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onDone)
      window.addEventListener('pointercancel', onDone)
    },
    [carryStep, placeCarried],
  )

  const beginDrag = useCallback(
    (id: string, e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || closestFrom(e.target, '[data-nodrag]')) return
      if (flight.current || carry.current) return
      if (!physicalMotion) return carryPlainly(id, e)
      const el = e.currentTarget.getBoundingClientRect()
      e.preventDefault()

      const plate = makePlate(el.width, el.height)
      plate.p.set(
        el.left + el.width / 2 - window.innerWidth / 2,
        window.innerHeight / 2 - (el.top + el.height / 2),
        0,
      )
      flight.current = {
        id,
        w: el.width,
        h: el.height,
        hold: new Vec3(
          e.clientX - (el.left + el.width / 2),
          el.top + el.height / 2 - e.clientY,
          0,
        ),
        plate,
        mode: 'held',
        crumpleT: 0,
        crumpleHeld: false,
        tossed: false,
        spin: new Vec3(),
        anchor: new Vec3(),
        anchorScroll: 0,
        downAt: performance.now(),
        downX: e.clientX,
        downY: e.clientY,
        floated: false,
        hiDensity: false,
        px: e.clientX,
        py: e.clientY,
        handVel: new Vec3(),
        prevTarget: new Vec3(),
        handSeeded: false,
        releaseVel: new Vec3(),
        releaseX: e.clientX,
        releaseY: e.clientY,
        releaseAt: e.timeStamp,
        releaseSeeded: false,
        lift: 0,
        done: false,
      }
      ending.current = false
      setAtAltitude(false)
      setDraggingId(id)
      requestLift(true)
      setFlyingId(id)
    },
    [requestLift, physicalMotion, carryPlainly],
  )

  const commitDelete = useCallback((id: string) => {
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
      if (ending.current) return
      if (!physicalMotion) {
        if (e) e.preventDefault()
        snapshot()
        commitDelete(id)
        return
      }
      const cardEl = e ? closestFrom(e.target, '.l14-card') : null
      const f = flight.current
      if (f) {
        if (f.id !== id || f.mode === 'crumple') return
        crumpleInFlight(f, e, cardEl, cameraDistance(window.innerHeight, FOV))
        requestGpuFrame(CANVAS_ID)
        return
      }
      const el = slots.current.get(id)?.querySelector<HTMLElement>('.l14-card')
      if (!el) return
      const r = el.getBoundingClientRect()
      if (e) e.preventDefault()
      const held = !!e
      const plate = makePlate(r.width, r.height)
      plate.p.set(
        r.left + r.width / 2 - window.innerWidth / 2,
        window.innerHeight / 2 - (r.top + r.height / 2),
        0,
      )
      flight.current = {
        id,
        w: r.width,
        h: r.height,
        hold: e
          ? new Vec3(e.clientX - (r.left + r.width / 2), r.top + r.height / 2 - e.clientY, 0)
          : new Vec3(),
        plate,
        mode: 'crumple',
        crumpleT: 0,
        crumpleHeld: held,
        tossed: false,
        spin: held
          ? new Vec3()
          : new Vec3(
              (Math.random() - 0.5) * 2.0,
              (Math.random() - 0.5) * 2.0,
              (Math.random() - 0.5) * 5.0,
            ),
        anchor: new Vec3(),
        anchorScroll: 0,
        downAt: performance.now(),
        downX: e ? e.clientX : 0,
        downY: e ? e.clientY : 0,
        floated: false,
        hiDensity: false,
        px: e ? e.clientX : 0,
        py: e ? e.clientY : 0,
        handVel: new Vec3(),
        prevTarget: new Vec3(),
        handSeeded: false,
        releaseVel: new Vec3(),
        releaseX: e ? e.clientX : 0,
        releaseY: e ? e.clientY : 0,
        releaseAt: e ? e.timeStamp : performance.now(),
        releaseSeeded: false,
        lift: 0,
        done: false,
      }
      ending.current = false
      setAtAltitude(false)
      requestLift(true)
      setFlyingId(id)
    },
    [requestLift, physicalMotion, snapshot, commitDelete],
  )

  const regrab = useCallback((localX: number, localY: number) => {
    const f = flight.current
    if (!f || f.mode === 'crumple') return
    f.hold.set(localX, localY, 0)
    f.mode = 'held'
    f.lift = Math.max(f.lift, 0.35)
    f.done = false
    f.handSeeded = false
    f.handVel.set(0, 0, 0)
    _pressWorld.copy(f.hold).applyQuaternion(f.plate.q).add(f.plate.p)
    const m = planeScale(cameraDistance(window.innerHeight, FOV), _pressWorld.z)
    f.px = window.innerWidth / 2 + _pressWorld.x * m
    f.py = window.innerHeight / 2 - _pressWorld.y * m
    resetReleaseSample(f, f.px, f.py, performance.now())
    f.downAt = performance.now()
    f.downX = f.px
    f.downY = f.py
    setDraggingId(f.id)
    requestGpuFrame(CANVAS_ID)
  }, [])

  const onFloat = useCallback(() => {
    setDraggingId(null)
  }, [])

  const toLiftPlane = useCallback(
    (a: Vec3) => carryToPlane(a, cameraDistance(window.innerHeight, FOV), LIFT_Z),
    [],
  )

  useEffect(() => {
    const onReleaseSample = (event: PointerEvent) => {
      if (!event.isTrusted) return
      const f = flight.current
      if (!f || (f.mode !== 'held' && !(f.mode === 'crumple' && f.crumpleHeld))) return
      sampleRelease(f, event, cameraDistance(window.innerHeight, FOV))
      if (event.type !== 'pointermove') f.handVel.copy(f.releaseVel)
      requestGpuFrame(CANVAS_ID)
    }
    window.addEventListener('pointermove', onReleaseSample, true)
    window.addEventListener('pointerup', onReleaseSample, true)
    window.addEventListener('pointercancel', onReleaseSample, true)

    const detach = attachFlightGestures({
      flight,
      dropTarget: ownedDropTarget,
      moveTo,
      snapshot,
      scrollTop,
      toLiftPlane,
      onFloat,
    })
    return () => {
      window.removeEventListener('pointermove', onReleaseSample, true)
      window.removeEventListener('pointerup', onReleaseSample, true)
      window.removeEventListener('pointercancel', onReleaseSample, true)
      detach()
    }
  }, [ownedDropTarget, moveTo, snapshot, scrollTop, toLiftPlane, onFloat])

  useLayoutEffect(() => {
    if (!glHolds) return
    const f = flight.current
    if (!f || f.mode !== 'held') return
    const target = dropTarget(f.px, f.py, f.id)
    if (target) {
      snapshot()
      moveTo(target.col, target.index, f.id)
    }
  }, [glHolds, dropTarget, snapshot, moveTo])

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
    const focus = moveFocus.current
    if (!focus) return
    queueMicrotask(() => {
      if (moveFocus.current !== focus) return
      const slot = slots.current.get(focus.id)
      const control = slot?.querySelector<HTMLElement>('.l14-move summary')
      control?.focus({ preventScroll: true })
      Promise.allSettled((slot?.getAnimations() ?? []).map((animation) => animation.finished)).then(() => {
        if (moveFocus.current !== focus) return
        if (control === document.activeElement) {
          control?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
        }
        moveFocus.current = null
      })
    })
  }, [board])

  const releaseFlight = useCallback(() => {
    if (!ending.current) return
    const id = pendingDelete.current
    if (id) {
      commitDelete(id)
      return
    }
    ending.current = false
    flight.current = null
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
  }, [applyMove, commitDelete])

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
      flight.current = null
    }
  }, [flyingId])

  useLayoutEffect(() => {
    if (!reduced) return
    pending.current = null
    boardEl.current?.querySelectorAll('.l14-slot').forEach((element) => {
      element.getAnimations().forEach((animation) => animation.cancel())
    })
    const f = flight.current
    if (!f) return
    if (f.mode === 'crumple') pendingDelete.current = f.id
    ending.current = true
    const rect = slotRect(f.id)
    if (rect) {
      f.plate.p.set(
        rect.left + rect.width / 2 - window.innerWidth / 2,
        window.innerHeight / 2 - rect.top - rect.height / 2,
        0,
      )
    }
    f.plate.q.copy(FLAT)
    f.plate.v.set(0, 0, 0)
    f.plate.w.set(0, 0, 0)
    f.mode = 'home'
    f.done = true
    setAtAltitude(false)
    requestLift(false)
  }, [reduced, requestLift, slotRect])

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
      f.mode = 'home'
      ending.current = true
      requestLift(false)
      return
    }
    applyMove(id, column, position)
  }

  useEffect(() => {
    if (!flyingId) return
    let raf = 0
    const tick = () => {
      const f = flight.current
      if (f) {
        const r = slotRect(f.id)
        const el = slots.current.get(f.id)
        if (r && el) {
          if (f.mode === 'crumple') {
            el.style.removeProperty('--l14-near')
          } else {
            const d = Math.hypot(
              f.plate.p.x - (r.left + r.width / 2 - window.innerWidth / 2),
              f.plate.p.y - (window.innerHeight / 2 - (r.top + r.height / 2)),
              f.plate.p.z,
            )
            el.style.setProperty('--l14-near', String(Math.max(0, 1 - d / 260).toFixed(3)))
          }
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [flyingId, slotRect])

  const handleRendererLost = useCallback(() => {
    const deleteId = pendingDelete.current
    if (deleteId) {
      commitDelete(deleteId)
      return
    }
    ending.current = false
    flight.current = null
    setDraggingId(null)
    setFlyingId(null)
    setAtAltitude(false)
    setView('page')
    setPresented('page')
    pendingMove.current = null
    pendingMoveOpen.current?.cancel()
    pendingMoveOpen.current = null
  }, [commitDelete])

  const counts = useMemo(
    () => ({ queue: board.queue.length, today: board.today.length }),
    [board.queue.length, board.today.length],
  )

  return (
    <div className="l14" ref={scroller} data-reduced-motion={reduced}>
      <p className="sr-only" role="status">
        {announcement}
      </p>

      <div className="l14-inner">
        <div className="l14-board" ref={boardEl}>
          {COLS.map((col) => (
            <section className="l14-col" data-col={col.id} key={col.id}>
              <h2>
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
              reduced={reduced}
              isFlying={isFlying}
              dragging={draggingId === card.id}
              inScene={isFlying && view === 'scene'}
              density={density}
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
              onPresentationChange={onPresentationChange}
            />
          )
        })}
      </div>

      <div className="l14-overlay">
        <SurfaceCanvas
          id={CANVAS_ID}
          pointerMode="surfaces"
          frameloop="demand"
          fov={FOV}
          lighting={FLIGHT_LIGHTING}
          style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
          onRendererLost={handleRendererLost}
        />
      </div>
    </div>
  )
}
