// Widget gestures — a relayed press starts in the source tree, but its
// remaining samples are on the page. Anchor the preview to the original
// page contact. Integrate deltas so changing precision cannot jump the thumb.

import { useEffect, useRef, useState, type PointerEvent as Press, type RefObject } from 'react'
import { followPress, requestGpuFrame, type FollowedPress } from '@petepetrash/munari/gpu'
import { useReducedMotion } from '../../lib/useReducedMotion'
import { approach, clamp, spring, type SheetLayout } from './quickSettingsMotion'
import { smooth, type Point } from './quickSettingsPinLaw'
import type { Four } from './quickSettingsGlass'
import type { Preferences } from './quickSettingsModel'

type Wallpaper = Preferences['wallpaper']
type Change = (patch: Partial<Preferences>) => void
type Level = 'volume' | 'alerts' | 'balance' | 'brightness' | 'warmth' | 'blur'
type Preview = Point & ({ kind: 'brightness'; original: number; value: number; zoom: number } | { kind: 'photo' })

function framing() {
  return { tide: { x: .5, y: 1 }, peak: { x: .5, y: .57 }, coast: { x: .5, y: .6 } }
}

interface Adjustment {
  press: FollowedPress | null
  preview: Preview | null
  start: Point
  positions: Record<Wallpaper, Point>
  reveal: ReturnType<typeof spring>
}

export function useAdjustment(layout: SheetLayout, frame: RefObject<HTMLDivElement | null>) {
  const [state] = useState<Adjustment>(() => ({
    press: null, preview: null, start: { x: 0, y: 0 }, positions: framing(), reveal: spring(0),
  }))
  const guide = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  const { width, height, left, top, header, sheetWidth } = layout

  useEffect(() => {
    const remember = (event: PointerEvent) => {
      if (!event.isTrusted || !event.isPrimary) return
      state.start = { x: event.clientX, y: event.clientY }
    }
    window.addEventListener('pointerdown', remember, true)
    return () => {
      state.press?.cancel()
      window.removeEventListener('pointerdown', remember, true)
    }
  }, [state])

  function start(event: Press, preview: Preview | null, move: (dx: number, dy: number) => void, undo: () => void) {
    const start = state.start
    const panel = frame.current?.getBoundingClientRect()
    if (!panel?.width) return
    const scale = panel.width / sheetWidth
    if (preview) {
      preview.x = left + (start.x - panel.x) / scale
      preview.y = top + (start.y - panel.y) / scale
    }
    state.preview = preview
    const gesture = followPress(event.nativeEvent, {
      move(point) {
        move((point.clientX - start.x) / scale, (point.clientY - start.y) / scale)
        requestGpuFrame()
      },
      end(up) {
        if (!up) undo()
        state.press = null
        requestGpuFrame()
      },
    })
    state.press = gesture
    gesture.capture(event.currentTarget)
    requestGpuFrame()
  }

  function adjust(event: Press<HTMLLabelElement>, id: Level, prefs: Preferences, update: Change) {
    if (!event.isPrimary || event.button !== 0 || state.press) return
    event.preventDefault()
    // The relay moves native ranges on touch even after preventDefault (#139).
    // The label takes the custom drag and the range keeps keyboard focus.
    const input = event.currentTarget.control
    if (!(input instanceof HTMLInputElement)) return
    const track = event.currentTarget.getBoundingClientRect()
    if (!track.width) return
    input.focus({ preventScroll: true })
    const volume = id === 'volume'
    let muted = volume && prefs.mute
    const value = muted ? 0 : prefs[id]
    const at = event.clientX - track.left
    const underThumb = Math.abs(at - value / 100 * track.width) < 10
    const initial = underThumb ? value : clamp(at / track.width) * 100
    const preview: Preview | null = id === 'brightness'
      ? { kind: 'brightness', x: 0, y: 0, original: value, value: initial, zoom: 0 } : null
    let level = initial
    let previous = 0
    const change = (dx: number, dy: number) => {
      const zoom = preview ? smooth(8, 88, -dy) : 0
      const before = level
      level = clamp(level + (dx - previous) * 100 / (track.width * (1 + 5 * zoom)), 0, 100)
      previous = dx
      if (preview) {
        preview.value = level
        preview.zoom = zoom
        preview.x += (level - before) * track.width / 100
      }
      if (volume) {
        const distance = level / 100 * track.width
        // Separate the catch and release distances so a hand at the stop
        // can tremble without switching mute on and off.
        muted = distance <= (muted ? 13 : 5)
        const resistance = 1 - smooth(5, 20, distance)
        const held = level + (10 - distance) * resistance * 100 / track.width
        update({ mute: muted, volume: muted ? prefs.volume : Math.max(1, Math.round(held)) })
      } else update({ [id]: Math.round(level) })
    }
    const undo = () => update(volume ? { volume: prefs.volume, mute: prefs.mute } : { [id]: prefs[id] })
    start(event, preview, change, undo)
    if (!underThumb) change(0, 0)
  }

  function reframe(event: Press, photo: Wallpaper, current: Wallpaper, update: Change) {
    if (!event.isPrimary || event.button !== 0 || state.press) return
    event.preventDefault()
    const before = state.positions[photo]
    update({ wallpaper: photo })
    start(event, { kind: 'photo', x: 0, y: 0 }, (dx, dy) => {
      state.positions[photo] = { x: clamp(before.x - dx / 120), y: clamp(before.y - dy / 105) }
    }, () => {
      state.positions[photo] = before
      update({ wallpaper: current })
    })
  }

  function sample(dtMs: number, aspect: number, photo: Wallpaper) {
    const cropWidth = Math.min(1, width / (height * aspect)) / 1.32
    const cropHeight = Math.min(1, height * aspect / width) / 1.32
    const offset = state.positions[photo]
    const crop: Four = [cropWidth, cropHeight, offset.x * (1 - cropWidth), offset.y * (1 - cropHeight)]
    const item = state.preview
    const target = state.press && item ? 1 : 0
    const amount = approach(state.reveal, target, target ? 29 : 36, dtMs / 1000, reduced)
    if (amount !== target) requestGpuFrame()
    const empty: Four = [0, 0, 0, 0]
    const el = guide.current
    if (!item || !el || !amount) {
      if (el) el.style.opacity = '0'
      return { crop, lens: empty, detail: empty, fine: empty }
    }
    const light = item.kind === 'brightness'
    const zoom = light ? item.zoom : 0
    const w = Math.min(width - 28, light ? 206 : 244)
    const h = light ? 90 : clamp(w / aspect, 94, 162)
    const x = clamp(item.x, w / 2 + 8, width - w / 2 - 8)
    const above = item.y - h / 2 - (light ? 29 : 34) - zoom * 12
    const below = item.y < top + header + h + 22
    const y = clamp(below ? item.y + h / 2 + 29 : above, h / 2 + 6, height - h / 2 - 6)
    el.style.width = `${w}px`
    el.style.height = `${h}px`
    el.style.transform = `translate3d(${x - w / 2}px,${y - h / 2}px,0) scale(${.82 + .18 * amount})`
    el.style.opacity = String(amount)
    el.dataset.kind = item.kind
    if (light && el.firstElementChild && el.lastElementChild) {
      el.firstElementChild.textContent = `${item.original}%`
      el.lastElementChild.textContent = `${Math.round(item.value)}%`
    }
    const lens: Four = [x, y, w, h]
    const detail: Four = light ? [1, amount, item.original, item.value] : [2, amount, 0, 0]
    const fine: Four = [zoom, 0, 0, 0]
    return { crop, lens, detail, fine }
  }

  function reset() {
    state.press?.cancel()
    state.positions = framing()
    state.preview = null
    requestGpuFrame()
  }
  return { guide, state, adjust, reframe, sample, reset }
}

export type AdjustmentControls = ReturnType<typeof useAdjustment>
