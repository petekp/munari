// Glass lab — scroll retained type under one draggable lens. Only the type
// belongs in the backdrop. The grip stays on the page above both passes (#80).
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SurfaceCanvas, Surface, type SurfaceFrameContext, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { capsuleMaterial } from './glassLabMaterial'
import { useCapsule, CANVAS, profiles, specimenLayout, invalidate, type Layout, type Profile } from './glassLabMotion'
import { Specimen, fields, heightFor, type Field, type Tone } from './GlassLabSpecimens'
import { useReadyAfterFonts } from '../../components/siteOpening'
import { showChrome } from '../../bareMode'
import { Action, Icon, Inspector } from './GlassLabControls'
import './glassLab.css'

const Reference = lazy(() => import('./GlassLabReference'))
const names: Profile[] = ['Liquid', 'Optical', 'Satin']
function initialScroll(bounds: Layout) {
  const { row, first } = specimenLayout(bounds)
  return row * first
}
function Bench({ bounds }: { bounds: Layout }) {
  const [treatment, choose] = useState<Profile>('Liquid')
  const [settings, tune] = useState(profiles)
  const [field, specimen] = useState<Field>('Cities')
  const [comparing, compare] = useState(() => showChrome && new URLSearchParams(location.search).get('compare') === 'ios')
  const [startedLive, startLive] = useState(!comparing)
  function resumeLive() {
    startLive(true)
    compare(false)
  }
  const [tone, change] = useState<Tone>('Night')
  const [hidden, hide] = useState(false)
  const [open, adjust] = useState(false)
  const [playing, play] = useState(false)
  const [speed, rate] = useState(1)
  const [state, status] = useState<'preparing' | 'scene' | 'unavailable'>('preparing')
  const scroll = useRef<HTMLDivElement>(null)
  // The browser rounds scrollTop to device pixels. At quarter speed the remaining
  // fraction moves the type between those steps in the same draw that refracts it.
  const fraction = useRef(0)
  const align = useCallback((ctx: SurfaceFrameContext) => {
    if (fraction.current) ctx.setPose({ ...ctx.basePose, y: ctx.basePose.y + fraction.current })
  }, [])
  const savedRow = useRef<Partial<Record<Field, number>>>({})
  const rowHeight = heightFor(field, bounds)
  const visible = state === 'scene'
  const unavailable = state === 'unavailable'
  const capsule = useCapsule(bounds, settings[treatment], visible)
  const { w, h } = bounds
  const present = useCallback((s: SurfaceStatus) => {
    status(s.presentation === 'scene' ? 'scene' : s.supported ? 'preparing' : 'unavailable')
  }, [])
  useLayoutEffect(() => {
    const target = scroll.current
    if (!target) return
    const row = savedRow.current[field]
    const position = row === undefined ? (field === 'Cities' ? initialScroll(bounds) : 0) : row * rowHeight
    const y = Math.min(target.scrollHeight - target.clientHeight, position)
    target.scrollTop = y
    fraction.current = y - target.scrollTop
    invalidate()
  }, [bounds, field, rowHeight, startedLive])
  function rememberScroll() {
    const node = scroll.current
    if (node) savedRow.current[field] = (node.scrollTop + fraction.current) / rowHeight
    invalidate()
  }
  useEffect(() => {
    const el = scroll.current
    if (!el || !playing) return
    let last = performance.now(),
      y = el.scrollTop + fraction.current,
      id = 0
    function move(now: number) {
      if (!el) return
      y += Math.min(40, Math.max(0, now - last)) * speed * 0.041
      last = now
      const end = el.scrollHeight - el.clientHeight
      el.scrollTop = y
      fraction.current = Math.min(end, y) - el.scrollTop
      savedRow.current[field] = Math.min(end, y) / rowHeight
      invalidate()
      if (y >= end) play(false)
      else id = requestAnimationFrame(move)
    }
    if (y >= el.scrollHeight - el.clientHeight - 1) y = 0
    id = requestAnimationFrame(move)
    return () => cancelAnimationFrame(id)
  }, [playing, speed, field, bounds, rowHeight])
  const toggleTone = () => change(tone === 'Night' ? 'Day' : tone === 'Day' ? 'Blue' : 'Night')
  function openComparison() {
    if (comparing) return
    capsule.cancel()
    play(false)
    adjust(false)
    compare(true)
  }
  function reset() {
    capsule.recenter()
    fraction.current = 0
    delete savedRow.current[field]
    if (scroll.current) scroll.current.scrollTop = field === 'Cities' ? initialScroll(bounds) : 0
    play(false)
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
      const k = event.key.toLowerCase()
      if (comparing) {
        if (k === 'escape') resumeLive()
        return
      }
      if (k === 'escape') {
        capsule.cancel()
        if (open) adjust(false)
        if (hidden) hide(false)
      }
      if (k === '1' || k === '2' || k === '3') choose(names[Number(k) - 1])
      if (k === 'h') hide(!hidden)
      if (k === 'r') reset()
      if (k === 'l') toggleTone()
      if (k === 't') {
        hide(false)
        adjust(!open)
      }
      if (k === ' ' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault()
        play((p) => !p)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  return (
    <div
      className="gl-scene"
      data-adjusting={open && !hidden}
      data-state={state}
      data-tone={comparing ? 'Night' : tone}
      data-hidden={hidden}
      data-comparing={comparing}
    >
      {startedLive && (
        <div inert={comparing} className="gl-live">
          <SurfaceCanvas
            id={CANVAS}
            pointerMode="surfaces"
            style={{ width: w, height: h, overflow: 'hidden' }}
            frameloop="demand"
          >
            <div
              className="gl-scroll"
              tabIndex={0}
              role="region"
              aria-label="Scrolling type specimen"
              ref={scroll}
              onScroll={rememberScroll}
              onWheel={() => play(false)}
              onTouchStart={(event) => {
                if (event.target !== capsule.grip.current) play(false)
              }}
            >
              <div className="gl-sticky">
                <button
                  className="gl-hit"
                  type="button"
                  ref={capsule.grip}
                  hidden={!visible}
                  aria-label="Glass capsule. Drag or use the arrow keys to move. Double-click to center."
                  onKeyDown={capsule.key}
                  onPointerDown={(event) => {
                    event.preventDefault()
                    capsule.begin(event)
                  }}
                  onPointerEnter={capsule.hover}
                  onPointerMove={capsule.hover}
                  onPointerLeave={capsule.leave}
                  onDoubleClick={capsule.recenter}
                  onClick={(e) => {
                    if (!e.detail) capsule.recenter()
                  }}
                />
              </div>
              <Specimen move={align} bounds={bounds} field={field} tone={tone} />
            </div>
            <div className="gl-surface">
              <Surface
                inScene
                size={[1, 1]}
                pointerEvents="none"
                renderOrder={1}
                material={capsuleMaterial}
                onFrame={capsule.draw}
                resolution={1}
                onStatusChange={present}
              >
                <div style={{ width: 1, height: 1 }} />
              </Surface>
            </div>
          </SurfaceCanvas>
        </div>
      )}
      {showChrome && !hidden && (
        <>
          <header className="gl-header">
            <div className="gl-signature">
              <svg
                aria-hidden
                viewBox="0 0 36 24"
                width="33"
                height="22"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.45"
              >
                <rect x="1" y="3" width="34" height="18" rx="9" />
                <path d="M12 3C21 7 15 17 24 21M19 3C28 7 22 17 31 19M5 5C14 7 8 17 17 21" />
              </svg>
              <h1>Glass lab</h1>
            </div>
            <nav className="gl-tabs" aria-label="Test surface">
              {fields.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={!comparing && field === name}
                  onClick={() => {
                    resumeLive()
                    specimen(name)
                  }}
                >
                  {name}
                </button>
              ))}
              <button type="button" aria-pressed={comparing} onClick={openComparison} title="Compare iOS and Munari">
                iOS
              </button>
            </nav>
            {comparing ? (
              <span className="gl-reference-device">iPhone 17 · 3× captures</span>
            ) : (
              <div className="gl-tools">
                <button
                  type="button"
                  className="gl-rate"
                  onClick={() => rate(speed === 1 ? 2 : speed === 2 ? 0.25 : 1)}
                  aria-label={'Scroll speed ' + speed + '×'}
                  title="Scroll speed"
                >
                  {speed}×
                </button>
                <Action
                  name={playing ? 'pause' : 'play'}
                  title={playing ? 'Pause scrolling' : 'Play scrolling'}
                  onClick={() => play(!playing)}
                />
                <span className="gl-rule" />
                <Action name="light" title="Change background (L)" onClick={toggleTone} />
                <Action name="hide" title="Hide controls (H)" onClick={() => hide(true)} />
              </div>
            )}
          </header>
          {comparing ? (
            <Suspense
              fallback={
                <div className="gl-pending" role="status">
                  Loading captures…
                </div>
              }
            >
              <Reference />
            </Suspense>
          ) : (
            <>
              {open && visible && (
                <Inspector
                  values={settings[treatment]}
                  update={(values) => tune({ ...settings, [treatment]: values })}
                  close={() => adjust(false)}
                  restore={() => tune({ ...settings, [treatment]: profiles[treatment] })}
                />
              )}
              <div className="gl-fade" aria-hidden />
              <div className="gl-benchbar">
                {unavailable ? (
                  <span role="status" className="gl-unsupported">
                    Open in a WebGPU browser with HTML capture to try the glass.
                  </span>
                ) : (
                  <div className="gl-bar" role="group" aria-label="Glass profile">
                    {names.map((key, i) => (
                      <button
                        className="gl-profile"
                        key={key}
                        type="button"
                        title={key + ' (' + (i + 1) + ')'}
                        onClick={() => choose(key)}
                        aria-pressed={treatment === key}
                      >
                        {key}
                      </button>
                    ))}
                    <span className="gl-rule" />
                    <Action name="tune" title="Adjust glass (T)" active={open} onClick={() => adjust(!open)} />
                    <Action name="reset" title="Reset position (R)" onClick={reset} />
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
      {showChrome && hidden && (
        <button
          className="gl-restore"
          type="button"
          title="Show controls (H)"
          aria-label="Show controls"
          onClick={() => hide(false)}
        >
          <Icon name="show" />
        </button>
      )}
    </div>
  )
}

export function GlassLab({ onReady }: { readonly onReady?: () => void } = {}) {
  useReadyAfterFonts(onReady)
  const stage = useRef<HTMLElement>(null)
  const [bounds, measure] = useState<Layout>()
  useLayoutEffect(() => {
    const node = stage.current
    if (!node) return
    const read = () => {
      const w = node.clientWidth,
        h = node.clientHeight
      if (w > 0 && h > 0) measure((prev) => (prev?.w === w && prev.h === h ? prev : { w, h }))
    }
    const observer = new ResizeObserver(read)
    observer.observe(node)
    read()
    return () => observer.disconnect()
  }, [])
  return (
    <main ref={stage} className="gl-lab">
      {bounds && <Bench bounds={bounds} />}
    </main>
  )
}
