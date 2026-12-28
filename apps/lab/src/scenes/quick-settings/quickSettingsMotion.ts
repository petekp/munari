// Search sheet motion — the resting edge is a function of the live results.
// Height, scroll and glass curvature use the same position. A new gesture
// takes over the position already on screen, including during a return.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as Press } from 'react'
import { followPress, requestGpuFrame, type FollowedPress } from '@petepetrash/munari/gpu'
import { useReducedMotion } from '../../lib/useReducedMotion'
import type { Setting } from './quickSettingsModel'
import type { Four } from './quickSettingsGlass'

export type ResultKey = Setting | 'empty'

export function sheetLayout(width: number, viewportHeight: number) {
  const landscape = width >= 560 && viewportHeight < 400
  const height = Math.max(landscape ? 290 : 400, viewportHeight)
  const phone = width <= 560 || landscape
  const short = height < 630
  const side = phone ? 12 : 17
  const header = short ? 54 : phone ? 64 : 73
  const foot = short ? 24 : 32
  const gap = phone ? 4 : 5
  const pinHeight = landscape && width < 640 ? 46 : short ? 54 : phone ? 58 : 66
  const resetSpace = short ? 38 : 54
  const reserve = landscape ? 16 : pinHeight + resetSpace + 34
  const room = height - header - foot - reserve
  const row = clamp(Math.floor(room / 4) - gap, 44, phone ? 70 : 74)
  const stride = row + gap
  const sheetWidth = landscape ? clamp(Math.floor(width / 2 + 10), 294, 470) : Math.min(560, width - (phone ? 24 : 54))
  const bodyWidth = sheetWidth - 2 * side
  const left = landscape ? Math.max(12, Math.round((width - sheetWidth * 2) / 2)) : Math.round((width - sheetWidth) / 2)
  const fullHeight = header + stride * 4 + foot
  const spare = height - fullHeight - (landscape ? 0 : pinHeight + resetSpace + 18)
  const top = Math.max(8, Math.round(spare / 2))
  return { width, height, phone, landscape, side, pinHeight, resetSpace, fullHeight, left, top, sheetWidth, bodyWidth, header, row, gap, stride, foot }
}

export type SheetLayout = ReturnType<typeof sheetLayout>

export function clamp(value: number, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value))
}

export function spring(position: number) {
  return { position, velocity: 0 }
}

type Spring = ReturnType<typeof spring>

// Critical damping in closed form. Frame intervals can vary while a page
// prepares its first capture. Restarting an easing curve would lose velocity.
export function approach(motion: Spring, goal: number, rate: number, dt: number, instant: boolean) {
  const distance = motion.position - goal
  const slope = motion.velocity + rate * distance
  const decay = Math.exp(-rate * dt)
  motion.position = goal + (distance + slope * dt) * decay
  motion.velocity = (motion.velocity - rate * slope * dt) * decay
  const atRest = Math.abs(motion.position - goal) < .0003 && Math.abs(motion.velocity) < .012
  if (atRest || instant) {
    motion.position = goal
    motion.velocity = 0
  }
  return motion.position
}

function createSheet() {
  const empty: Four = [0, 0, 0, 0]
  const geometry: SheetGeometry = { body: 0, grip: 0, scroll: 0, progress: 0, phase: 'compact' }
  return {
    aperture: spring(0), rows: spring(4), current: spring(0), focus: spring(0),
    shoulders: spring(0), retained: spring(0), edge: empty,
    pressure: spring(0), bend: spring(0), handX: spring(0), handY: spring(0),
    mouse: { x: 0, y: 0, over: false }, grabbing: false,
    point: .5, geometry, frame: 0, last: 0, request: () => {},
    positions: new Map<ResultKey, { rank: Spring; visibility: Spring }>(),
    box: empty,
    motion: empty,
    hand: empty,
    selectedY: -500,
  }
}

export type Sheet = ReturnType<typeof createSheet>

function rowPosition(id: ResultKey, rank: number, sheet: Sheet, dt: number, reduced: boolean) {
  const isNew = !sheet.positions.has(id)
  if (isNew) {
    const first = sheet.aperture.position === 0
    sheet.positions.set(id, { rank: spring(Math.max(rank, 0) + (first ? 0 : .24)), visibility: spring(first ? 1 : 0) })
  }
  const current = sheet.positions.get(id)
  if (!current) throw new Error(`Missing layout for setting ${id}`)
  const target = rank >= 0 ? rank : current.rank.position
  const place = approach(current.rank, target, 23, dt, reduced)
  const alpha = approach(current.visibility, rank >= 0 ? 1 : 0, rank >= 0 ? 25 : 39, dt, reduced)
  return { place, alpha, pending: place !== target || (rank >= 0 ? alpha !== 1 : alpha !== 0) }
}

function positionRows(
  sheet: Sheet, layers: Map<ResultKey, HTMLElement>, keys: ResultKey[], matches: ResultKey[],
  stride: number, scroll: number, dt: number, reduced: boolean,
) {
  let moving = false
  for (const key of keys) {
    const view = layers.get(key)
    if (!view) continue
    const rank = matches.indexOf(key)
    const { place, alpha, pending } = rowPosition(key, rank, sheet, dt, reduced)
    const y = Math.round(place * stride + scroll)
    const level = rank < 0 ? clamp((alpha - .35) / .65) : clamp((alpha - .16) / .84)
    view.style.transform = `translate3d(0, ${y}px, 0)`
    view.style.opacity = String(level)
    moving ||= pending
  }
  return moving
}

interface SheetGeometry {
  body: number
  grip: number
  scroll: number
  progress: number
  phase: 'held' | 'moving' | 'compact' | 'open'
}

// The page handle and chevron must follow the draw that uses this geometry.
// Advancing them in a separate animation callback can put the handle outside
// the glass while the renderer waits for an earlier frame to finish.
export function showSheet(element: HTMLElement, sheet: Sheet) {
  const { body, grip, scroll, progress, phase } = sheet.geometry
  const [bend, depth, , radius] = sheet.motion
  const [base] = sheet.edge
  const overscan = Math.max(0, base + Math.min(0, bend) - 4) * depth
  element.style.height = `${sheet.box[3]}px`
  element.style.setProperty('--qs-corner', `${radius}px`)
  element.style.setProperty('--qs-rows', `${Math.max(0, body)}px`)
  element.style.setProperty('--qs-page-rows', `${Math.max(0, body + Math.min(0, bend))}px`)
  element.style.setProperty('--qs-reach', `${overscan}px`)
  const clearance = base + Math.min(0, bend)
  element.style.setProperty('--qs-grip', String(grip * clamp((clearance - 6) / 16)))
  element.style.setProperty('--qs-scroll', `${scroll}px`)
  element.style.setProperty('--qs-progress', String(progress))
  element.dataset.bare = String(grip === 0)
  element.dataset.motion = phase
}

function phaseOf(sheet: Sheet, moving: boolean, open: boolean): SheetGeometry['phase'] {
  if (sheet.grabbing) return 'held'
  if (moving) return 'moving'
  return open ? 'open' : 'compact'
}

export function useSearchSheet(layout: SheetLayout, matches: ResultKey[], choice: Setting | null, focused: boolean, glass: boolean) {
  const [sheet] = useState(createSheet)
  const [requested, setOpen] = useState<boolean>()
  const open = requested ?? false
  const [previous, remember] = useState<ResultKey[]>(matches)
  const visible = choice && matches.length > 1 && matches.includes(choice) ? choice : null
  const selected = visible ? matches.indexOf(visible) : -1
  const mounted = useMemo(() => [...new Set([...previous, ...matches])], [previous, matches])
  const layers = useRef(new Map<ResultKey, HTMLElement>())
  const frame = useRef<HTMLDivElement>(null)
  const press = useRef<FollowedPress | null>(null)
  const moved = useRef(false)
  const reduced = useReducedMotion()
  const { left, top, header, foot, row, stride, sheetWidth } = layout
  const leaving = previous.some(key => !matches.includes(key))

  useLayoutEffect(() => {
    if (mounted.length > previous.length) remember(mounted)
    let live = true
    const draw = (now: number) => {
      if (!live) return
      sheet.frame = 0
      const dt = clamp((now - (sheet.last || now)) / 1000, 0, .045)
      sheet.last = now
      let moving = false
      const toward = (motion: Spring, target: number, rate: number) => {
        const result = approach(motion, target, rate, dt, reduced)
        if (result !== target) moving = true
        return result
      }
      const progress = clamp(sheet.grabbing ? sheet.aperture.position : toward(sheet.aperture, open ? 1 : 0, 18))
      const count = toward(sheet.rows, matches.length, 21)
      const kept = toward(sheet.retained, selected >= 0 ? 1 : 0, 24)
      const current = toward(sheet.current, Math.max(0, selected), 24)
      const shift = current * (1 - progress)
      const activeRows = count * progress + kept * (1 - progress)
      const body = stride * activeRows
      const grip = kept + (1 - kept) * progress
      const base = grip * foot
      const bottom = top + header + body + base
      const travel = 4 * progress * (1 - progress)
      const shoulders = toward(sheet.shoulders, progress, 26)
      const lag = (shoulders - progress) * stride * (count - kept)
      const pull = sheet.grabbing ? 12 * travel : 0
      const bend = toward(sheet.bend, clamp(lag + pull, -40, 44), 42)
      const lift = toward(sheet.pressure, sheet.grabbing ? 1 : 0, 24)
      const focus = toward(sheet.focus, focused ? 1 : 0, 21)
      const handX = toward(sheet.handX, sheet.mouse.x, 28)
      const handY = toward(sheet.handY, sheet.mouse.y, 28)
      const radius = Math.min(34, sheetWidth * .08) + (1 - progress) * (1 - kept) * 8
      const total = bottom - top
      const depth = reduced ? 0 : clamp(travel + lift * .18 + Math.abs(sheet.rows.velocity) * .045)
      const scroll = -shift * stride

      sheet.selectedY = selected >= 0 ? top + header + (current - shift) * stride + row / 2 : -500
      sheet.box = [left, top, sheetWidth, total]
      sheet.motion = [bend, depth, sheet.point, radius]
      sheet.edge = [base, row, current - shift, kept]
      sheet.hand = [handX, handY, Number(sheet.mouse.over), focus + lift * .25]
      const animatingRows = positionRows(sheet, layers.current, mounted, matches, stride, scroll, dt, reduced)
      const phase = phaseOf(sheet, moving || animatingRows, open)
      sheet.geometry = { body, grip, scroll, progress, phase }
      if (!glass && frame.current) showSheet(frame.current, sheet)
      if (leaving && !animatingRows) {
        for (const key of previous) if (!matches.includes(key)) sheet.positions.delete(key)
        remember(matches)
      }
      if (moving || animatingRows) sheet.frame = requestAnimationFrame(draw)
      else sheet.last = 0
      requestGpuFrame()
    }
    sheet.request = () => {
      if (sheet.frame || !live) return
      sheet.last = performance.now()
      sheet.frame = requestAnimationFrame(draw)
      requestGpuFrame()
    }
    draw(performance.now())
    return () => {
      live = false
      cancelAnimationFrame(sheet.frame)
      sheet.frame = 0
    }
  }, [open, selected, previous, focused, glass, sheet, reduced, matches, mounted, left, top, header, foot, row, stride, sheetWidth, leaving])

  useEffect(() => {
    function track(event: PointerEvent) {
      if (!event.isTrusted) return
      const { left: x, top: y } = frame.current?.getBoundingClientRect() ?? { left, top }
      const within = event.clientX > x - 75 && event.clientX < x + sheetWidth + 75
        && event.clientY > y - 75 && event.clientY < y + sheet.box[3] + 75
      if (!within && !sheet.mouse.over) return
      sheet.mouse = { x: event.clientX, y: event.clientY, over: within }
      sheet.request()
    }
    window.addEventListener('pointermove', track, true)
    return () => window.removeEventListener('pointermove', track, true)
  }, [left, top, sheetWidth, sheet])

  function toggle() {
    if (sheet.grabbing) press.current?.cancel()
    sheet.point = .91
    setOpen(current => !current)
  }

  function begin(event: Press) {
    if (press.current || !event.isPrimary || event.button !== 0) return
    const wasOpen = open
    const origin = sheet.aperture.position
    const travel = Math.max(1, selected >= 0 ? (matches.length - 1) * stride : matches.length * stride + foot)
    const startY = event.clientY
    let last = event.timeStamp
    let speed = 0
    moved.current = false
    sheet.point = clamp((event.clientX - left) / sheetWidth)
    sheet.grabbing = true
    sheet.request()
    const gesture = followPress(event.nativeEvent, {
      move(point) {
        const dy = point.clientY - startY
        if (!moved.current && Math.abs(dy) < 4) return
        moved.current = true
        const next = clamp(origin + dy / travel)
        const dt = Math.max(8, point.timeStamp - last)
        speed = clamp((next - sheet.aperture.position) * 1000 / dt, -4, 4)
        last = point.timeStamp
        sheet.point = clamp((point.clientX - left) / sheetWidth)
        sheet.aperture.position = next
        sheet.aperture.velocity = 0
        sheet.request()
      },
      end(release) {
        press.current = null
        if (!release) moved.current = true
        sheet.grabbing = false
        const recent = release && release.timeStamp - last < 65
        sheet.aperture.velocity = recent ? speed : 0
        const next = sheet.aperture.position + sheet.aperture.velocity * .045 > .5
        setOpen(release && moved.current ? next : wasOpen)
        sheet.request()
      },
    })
    press.current = gesture
    gesture.capture(event.currentTarget)
  }

  useEffect(() => () => { press.current?.cancel() }, [])
  return {
    frame, layers, sheet, open, setOpen, toggle, mounted, visible, moved, begin,
    cancel: () => press.current?.cancel(),
  }
}
