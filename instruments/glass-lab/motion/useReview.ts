// Playback clock — the playhead follows recorded time, including distinct inputs at the same timestamp.
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { Kind } from '../../../apps/lab/src/scenes/glass-lab/glassControlMotion'
import { clamp, entry, films, kinds, type Method, type Film } from './recordings'
function eventPhase(film: Film, ms: number, f: number, release: number) {
  const interrupted = film.method === 'grab'
  const firstMove = film.inputs.find((e) => e[3] === 1)?.[0] ?? Infinity
  const phase =
    film.grab !== undefined && f === film.grab - 1
      ? 'Before re-press'
      : film.grab !== undefined && f === film.grab
        ? 'Re-press'
        : ms < 0
          ? 'Ready'
          : ms >= release
            ? 'Release'
            : film.grab !== undefined && f > film.grab
              ? 'Held'
              : interrupted && ms >= entry(film.inputs, film.inputs.length - 3)[0]
                ? 'Returning'
                : ms >= firstMove
                  ? 'Drag'
                  : ms >= 200
                    ? 'Hold'
                    : 'Press'
  return phase
}
export function useReview() {
  const [kind, changeKind] = useState<Kind>('segments')
  const [trial, setTrial] = useState('repress-segments-tap-210-0')
  const [before, previous] = useState(false)
  const [mode, setMode] = useState(1)
  const [blind, hideLabels] = useState<number | null>(null)
  const hidden = blind !== null
  function testEyes() {
    if (hidden) {
      hideLabels(null)
      return
    }
    previous(false)
    const source = Math.random() < 0.5 ? 0 : 1
    hideLabels(source)
    setMode(source)
  }
  const [zoom, magnify] = useState(false)
  const [pointer, showPointer] = useState(false)
  const [playing, play] = useState(!matchMedia('(prefers-reduced-motion:reduce)').matches)
  const [rate, speed] = useState(0.5)
  const [frame, jump] = useState(0)
  const [playbackId, restart] = useState(0)
  const info = useRef<HTMLDialogElement>(null)
  const live = mode === 3
  const selected = films[trial]?.[kind]
  if (!selected) throw Error('Unknown gesture')
  const film = selected
  const { method, grab, timing } = film
  const interrupted = method === 'grab'
  const directions = Object.keys(films).filter((n) => films[n]?.[kind]?.method === method)
  const source = !interrupted && before ? 2 : 1
  const key = source === 2 ? 'old' : 'revised'
  const last = film.time.length - 1
  const f = Math.min(frame, last),
    ms = entry(film.time, f)
  const scores = film.scores[key].slice(0, last + 1)
  const peak = scores.slice(0, last).reduce((j, x, i) => (x > entry(scores, j) ? i : j), 0)
  const flip = () => {
    if (interrupted) {
      swap()
      return
    }
    previous(!before)
    if (mode === 0) select(1)
  }
  const release = entry(film.inputs, film.inputs.length - 1)[0]
  const phase = eventPhase(film, ms, f, release)
  const shortName = { segments: 'Segments', switch: 'Switch', slider: 'Slider' }
  const pos = (t: number) =>
    (100 * (t - entry(film.time, 0))) / (entry(film.time, last) - entry(film.time, 0))
  function seek(i: number) {
    play(false)
    jump(clamp(i, 0, last))
  }
  function start() {
    if (f >= last) jump(0)
    play(!playing)
  }
  function select(n: number) {
    if (n === 3) {
      play(false)
      previous(false)
    }
    if (n > 1) hideLabels(null)
    setMode(n)
  }
  function swap() {
    select(mode === 0 ? 1 : 0)
  }
  function pick(k: Kind, dir: string, next: Method = method) {
    const requested = k !== 'segments' ? 'grab' : next
    const fallback = Object.keys(films).find((id) => films[id]?.[k]?.method === requested)
    const key = films[dir]?.[k]?.method === requested ? dir : fallback
    if (!key) return
    changeKind(k)
    setTrial(key)
    if (k !== kind || requested !== method) previous(false)
    if (requested !== method) {
      speed(0.5)
      if (!live) select(1)
      hideLabels(null)
    }
    jump(0)
    restart((v) => v + 1)
    if (!live) play(!matchMedia('(prefers-reduced-motion: reduce)').matches)
  }
  const playFrom = useEffectEvent(() => f)
  useEffect(() => {
    if (live || !playing) return
    let pending = 0,
      start = 0,
      cursor = playFrom(),
      base = entry(film.time, cursor)
    const pauseClock = () => {
      if (document.hidden) {
        start = 0
        base = entry(film.time, cursor)
        cancelAnimationFrame(pending)
      } else if (playing) {
        pending = requestAnimationFrame(advance)
      }
    }
    const advance = (t: number) => {
      if (!start) start = t
      const time = base + (t - start) * rate
      while (cursor < last && entry(film.time, cursor + 1) <= time) cursor++
      jump(cursor)
      if (cursor === last) play(false)
      else pending = requestAnimationFrame(advance)
    }
    pending = requestAnimationFrame(advance)
    document.addEventListener('visibilitychange', pauseClock)
    return () => {
      cancelAnimationFrame(pending)
      document.removeEventListener('visibilitychange', pauseClock)
    }
  }, [film, live, playing, rate, playbackId, last])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.target instanceof HTMLSelectElement &&
        [' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
      )
        return
      if (info.current?.open || e.altKey || e.metaKey || e.ctrlKey || e.defaultPrevented) return
      const k = e.key.toLowerCase()
      if (k === 'escape' && live) {
        select(1)
        return
      }
      if (k === 'b' && !live) {
        testEyes()
        return
      }
      if (k === 'l' && !hidden) {
        select(live ? 1 : 3)
        return
      }
      if (['1', '2', '3'].includes(k)) {
        pick(entry(kinds, Number(k) - 1), trial)
        return
      }
      if (!live) replayKey(e, k)
    }
    function replayKey(e: KeyboardEvent, k: string) {
      if (k === ' ') {
        e.preventDefault()
        swap()
      }
      if (k === 'arrowleft' || k === 'arrowright') {
        e.preventDefault()
        seek(f + (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 5 : 1))
      }
      if (k === 'home') seek(0)
      if (k === 'end') seek(last)
      viewKey(k)
    }
    function viewKey(k: string) {
      if (k === 'v' && !hidden) flip()
      if (k === 'f') pick('segments', '', interrupted ? 'press' : 'grab')
      if (k === 'j') seek(interrupted ? (grab ?? 1) - 1 : entry(timing, 1)[1])
      if (k === 'p') start()
      if (k === 'd' && !hidden) select(mode === 2 ? 1 : 2)
      if (k === 'z') magnify(!zoom)
      if (k === 't') showPointer(!pointer)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const trackStyle = {
    position: 'relative' as const,
    '--current': pos(ms) + '%',
    '--start': pos(0) + '%',
    '--release': pos(release) + '%',
  }
  const label = hidden
    ? mode === blind
      ? 'A'
      : 'B'
    : [
        interrupted ? 'Munari · Before' : 'iOS 27.2 Simulator',
        before ? 'Munari · Before' : 'Munari · After',
        interrupted ? '4× difference' : '4× error · ' + (before ? 'Before' : 'After'),
        'Munari · Live · After',
      ][mode]
  return {
    kind,
    trial,
    before,
    previous,
    mode,
    blind,
    hidden,
    testEyes,
    zoom,
    magnify,
    pointer,
    showPointer,
    playing,
    play,
    rate,
    speed,
    info,
    live,
    film,
    method,
    interrupted,
    directions,
    source,
    last,
    f,
    ms,
    scores,
    peak,
    release,
    phase,
    shortName,
    pos,
    seek,
    start,
    select,
    swap,
    pick,
    trackStyle,
    label,
  }
}
