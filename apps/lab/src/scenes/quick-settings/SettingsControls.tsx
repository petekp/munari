// Quick settings controls — one native input for each continuous value.
// A relayed drag uses the input's client coordinates even when its row
// has moved to the compact panel.

import { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react'
import { followPress, type FollowedPress } from '@petepetrash/munari/gpu'
import { Icon } from './SettingsIcon'
import { accents, clock, groupFor, labels, pictures, type Preferences, type Setting } from './quickSettingsModel'

type Level = 'volume' | 'alerts' | 'balance' | 'brightness' | 'warmth' | 'blur'

interface RowProps {
  id: Setting
  preferences: Preferences
  seconds: number
  update: (patch: Partial<Preferences>) => void
  open: () => void
  select: () => void
  kept: boolean
  interactive: boolean
}

function LevelControl({ id, preferences, update }: Omit<RowProps, 'id'> & { id: Level }) {
  const press = useRef<FollowedPress | null>(null)
  useEffect(() => () => { press.current?.cancel() }, [])
  const value = preferences[id]
  const balance = id === 'balance'
  const offset = Math.abs(value - 50) * 2
  const channel = value > 50 ? 'R' : 'L'
  const readout = balance ? offset === 0 ? 'C' : channel + offset : `${value}%`
  const adjust = (n: number) => update({ [id]: Math.max(0, Math.min(100, Math.round(n))) })
  const move = (event: PointerEvent<HTMLInputElement>) => {
    if (!press.current || !(event.buttons & 1)) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width) adjust((event.clientX - rect.left) / rect.width * 100)
  }
  const level: CSSProperties & { '--level': string } = { '--level': `${value}%` }
  return <div className="qs-level" data-level={id}>
    <div className="qs-range">
      <input type="range" min="0" max="100" step="1" value={value} aria-label={labels[id]}
        aria-valuetext={readout} onChange={event => adjust(event.currentTarget.valueAsNumber)}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary) return
          event.preventDefault()
          event.currentTarget.focus({ preventScroll: true })
          const gesture = followPress(event.nativeEvent, {
            end(release) {
              press.current = null
              if (!release) adjust(value)
            },
          })
          press.current = gesture
          gesture.capture(event.currentTarget)
          move(event)
        }}
        onPointerCancel={() => press.current?.cancel()} onPointerMove={move} />
      <div className="qs-track" style={level}>
        <span /><i />
      </div>
    </div>
    <span className="qs-value">{readout}</span>
  </div>
}

function Timer({ preferences: { focus }, seconds, update }: RowProps) {
  const running = focus.end !== null
  const label = running ? 'Pause focus' : focus.paused === null ? 'Start focus' : 'Resume focus'
  const fraction = seconds / (focus.minutes * 60)
  const toggle = () => {
    const end = running ? null : Date.now() + seconds * 1000
    update({ focus: { minutes: focus.minutes, end, paused: running ? seconds : null } })
  }
  return <div className="qs-timer">
    <svg viewBox="0 0 28 28" fill="none" strokeWidth="2.75" aria-hidden>
      <circle cx="14" cy="14" r="11" stroke="currentColor" opacity=".18" />
      <circle cx="14" cy="14" r="11" stroke="var(--qs-tint)" strokeLinecap="round"
        pathLength="1" strokeDasharray={`${fraction} 1`} transform="rotate(-90 14 14)" />
    </svg>
    <span role="timer">{clock(seconds)}</span>
    <button className="qs-play" type="button" aria-label={label} onClick={toggle}>
      <Icon name={running ? 'pause' : 'play'} />
    </button>
  </div>
}

function Widget(props: RowProps) {
  const { id, preferences, update } = props
  const { focus, theme, tint, wallpaper } = preferences
  switch (id) {
    case 'volume': case 'alerts': case 'brightness': case 'balance': case 'warmth': case 'blur':
      return <LevelControl {...props} id={id} />
    case 'mute': case 'quiet': case 'dim': case 'solid': case 'contrast':
      return <button className="qs-toggle" type="button" role="switch" aria-label={labels[id]}
        aria-checked={preferences[id]} onClick={() => update({ [id]: !preferences[id] })}><span /></button>
    case 'focus':
      return <Timer {...props} />
    case 'duration':
      return <div className="qs-choices" role="group" aria-label="Focus duration">
        {[15, 25, 45, 60].map(minutes => <button key={minutes} type="button" aria-pressed={focus.minutes === minutes}
          aria-label={`${minutes} minutes`} onClick={() => update({ focus: { minutes, end: null, paused: null } })}>
          {minutes}
        </button>)}
      </div>
    case 'theme':
      return <div className="qs-choices" role="group" aria-label="Panel appearance">
        {(['Light', 'Dark'] as const).map(mode => <button key={mode} type="button" aria-pressed={theme === mode}
          onClick={() => update({ theme: mode })}>{mode}</button>)}
      </div>
    case 'tint':
      return <div className="qs-colors" role="group" aria-label="Accent color">
        {(['blue', 'mint', 'gold', 'rose', 'violet'] as const).map(color => <button key={color} type="button"
          aria-label={color} style={{ color: accents[color] }} aria-pressed={color === tint}
          onClick={() => update({ tint: color })}><span /></button>)}
      </div>
    case 'wallpaper':
      return <div className="qs-swatches" role="group" aria-label="Wallpaper">
        {(['tide', 'peak', 'coast'] as const).map(key => <button key={key} type="button" aria-label={pictures[key].name}
          aria-pressed={wallpaper === key} onClick={() => update({ wallpaper: key })}>
          <img src={pictures[key].thumbnail} alt="" draggable="false" />
          {wallpaper === key && <span><Icon name="check" /></span>}
        </button>)}
      </div>
  }
}

function subtitle({ id, preferences: p }: RowProps) {
  if (id === 'volume' && p.mute) return 'Muted'
  if (id === 'focus' && p.focus.end !== null) return 'In progress'
  if (id === 'focus') return p.focus.paused !== null ? 'Paused' : 'Do not disturb'
  if (id === 'wallpaper') return pictures[p.wallpaper].name
  if (id === 'duration') return 'Minutes'
  if (id === 'dim' || id === 'quiet') return 'During focus'
  return groupFor(id)
}

export function SettingRow(props: RowProps) {
  const { id, preferences: p, kept, interactive } = props
  const muted = id === 'volume' && (p.volume === 0 || p.mute)
  const secondary = subtitle(props)
  const tile = <span className="qs-tile" data-kind={id}>
    <Icon name={muted ? 'silent' : id} level={id === 'brightness' ? p.brightness : p.volume} />
  </span>
  const label = <span className="qs-name">{labels[id]}{secondary && <span>{secondary}</span>}</span>
  return <div className="qs-row" data-munari-anchor={id} data-kept={kept} inert={!interactive}>
    <button className="qs-label" type="button" onClick={props.open} aria-label={`Open ${groupFor(id)} settings`}>{tile}{label}</button>
    <div className="qs-widget" data-munari-anchor={`${id}-widget`} onPointerDownCapture={props.select}
      onKeyDownCapture={event => { if (event.key !== 'Tab') props.select() }}><Widget {...props} /></div>
  </div>
}
