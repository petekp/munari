// Quick settings — one retained set of controls, with the search field on
// the page. Each row has a view. The moving edge reads those views in the
// backdrop pass, so what it reflects includes the latest control values.

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Surface, SurfaceCanvas, requestGpuFrame, type SurfaceFrameContext, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { useWidgetPin, type WidgetPin } from './quickSettingsPin'
import { useAdjustment } from './quickSettingsAdjust'
import { SettingRow } from './SettingsControls'
import { Icon } from './SettingsIcon'
import { searchGlass, type GlassUniforms } from './quickSettingsGlass'
import { sheetLayout, showSheet, useSearchSheet, type ResultKey, type SheetLayout } from './quickSettingsMotion'
import { accents, defaults, focusSeconds, groupFor, labels, pictures, resultsFor, type Preferences, type Setting } from './quickSettingsModel'
import './quickSettings.css'

type Style = CSSProperties & Record<`--${string}`, string | number>

function useBackground(name: Preferences['wallpaper']) {
  const [image, setImage] = useState<{ url: string; aspect: number; name: Preferences['wallpaper'] }>({
    url: pictures.tide.image, aspect: 3 / 2, name: 'tide',
  })
  useEffect(() => {
    const next = pictures[name].image
    if (next === image.url) return
    const request = new Image()
    request.onload = () => setImage({ url: next, aspect: request.naturalWidth / request.naturalHeight, name })
    request.src = next
    return () => { request.onload = null }
  }, [image.url, name])
  return image
}

function FloatingWidget({ pin, preferences }: { pin: WidgetPin; preferences: Preferences }) {
  const id = pin.id
  if (!id) return null
  const muted = id === 'volume' && preferences.mute
  const needsLabel = ['mute', 'dim', 'quiet', 'solid', 'contrast', 'duration'].includes(id)
  return <div ref={pin.holder} className="qs-pin" data-setting={id}>
    <button type="button" className="qs-move" aria-label={`Put ${labels[id]} back`}
      onPointerDown={event => pin.begin(event, id, true)}
      onClick={event => pin.click(event, pin.release)}>
      <Icon name={muted ? 'silent' : id} level={id === 'brightness' ? preferences.brightness : preferences.volume} />
    </button>
    {needsLabel && <span className="qs-pin-label">{labels[id]}</span>}
    <div className="qs-pin-control" ref={pin.viewport}>
      <Surface.View id="qs-pinned" from={`${id}-widget`} renderOrder={18} style={{ width: '100%', height: '100%' }} />
    </div>
    <button type="button" className="qs-unpin" aria-label={`Unpin ${labels[id]}`} onClick={pin.release}>
      <Icon name="close" />
    </button>
  </div>
}

function Search({ layout }: { layout: SheetLayout }) {
  const [query, search] = useState('')
  const [focused, focus] = useState(false)
  const [choice, select] = useState<Setting | null>(null)
  const [preferences, setPreferences] = useState(defaults)
  const [now, setNow] = useState(Date.now)
  const [glass, setGlass] = useState(false)
  const [projecting, setProjecting] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const board = useRef<HTMLDivElement>(null)
  const searchId = useId()
  const found = useMemo(() => resultsFor(query), [query])
  const matches = useMemo<ResultKey[]>(() => found.length ? found : ['empty'], [found])
  const { frame, layers, sheet, open, setOpen, toggle, mounted, visible, moved, begin, cancel } =
    useSearchSheet(layout, matches, choice, focused, glass)
  const { width, height, sheetWidth, left, top, header, foot, side, row, bodyWidth, gap } = layout
  const pin = useWidgetPin(layout, sheet, frame, board, layers, glass)
  const controls = useAdjustment(layout, frame)
  const { sample, state } = controls
  const { pin: floating } = pin
  const background = useBackground(preferences.wallpaper)
  const present = useCallback(({ supported, presentation }: SurfaceStatus) => {
    const drawn = presentation === 'scene'
    setGlass(drawn)
    if (drawn || !supported) setOpen(current => current ?? true)
  }, [setOpen])
  const { brightness, warmth, blur, contrast, theme, tint, solid, dim, focus: timer } = preferences
  const tintStyle: Style = { '--qs-tint': accents[tint] }
  const themeName = theme.toLowerCase()
  const seconds = focusSeconds(timer, now)
  const frameStyle: Style = {
    width: sheetWidth, left, top, '--qs-header': `${header}px`, '--qs-foot': `${foot}px`,
    '--qs-pin-height': `${layout.pinHeight}px`,
    '--qs-side': `${side}px`, '--qs-row': `${row}px`, '--qs-gap': `${gap}px`, ...tintStyle,
  }
  const boardStyle: Style = { ...tintStyle, width: bodyWidth, '--qs-row': `${row}px`, '--qs-gap': `${gap}px` }
  const paint = useCallback((context: SurfaceFrameContext<GlassUniforms>) => {
    if (glass && frame.current) showSheet(frame.current, sheet)
    if (sheet.frame) requestGpuFrame()
    const lit = .39 + brightness * .0076
    const exposure = dim && timer.end !== null ? lit * .55 : lit
    const inspection = sample(context.dtMs, background.aspect, background.name)
    if (frame.current) frame.current.dataset.inspecting = String(inspection.detail[1] > .03)
    context.setUniforms({
      ...inspection, pin: floating.box,
      box: sheet.box, motion: sheet.motion, hand: sheet.hand,
      image: [exposure, warmth / 100, blur / 17, contrast ? 1.32 : 1.05],
      panel: [header, sheet.selectedY, Number(theme === 'Light'), Number(solid)],
      edge: sheet.edge,
    })
  }, [sample, floating, background, frame, glass, sheet, brightness, timer.end, dim, warmth, blur, contrast, header, theme, solid])
  useLayoutEffect(() => { requestGpuFrame() }, [paint])

  const update = (patch: Partial<Preferences>) => setPreferences(current => ({ ...current, ...patch }))
  useEffect(() => {
    if (timer.end === null) return
    const tick = () => {
      const time = Date.now()
      setNow(time)
      if (timer.end !== null && time >= timer.end) {
        setPreferences(current => ({ ...current, focus: { minutes: current.focus.minutes, end: null, paused: null } }))
      }
    }
    tick()
    const id = window.setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [timer])

  const changeQuery = (value: string) => {
    setOpen(true)
    search(value)
  }

  const closeLabel = visible ? `Keep ${labels[visible]} in the search field` : 'Collapse results'
  const toggleLabel = open ? closeLabel : 'Show all results'
  const retained = open ? matches : visible ? [visible] : []

  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen(true)
        input.current?.select()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        if (state.press) state.press.cancel()
        else if (floating.press) floating.press.cancel()
        else if (sheet.grabbing) cancel()
        else toggle()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [setOpen, toggle, state, floating, sheet, cancel])

  function enter(id: Setting) {
    const group = groupFor(id)
    select(id)
    changeQuery(query.trim().toLowerCase() === group.toLowerCase() ? '' : group)
    input.current?.focus({ preventScroll: true })
  }

  function chooseResult(id: Setting) {
    if (!open && !visible) {
      setOpen(true)
      return
    }
    const widget = board.current?.querySelector(`[data-munari-anchor="${id}-widget"]`)
    const control = widget?.querySelector<HTMLElement>('[aria-pressed=true]') ?? widget?.querySelector<HTMLElement>('input, button')
    select(id)
    setOpen(found.length === 1)
    control?.focus({ preventScroll: true })
  }

  function reset() {
    cancel()
    controls.reset()
    pin.reset()
    setPreferences(defaults)
    select(null)
    changeQuery('')
  }

  const selectedIndex = visible ? found.indexOf(visible) : -1
  const entries = glass ? mounted : matches
  const source = glass && pin.id && !entries.includes(pin.id) ? [...entries, pin.id] : entries
  return <SurfaceCanvas style={{ width, height }} pointerMode="surfaces">
    <div className="qs-background">
      <Surface size={[width, height]} pointerEvents="none" material={searchGlass} onFrame={paint} resolution={1}
        renderOrder={50} onStatusChange={present}>
        <div className="qs-scene" style={{
          width, height, backgroundImage: `url("${background.url}")`,
          backgroundSize: glass ? '100% 100%' : 'cover',
        }} />
      </Surface>
    </div>
    <div ref={frame} className="qs-sheet" data-theme={themeName} data-glass={glass}
      data-open={open} style={frameStyle}>
      <div className="qs-search">
        <label htmlFor={searchId} aria-label="Search settings"><Icon name="search" /></label>
        <input id={searchId} type="search" ref={input} autoComplete="off" aria-label="Search settings" placeholder="Search settings"
          spellCheck={false} value={query} onChange={event => changeQuery(event.currentTarget.value)}
          onPointerDown={() => setOpen(true)} onFocus={() => focus(true)} onBlur={() => focus(false)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !found.length) return
            if (event.key === 'Enter') {
              event.preventDefault()
              chooseResult(visible ?? found[0])
              return
            }
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            event.preventDefault()
            const next = event.key === 'ArrowDown' ? selectedIndex + 1 : selectedIndex < 0 ? found.length - 1 : selectedIndex - 1
            select(found[(next + found.length) % found.length])
            setOpen(true)
          }} />
        {query && <button type="button" className="qs-clear" aria-label="Clear search" onPointerDown={event => event.preventDefault()}
          onClick={() => { changeQuery(''); input.current?.focus() }}><Icon name="close" /></button>}
        <button type="button" className="qs-fold" aria-expanded={open} aria-label={toggleLabel}
          onPointerDown={event => event.preventDefault()} onClick={toggle}><Icon name="next" /></button>
      </div>
      <Surface.Root inScene={glass}>
        <div className="qs-content" data-active={projecting}>
          <div className="qs-source">
            <Surface.HTML size={[bodyWidth, source.length * (row + gap) - gap]} drawInScene={false}
              onPresentationChange={side => setProjecting(side === 'scene')}>
              <div ref={board} className="qs-board" data-theme={themeName} data-contrast={contrast} style={boardStyle}>
                {source.map(id => id === 'empty'
                  ? <div className="qs-empty" key={id} data-munari-anchor={id} role="status">No matching settings</div>
                  : <SettingRow key={id} id={id} glass={glass} pin={pin} controls={controls} kept={visible === id} interactive={retained.includes(id)}
                      seconds={seconds} preferences={preferences} update={update} select={() => select(id)}
                      open={() => enter(id)} />)}
              </div>
            </Surface.HTML>
          </div>
          {mounted.map(id => <Surface.View key={id} id={`qs-${id}`} className="qs-view" from={id}
            pointerEvents={retained.includes(id) ? undefined : 'none'}
            ref={node => {
              if (node) layers.current.set(id, node)
              else layers.current.delete(id)
            }} />)}
        </div>
        {glass && <FloatingWidget pin={pin} preferences={preferences} />}
      </Surface.Root>
      <button type="button" className="qs-grip" aria-label="Resize results" aria-expanded={open}
        onPointerDown={event => { event.preventDefault(); begin(event) }}
        onClick={event => { if (!event.detail || !moved.current) toggle() }}><span /></button>
    </div>
    <div className="qs-preview" ref={controls.guide} aria-hidden="true"><span /><span /></div>
    <button type="button" className="qs-reset" aria-label="Reset settings" onClick={reset}><Icon name="reset" />Reset</button>
  </SurfaceCanvas>
}

export function QuickSettingsApp() {
  const [layout, measure] = useState<SheetLayout | null>(null)
  const stage = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const root = stage.current
    if (!root) return
    const observer = new ResizeObserver(() => measure(sheetLayout(root.clientWidth, root.clientHeight)))
    observer.observe(root)
    return () => observer.disconnect()
  }, [])
  return <main ref={stage} className="qs-desktop" aria-label="Quick settings">
    {layout && <Search layout={layout} />}
  </main>
}
