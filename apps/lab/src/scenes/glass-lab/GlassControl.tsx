// Live glass control — HTML owns input and value while the two GPU passes share a pose.
import './glassControl.css'
import {
  useState,
  useId,
  type ReactNode,
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointer,
  type KeyboardEvent as ReactKey,
} from 'react'
import { followPress, type FollowedPress, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { ControlPasses, controlView } from './GlassControlPasses'
import { initial, type Response, type Kind } from './glassControlMotion'

export function GlassControl({
  symbols,
  label,
  canvasId,
  kind,
  reverse = false,
  start = initial(kind, reverse),
  labels = ['Day', 'Week', 'Month'],
}: {
  kind: Kind
  reverse?: boolean
  start?: number
  labels?: string[]
  symbols?: readonly ReactNode[]
  label?: string
  canvasId?: string
}) {
  const uid = useId()
  const [view] = useState(() => controlView(canvasId ?? uid, kind, start))
  const [m] = useState<{
    state: Response
    grip: FollowedPress | null
    held: boolean
    epoch: number
    atX: number
    atY: number
  }>(() => ({
    state: view.model,
    grip: null,
    held: false,
    epoch: 0,
    atX: 0,
    atY: 0,
  }))
  const [states, setStates] = useState(['loading', 'loading'])
  const ready = states.every((s) => s === 'ready')
  const failed = states.includes('unavailable')
  function status(i: number, s: SurfaceStatus) {
    const state = s.presentation === 'scene' ? 'ready' : s.supported ? 'loading' : 'unavailable'
    setStates((prev) => (prev[i] === state ? prev : prev.map((v, j) => (j === i ? state : v))))
  }
  const [value, update] = useState(start)
  const holder = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = holder.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      el.style.setProperty('--mag', String(entry.contentRect.width / (kind === 'switch' ? 150 : 356)))
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      m.grip?.cancel()
    }
  }, [kind, m])
  function press(e: ReactPointer<HTMLDivElement>) {
    if (!ready || e.button !== 0 || !e.isPrimary || m.grip) return
    const node = e.currentTarget
    const r = node.getBoundingClientRect(),
      ratio = (kind === 'switch' ? 150 : 356) / r.width
    const x = (e.clientX - r.left - r.width / 2) * ratio,
      y = (e.clientY - r.top - r.height / 2) * ratio
    const limits = kind === 'switch' ? 44 : 164
    if (Math.abs(x) > limits || Math.abs(y) > 36) return
    e.preventDefault()
    node.focus({ preventScroll: true })
    m.held = true
    const send = (p: PointerEvent | null, phase: number) => {
      const cx = p ? (p.clientX - r.left - r.width / 2) * ratio : m.atX,
        cy = p ? (p.clientY - r.top - r.height / 2) * ratio : m.atY
      m.atX = cx
      m.atY = cy
      m.epoch = performance.now()
      m.state.input([m.epoch, cx, cy, phase, p?.timeStamp])
      update(m.state.value)
      view.invalidate()
    }
    send(e.nativeEvent, 0)
    m.grip = followPress(e.nativeEvent, {
      move: (p) => send(p, 1),
      end: (p) => {
        m.grip = null
        m.held = false
        send(p, p ? 3 : 4)
      },
    })
    m.grip.capture(node)
  }
  function keyboard(e: ReactKey<HTMLDivElement>) {
    if (e.key === 'Escape' && m.grip) {
      e.preventDefault()
      e.stopPropagation()
      m.grip.cancel()
      return
    }
    if (m.held) return
    const dir =
      e.key === 'ArrowRight' || e.key === 'ArrowUp'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
          ? -1
          : 0
    const flip = kind === 'switch' && [' ', 'Enter'].includes(e.key)
    if (!dir && !flip) return
    e.preventDefault()
    e.stopPropagation()
    const next = flip
      ? 1 - value
      : Math.max(0, Math.min(1, value + dir * (kind === 'slider' ? 0.05 : kind === 'switch' ? 1 : 0.5)))
    m.epoch = performance.now()
    m.state.value = next
    m.state.track.aim(m.epoch, next, 22, 21)
    m.state.position.aim(
      m.epoch,
      (2 * next - 1) * (kind === 'slider' ? 129.5 : kind === 'switch' ? 11 : 100),
      25,
      21,
    )
    update(next)
    view.invalidate()
  }
  return (
    <div ref={holder} className="glc" data-kind={kind} data-ready={ready}>
      <div className="glc-draw" style={{ visibility: ready ? 'visible' : 'hidden' }}>
        <ControlPasses view={view} kind={kind} labels={symbols ?? labels} status={status} />
      </div>
      {!ready && (
        <span className="glc-wait">
          {!navigator.gpu
            ? 'This study requires WebGPU.'
            : failed
              ? 'Glass unavailable in this browser.'
              : 'Preparing WebGPU…'}
        </span>
      )}
      <div
        tabIndex={ready ? 0 : -1}
        className="glc-input"
        onPointerDown={press}
        onKeyDown={keyboard}
        aria-label={label ?? (kind === 'slider' ? 'Level' : kind === 'switch' ? 'Switch' : 'Date range')}
        {...(kind === 'switch'
          ? { role: 'switch', 'aria-checked': Boolean(value) }
          : {
              role: 'slider',
              'aria-valuemin': 0,
              'aria-valuemax': kind === 'slider' ? 100 : 2,
              'aria-valuenow': Math.round(value * (kind === 'slider' ? 100 : 2)),
              'aria-valuetext':
                kind === 'slider' ? Math.round(value * 100) + '%' : labels[Math.round(2 * value)],
            })}
      />
    </div>
  )
}
