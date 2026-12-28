// Quick settings — search, the expanded panel and the pinned control all
// refer to the same HTML. The search input stays on the page so the browser
// keeps its selection, composition and keyboard shortcuts.

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Surface, SurfaceCanvas } from '@petepetrash/munari/gpu'
import { SettingRow } from './SettingsControls'
import { Icon } from './SettingsIcon'
import { useSettingsPanel } from './quickSettingsMotion'
import {
  accents, clock, defaults, focusSeconds, labels, pictures, resultsFor, panelRows,
  type Preferences, type Section, type Setting,
} from './quickSettingsModel'
import './quickSettings.css'

type Style = CSSProperties & Record<`--${string}`, number | string>

function Wallpaper({ preferences: p }: { preferences: Preferences }) {
  const dim = p.dim && p.focus.end !== null
  const brightness = (.4 + .75 * p.brightness / 100) * (dim ? .56 : 1)
  const blur = p.blur * .18
  const image = pictures[p.wallpaper].image
  const [photos, show] = useState([image])
  useEffect(() => {
    if (photos.at(-1) === image) return
    const next = new Image()
    let current = true
    next.onload = () => {
      if (current) show(previous => [...previous.filter(url => url !== image), image])
    }
    next.src = image
    return () => { current = false }
  }, [image, photos])
  return <div className="qs-wallpaper" aria-hidden style={{
    filter: `brightness(${brightness}) saturate(.87) contrast(${p.contrast ? 1.45 : 1.1}) blur(${blur}px)`,
    scale: 1 + blur / 140,
  }}>
    {photos.map(src =>
      <div className="qs-picture" key={src} style={{ backgroundImage: `url("${src}")`, opacity: src === photos.at(-1) ? 1 : 0 }} />)}
    <div className="qs-warmth" style={{ opacity: p.warmth / 180 }} />
  </div>
}

function SoundPreview({ preferences: p }: { preferences: Preferences }) {
  const audio = useRef<AudioContext | null>(null)
  const [playing, setPlaying] = useState(false)
  useEffect(() => () => { void audio.current?.close() }, [])
  const quiet = p.mute || (p.focus.end !== null && p.quiet)
  function preview() {
    const context = audio.current ??= new AudioContext()
    void context.resume()
    const start = context.currentTime
    const tone = context.createOscillator()
    const gain = context.createGain()
    const pan = context.createStereoPanner()
    tone.frequency.value = 660
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(.12 * p.volume * p.alerts / 10000, start + .015)
    gain.gain.exponentialRampToValueAtTime(.00001, start + .55)
    pan.pan.value = p.balance / 50 - 1
    tone.connect(gain).connect(pan).connect(context.destination)
    tone.onended = () => setPlaying(false)
    tone.start()
    tone.stop(start + .58)
    setPlaying(true)
  }
  return <button type="button" className="qs-test" onClick={preview}
    disabled={quiet || playing || !p.volume || !p.alerts}><Icon name="play" />{quiet ? 'Muted' : 'Test alert'}</button>
}

function Overview({ section, preferences: p, seconds, update }: {
  section: Section; preferences: Preferences; seconds: number; update: (patch: Partial<Preferences>) => void
}) {
  const focus = p.focus
  const resetTimer = () => update({ focus: { minutes: focus.minutes, paused: null, end: null } })
  switch (section) {
    case 'Sound':
      return <><div className="qs-overview-icon"><Icon name="balance" /></div>
        <span>Audio preview<small>Plays in this tab</small></span><SoundPreview preferences={p} /></>
    case 'Display':
      return <><div className="qs-spectrum" /><span>Display preview<small>Adjust the desktop behind this window</small></span></>
    case 'Appearance':
      return <><img src={pictures[p.wallpaper].thumbnail} alt="" /><span>{pictures[p.wallpaper].name}<small>{p.theme} appearance</small></span></>
    case 'Focus':
      return <><div className="qs-overview-icon"><Icon name="focus" /></div>
        <span>{clock(seconds)}<small>{focus.end ? 'In progress' : focus.paused ? 'Paused' : 'Ready to start'}</small></span>
        <button className="qs-test" type="button" onClick={resetTimer} disabled={!focus.end && !focus.paused}><Icon name="reset" />Reset timer</button></>
  }
}

function destinations(results: Setting[], details: Setting[], pin: Setting | null) {
  const all = new Set([...results, ...details])
  if (pin) all.add(pin)
  return [...all].map(id => {
    const start = results.indexOf(id)
    const end = details.indexOf(id)
    const viewStyle: Style = {
      '--home': Math.max(0, start < 0 ? end : start),
      '--detail': Math.max(0, end < 0 ? start : end),
      '--at-home': Number(start >= 0),
      '--in-detail': Number(end >= 0),
    }
    return { id, viewStyle, home: start >= 0, detail: end >= 0 }
  })
}

function heldResults(matches: Setting[], controls: Setting[], held: Setting | null) {
  if (!held || matches.includes(held)) return matches
  const slot = Math.min(controls.indexOf(held), matches.length - 1)
  if (slot < 0) return [held]
  return matches.map((id, index) => index === slot ? held : id)
}

export function QuickSettingsApp() {
  const [preferences, setPreferences] = useState(defaults)
  const [now, setNow] = useState(Date.now)
  const [query, search] = useState('')
  const [pin, setPin] = useState<Setting | null>(null)
  const [enhanced, setEnhanced] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const { section, open, held, panel, close, show, grab, cancel } = useSettingsPanel()
  const update = (patch: Partial<Preferences>) => setPreferences(current => ({ ...current, ...patch }))
  const matches = resultsFor(query)
  const details = panelRows(matches, section)
  const results = heldResults(matches, details, held)
  const list = destinations(results, details, pin)
  const nativeRows = open && section ? details : results
  const controls = enhanced ? list : nativeRows.map(id => ({ id, home: !open, detail: open }))
  const seconds = focusSeconds(preferences.focus, now)
  const { focus } = preferences
  const frameStyle: Style = { '--count': Math.max(1, results.length) }
  const surfaceStyle: Style = { '--qs-tint': accents[preferences.tint] }
  const appearance = preferences.theme.toLowerCase()
  const hint = open ? 'Pull up to return' : results.length ? 'Pull a setting down for details' : 'Try volume, display or focus'

  useEffect(() => {
    if (focus.end === null) return
    const tick = () => {
      const time = Date.now()
      setNow(time)
      if (focus.end !== null && time >= focus.end) {
        setPreferences(current => ({ ...current, focus: { minutes: current.focus.minutes, end: null, paused: null } }))
      }
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [focus])

  function clear() {
    search('')
    input.current?.focus()
  }

  function reset() {
    close()
    setPreferences(defaults)
    setPin(null)
    search('')
  }

  return <main className="qs-desktop" data-theme={appearance} data-solid={preferences.solid} style={surfaceStyle}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        if (section) close()
        else clear()
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        close()
        input.current?.select()
      }
    }}>
    <Wallpaper preferences={preferences} />
    <SurfaceCanvas style={{ width: '100%', height: '100%' }} pointerMode="surfaces">
      <Surface.Root inScene={list.length > 0}>
        <div className="qs-stage">
          <div className="qs-stack" ref={panel} data-pinned={Boolean(pin && enhanced)} data-expanded={open}>
            <div className="qs-window" style={frameStyle}>
              <div className="qs-heading">
                <div className="qs-search" inert={open}>
                  <Icon name="search" />
                  <input type="search" placeholder="Search settings" aria-label="Search settings" autoComplete="off"
                    spellCheck={false} ref={input} value={query}
                    onChange={event => search(event.currentTarget.value)}
                    onKeyDown={event => {
                      if (event.key === 'Enter' && results.length && !event.nativeEvent.isComposing) {
                        event.currentTarget.blur()
                        show(results[0])
                      }
                    }} />
                  {query && <button type="button" aria-label="Clear search" onClick={clear}><Icon name="close" /></button>}
                </div>
                {section && <div className="qs-title" inert={!open}>
                  <button type="button" onClick={close}><Icon name="back" />Results</button>
                  <h1>{section}</h1>
                </div>}
              </div>
              {section && <div className="qs-overview" inert={!open}>
                <Overview section={section} preferences={preferences} update={update} seconds={seconds} />
              </div>}
              <div className="qs-results">
                {controls.length > 0 && <div className="qs-source">
                  <Surface.HTML drawInScene={false} onPresentationChange={side => setEnhanced(side === 'scene')}>
                    <div className="qs-board" data-theme={appearance} data-contrast={preferences.contrast}
                      style={surfaceStyle}>
                      {controls.map(({ id, home, detail }) => <SettingRow key={id} id={id}
                        interactive={pin === id || (open ? detail : home)}
                        preferences={preferences} update={update} seconds={seconds} expanded={open && detail}
                        open={pointer => show(id, pointer)} grab={grab} cancel={cancel} pinned={pin === id}
                        pinOnly={open ? !detail : !home} canPin={enhanced} pin={() => setPin(current => current === id ? null : id)} />)}
                    </div>
                  </Surface.HTML>
                </div>}
                {list.map(({ id, viewStyle, home, detail }) => (home || detail) &&
                  <Surface.View key={id} from={id} id={`qs-${id}`} className="qs-result" style={viewStyle} />)}
                {!results.length && <div className="qs-empty" role="status">No settings found</div>}
              </div>
              <footer className="qs-footer">
                <span><Icon name="pull" />{hint}</span>
                <button type="button" onClick={reset}><Icon name="reset" />Reset</button>
              </footer>
            </div>
            {pin && enhanced && <aside className="qs-dock" aria-label="Pinned setting">
              <button className="qs-jump" type="button" onClick={() => show(pin)}><Icon name="pin" />{labels[pin]}</button>
              <Surface.View className="qs-pinned" from={`${pin}-widget`} renderOrder={3} />
              <button className="qs-unpin" type="button" aria-label="Remove pin" onClick={() => setPin(null)}><Icon name="close" /></button>
            </aside>}
          </div>
        </div>
      </Surface.Root>
    </SurfaceCanvas>
  </main>
}
