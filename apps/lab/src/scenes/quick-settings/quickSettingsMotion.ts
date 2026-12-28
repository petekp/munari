// The search panel can open under a held pointer. Measure the pull in
// screen pixels because the control moves with it. Each widget still reads
// its own client coordinates, including when projected into the pin.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { followPress, type FollowedPress } from '@petepetrash/munari/gpu'
import { useReducedMotion } from '../../lib/useReducedMotion'
import { groupFor, type Section, type Setting } from './quickSettingsModel'

const clamp = (value: number) => Math.min(1, Math.max(0, value))

export function useSettingsPanel() {
  const panel = useRef<HTMLDivElement>(null)
  const [section, setSection] = useState<Section | null>(null)
  const [open, setOpen] = useState(false)
  const [held, setHeld] = useState<Setting | null>(null)
  const reduced = useReducedMotion()
  const motion = useRef({ position: 0, speed: 0, frame: 0, pending: false })
  const press = useRef<FollowedPress | null>(null)
  const pulled = useRef(false)

  const place = useCallback((position: number) => {
    motion.current.position = clamp(position)
    if (!motion.current.pending) panel.current?.style.setProperty('--reveal', String(motion.current.position))
  }, [])

  // The first coalesced move can cross the whole panel. Until the new
  // destinations commit, moving the old ones could hide even the held row.
  useLayoutEffect(() => {
    motion.current.pending = false
    place(motion.current.position)
  }, [section, held, place])

  const settle = useCallback((target: 0 | 1) => {
    const state = motion.current
    cancelAnimationFrame(state.frame)
    setOpen(target === 1)
    let last = performance.now()
    const advance = (now: number) => {
      const dt = Math.min(.04, Math.max(0, (now - last) / 1000))
      last = now
      const delta = state.position - target
      const rate = 21
      const decay = Math.exp(-rate * dt)
      const slope = state.speed + rate * delta
      place(target + (delta + slope * dt) * decay)
      state.speed = (state.speed - rate * slope * dt) * decay
      if (reduced || Math.abs(state.position - target) < .001) {
        place(target)
        state.speed = 0
        state.frame = 0
        setHeld(null)
        if (target === 0) setSection(null)
      } else state.frame = requestAnimationFrame(advance)
    }
    state.frame = requestAnimationFrame(advance)
  }, [place, reduced])

  const close = useCallback(() => {
    press.current?.cancel()
    settle(0)
  }, [settle])

  const show = (id: Setting, fromPointer = false) => {
    if (fromPointer && pulled.current) return
    setSection(groupFor(id))
    settle(1)
  }

  const grab = (event: ReactPointerEvent, id: Setting, onCancel?: () => void) => {
    if (event.button !== 0 || !event.isPrimary || press.current) return
    const state = motion.current
    cancelAnimationFrame(state.frame)
    pulled.current = false
    const origin = state.position
    const travel = panel.current && parseFloat(getComputedStyle(panel.current).getPropertyValue('--qs-more'))
    if (!travel) return
    const startY = event.screenY
    const initial = open ? 1 : 0
    let pulling = false
    let last = event.timeStamp
    const gesture = followPress(event.nativeEvent, {
      move(move) {
        const dy = move.screenY - startY
        if (!pulling) {
          if (Math.abs(dy) < 7 || (origin === 0 && dy < 0) || (origin === 1 && dy > 0)) return
          pulling = true
          pulled.current = true
          state.pending = held !== id || !section
          setHeld(id)
          if (!section) setSection(groupFor(id))
        }
        const position = clamp(origin + dy / travel)
        const dt = Math.max(8, move.timeStamp - last)
        state.speed = Math.max(-5, Math.min(5, (position - state.position) * 1000 / dt))
        last = move.timeStamp
        place(position)
      },
      end(release) {
        press.current = null
        if (!release) onCancel?.()
        const to = state.position + state.speed * .035 >= .5 ? 1 : 0
        if (pulling || (origin > 0 && origin < 1)) settle(release ? to : initial)
      },
    })
    press.current = gesture
    gesture.capture(event.currentTarget)
  }

  useEffect(() => () => {
    press.current?.cancel()
    cancelAnimationFrame(motion.current.frame)
  }, [])

  return { panel, section, open, held, show, close, grab, cancel: () => press.current?.cancel() }
}

export type PanelGesture = ReturnType<typeof useSettingsPanel>['grab']
