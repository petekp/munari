// Quick settings controls — one native input for each continuous value.
// The icon and label can lift a widget. The control keeps its own press.

import type { CSSProperties } from 'react'
import type { WidgetPin } from './quickSettingsPin'
import type { AdjustmentControls } from './quickSettingsAdjust'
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
  pin: WidgetPin
  controls: AdjustmentControls
  glass: boolean
}

function LevelControl({ id, preferences, update, controls }: Omit<RowProps, 'id'> & { id: Level }) {
  const volume = id === 'volume'
  const muted = volume && preferences.mute
  const value = muted ? 0 : preferences[id]
  const balance = id === 'balance'
  const offset = Math.abs(value - 50) * 2
  const channel = value > 50 ? 'R' : 'L'
  const readout = balance ? offset === 0 ? 'C' : channel + offset : `${value}%`
  const level: CSSProperties & { '--level': string; '--saved': string } = {
    '--level': `${value}%`, '--saved': `${preferences.volume}%`,
  }
  return <div className="qs-level" data-level={id} data-muted={muted} style={level}>
    <label className="qs-range" onPointerDown={event => controls.adjust(event, id, preferences, update)}
      onClick={event => event.preventDefault()}>
      <input type="range" min="0" max="100" step="1" value={value} aria-label={labels[id]}
        aria-valuetext={muted ? 'Muted' : readout}
        onChange={event => {
          const next = event.currentTarget.valueAsNumber
          if (volume) update(next ? { volume: next, mute: false } : { mute: true })
          else update({ [id]: next })
        }} />
      <span className="qs-track">
        <span /><i />
      </span>
    </label>
    {volume ? <button className="qs-value" type="button" aria-pressed={muted}
      aria-label={muted ? `Restore volume to ${preferences.volume}%` : 'Mute output'}
      onClick={() => update({ mute: !muted })}>{muted ? 'Muted' : readout}</button>
      : <span className="qs-value">{readout}</span>}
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
          aria-pressed={wallpaper === key} onPointerDown={event => props.controls.reframe(event, key, wallpaper, update)}
          onClick={event => { if (!event.detail) update({ wallpaper: key }) }}>
          <img src={pictures[key].thumbnail} alt="" draggable="false" />
          {wallpaper === key && <span><Icon name="check" /></span>}
        </button>)}
      </div>
  }
}

function subtitle({ id, preferences: p }: RowProps) {
  if (id === 'volume' && p.mute) return `${p.volume}% saved`
  if (id === 'focus' && p.focus.end !== null) return 'In progress'
  if (id === 'focus') return p.focus.paused !== null ? 'Paused' : 'Do not disturb'
  if (id === 'wallpaper') return pictures[p.wallpaper].name
  if (id === 'duration') return 'Minutes'
  if (id === 'dim' || id === 'quiet') return 'During focus'
  return groupFor(id)
}

export function SettingRow(props: RowProps) {
  const { id, preferences: p, kept, interactive } = props
  const muted = id === 'volume' && p.mute
  const { pin, glass } = props
  const pinned = glass && pin.id === id
  const secondary = subtitle(props)
  const tile = <span className="qs-tile" data-kind={id}>
    <Icon name={muted ? 'silent' : id} level={id === 'brightness' ? p.brightness : p.volume} />
  </span>
  const label = <span className="qs-name">{labels[id]}{secondary && <span>{secondary}</span>}</span>
  return <div className="qs-row" data-munari-anchor={id} data-kept={kept} inert={!interactive && !pinned}>
    <div className="qs-label" inert={!interactive} onPointerDown={event => pin.begin(event, id)}>
      {glass ? <button type="button" className="qs-pin-toggle" aria-pressed={pinned}
        aria-label={`${pinned ? 'Unpin' : 'Pin'} ${labels[id]}`}
        onClick={event => pin.click(event, () => pin.toggle(id))}>{tile}</button> : tile}
      <button type="button" className="qs-open" aria-label={`Open ${groupFor(id)} settings`}
        onClick={event => pin.click(event, props.open)}>{label}</button>
    </div>
    <div className="qs-widget" data-munari-anchor={`${id}-widget`} onPointerDownCapture={props.select}
      onKeyDownCapture={event => { if (event.key !== 'Tab') props.select() }}><Widget {...props} /></div>
  </div>
}
