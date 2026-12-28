// Floating control — one extra view of the original widget. The icon travels
// through the panel alone so overlapping rows never share a hit target.
// The pin and its optical boundary use the same frame of the gesture.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent as Press, type RefObject } from 'react'
import { followPress, requestGpuFrame, type FollowedPress } from '@petepetrash/munari/gpu'
import { useReducedMotion } from '../../lib/useReducedMotion'
import type { Setting } from './quickSettingsModel'
import type { Four } from './quickSettingsGlass'
import { approach, clamp, spring, type ResultKey, type Sheet, type SheetLayout } from './quickSettingsMotion'
import { distanceToSheet, pinDestination, smooth, type Point } from './quickSettingsPinLaw'

type ElementRef = RefObject<HTMLElement | null>

interface Floating {
  box: Four
  x: ReturnType<typeof spring>
  y: ReturnType<typeof spring>
  lift: ReturnType<typeof spring>
  width: number
  home: Point
  goal: Point | 'center' | null
  hand: Point | null
  setting: Setting | null
  moved: boolean
  press: FollowedPress | null
  wake: () => void
}

function newPin(): Floating {
  return {
    box: [0, 0, 0, 0], x: spring(0), y: spring(0), lift: spring(0), width: 0,
    home: { x: 0, y: 0 }, goal: null, hand: null, setting: null,
    moved: false, press: null, wake: () => {},
  }
}

function targetOf(pin: Floating, layout: SheetLayout) {
  if (pin.hand) return pin.hand
  if (!pin.goal) return pin.home
  const { width, pinHeight, top, fullHeight } = layout
  const center = layout.landscape
    ? { x: layout.left + layout.sheetWidth + 30 + pinHeight / 2, y: layout.height / 2 }
    : { x: (width - pin.width + pinHeight) / 2, y: top + fullHeight + pinHeight / 2 + 24 }
  const goal = pin.goal === 'center' ? center : pin.goal
  return pinDestination(goal, pin.width, layout)
}

export function useWidgetPin(layout: SheetLayout, sheet: Sheet, frame: ElementRef, board: ElementRef,
  layers: RefObject<Map<ResultKey, HTMLElement>>, glass: boolean) {
  const [pin] = useState(newPin)
  const [id, setId] = useState<Setting | null>(null)
  const holder = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  const { top, left, width, height, pinHeight, fullHeight, resetSpace } = layout

  const reset = useCallback(() => {
    pin.press?.cancel()
    pin.hand = pin.goal = null
    pin.setting = null
    pin.box = [0, 0, 0, 0]
    pin.lift = spring(0)
    setId(null)
    requestGpuFrame()
  }, [pin])

  function homeOf(key: Setting): Point {
    const row = layers.current.get(key)
    const icon = board.current?.querySelector<HTMLElement>(`[data-munari-anchor="${key}"] .qs-tile`)
    if (!row || !icon || !frame.current || !row.offsetHeight) return pin.home
    const r = row.getBoundingClientRect()
    const panel = frame.current.getBoundingClientRect()
    const scale = r.width / layout.bodyWidth
    const bounds = icon.getBoundingClientRect()
    const source = icon.closest('.qs-row')?.getBoundingClientRect()
    if (!source || !scale) return pin.home
    return {
      x: left + (r.x - panel.x) / scale + bounds.x - source.x + bounds.width / 2,
      y: top + (r.y - panel.y) / scale + bounds.y - source.y + bounds.height / 2,
    }
  }

  useLayoutEffect(() => {
    const el = holder.current
    const slot = viewport.current
    const widget = board.current?.querySelector<HTMLElement>(`[data-munari-anchor="${id}-widget"]`)
    if (!el || !slot || !widget || !id || !glass) return
    let raf = 0
    let last = 0
    const tick = (now: number) => {
      raf = 0
      const dt = clamp((now - (last || now)) / 1000, 0, .05)
      last = now
      const returning = !pin.goal && !pin.hand
      const point = targetOf(pin, layout)
      const direct = reduced || Boolean(pin.hand)
      const x = approach(pin.x, point.x, 24, dt, direct)
      const y = approach(pin.y, point.y, 24, dt, direct)
      const lift = clamp(approach(pin.lift, returning ? 0 : 1, 20, dt, reduced))
      const radius = pinHeight / 2
      const handle = clamp(x, radius + 4, width - radius - 4)
      const centerY = clamp(y, radius + 4, height - radius - 4)
      const desired = pinDestination({ x: handle, y: centerY }, pin.width, layout)
      const horizontal = !layout.landscape && (centerY > top + fullHeight || centerY < top)
      const reach = horizontal ? Math.abs(desired.y - centerY) : Math.hypot(desired.x - handle, desired.y - centerY)
      const expand = 1 - smooth(0, pinHeight * .86, reach)
      const position = handle + (desired.x - handle) * expand
      const px = Math.round(position - radius)
      const py = Math.round(centerY - radius)
      const size = pinHeight * (.8 + .2 * expand) * lift
      const spread = smooth(0, .66, expand) * smooth(.15, .7, lift)
      const span = size + (pin.width - size) * spread
      const opacity = smooth(.66, .97, expand) * smooth(.7, .98, lift)
      pin.box = [px + radius + (span - size) / 2, py + radius, span, size]
      el.style.transform = `translate3d(${px - left}px, ${py - top}px, 0)`
      el.style.setProperty('--qs-spread', String(opacity))
      el.style.opacity = String(lift)
      el.dataset.extended = String(opacity > .95)
      el.dataset.dragging = String(Boolean(pin.hand))
      el.dataset.returning = String(returning)
      const settled = x === point.x && y === point.y && lift === (returning ? 0 : 1)
      if (returning && settled) {
        pin.setting = null
        pin.box = [0, 0, 0, 0]
        setId(null)
      }
      if (!settled) raf = requestAnimationFrame(tick)
      requestGpuFrame()
    }
    const wake = () => {
      if (raf) return
      last = performance.now()
      raf = requestAnimationFrame(tick)
      requestGpuFrame()
    }
    const measure = () => {
      slot.style.width = `${widget.offsetWidth}px`
      slot.style.height = `${widget.offsetHeight}px`
      pin.width = el.offsetWidth
      wake()
    }
    pin.wake = wake
    const observer = new ResizeObserver(measure)
    observer.observe(widget)
    measure()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
      pin.wake = () => {}
    }
  }, [board, glass, height, id, layout, left, pin, pinHeight, reduced, top, width, fullHeight])

  useEffect(() => () => pin.press?.cancel(), [pin])
  useEffect(() => {
    if (!glass && id) reset()
  }, [glass, id, reset])

  function release() {
    if (pin.setting && layers.current.has(pin.setting)) pin.home = homeOf(pin.setting)
    else pin.home = { x: left + layout.sheetWidth / 2, y: top + sheet.box[3] - pinHeight / 2 }
    pin.goal = null
    pin.wake()
  }

  function pick(key: Setting) {
    if (pin.setting !== key) {
      pin.home = homeOf(key)
      pin.x = spring(pin.home.x)
      pin.y = spring(pin.home.y)
      pin.lift = spring(0)
      pin.setting = key
      setId(key)
    }
  }

  function toggle(key: Setting) {
    if (pin.setting === key && pin.goal) return release()
    pick(key)
    pin.goal = 'center'
    pin.wake()
  }

  function begin(event: Press, key: Setting, floating = false) {
    if (!glass || !event.isPrimary || event.button !== 0 || pin.press) return
    const button = event.currentTarget
    const from = floating ? { x: pin.x.position, y: pin.y.position } : homeOf(key)
    const initial = pin.goal
    const prior = pin.setting
    const scale = (frame.current?.getBoundingClientRect().width || layout.sheetWidth) / layout.sheetWidth
    const { screenX, screenY } = event
    pin.moved = false
    const gesture = followPress(event.nativeEvent, {
      move(point) {
        const dx = (point.screenX - screenX) / scale
        const dy = (point.screenY - screenY) / scale
        if (!pin.moved && Math.hypot(dx, dy) < 5) return
        if (!pin.moved) pick(key)
        pin.moved = true
        pin.hand = { x: from.x + dx, y: from.y + dy }
        pin.wake()
      },
      end(up) {
        pin.press = null
        if (!up) pin.moved = true
        const hand = pin.hand
        if (!hand) return
        pin.hand = null
        if (!up) {
          if (prior) pick(prior)
          pin.goal = initial
        } else if (distanceToSheet(hand, layout, sheet.box[3]) < (floating ? pinHeight * .28 : 0)) {
          release()
        } else {
          pin.goal = { x: hand.x, y: clamp(hand.y, 0, height - resetSpace) }
        }
        pin.wake()
      },
    })
    pin.press = gesture
    gesture.capture(button)
  }

  function click(event: MouseEvent, action: () => void) {
    if (event.detail === 0 || !pin.moved) action()
  }

  return { id, holder, viewport, pin, reset, release, toggle, begin, click }
}

export type WidgetPin = ReturnType<typeof useWidgetPin>
