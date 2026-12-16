// Plume — a native writing field whose ink leaves as weather.
//
// The law: the textarea owns value, caret, selection, focus and scroll. A
// plain DOM mirror owns readable pixels. A separate parked mirror supplies
// ink, copied once into the GPU pool in the frame a word's hold has expired
// and a capture shows it where the mirror does; the mirror hides it in that
// same frame. No renderer is asked to imitate text editing.
//
// The fault behind the three layers, measured in docs/authoring.md: a focused
// field repaints its source about twice per second from caret blink alone.
// Keeping the field outside the capture preserves idle paint and prevents a
// shader from becoming the accessibility tree. Ownership: this file owns the
// React wiring and DOM. plumeLaw owns unit time, plumeParticles owns when
// units release, plumePoolLaw owns release order and placement, plumeCloud
// owns grains and their ink, and plumeNodes owns their motion.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import * as THREE from 'three'
import {
  CaptureContent,
  useCaptureHandle,
  SurfaceCanvas,
  useCaptureSupport,
} from '@petepetrash/munari'
import { showChrome } from '../../bareMode'
import { PlumeCopy, type PlumeStyle } from './plumeCopy'
import { PlumeFrames } from './plumeFrames'
import {
  nextTimelineBoundary,
  rearmUnits,
  reconcileUnits,
  unitPhase,
  type TimedUnit,
  type UnitPhase,
} from './plumeLaw'
import {
  PLUME_CANVAS_ID,
  PlumeCamera,
  PlumeParticles,
  type PlumeRig,
  type Release,
  type StageBox,
} from './plumeParticles'
import { PlumeTweaks } from './plumeTweaks'
import {
  CAPTURE_TUNING_KEYS,
  FONT_FAMILIES,
  FOV,
  OPENING,
  REPLAY_TUNING_KEYS,
  defaultPlumeEffects,
  plumeTuning,
  type PlumeEffects,
  type PlumeTuning,
} from './plumeTuning'
import './plume.css'

declare global {
  interface Window {
    /** The grain pool and its material, for the Plume gate. */
    __plumePool?: PlumeRig
  }
}

interface TextLedger {
  readonly value: string
  readonly units: readonly TimedUnit[]
  readonly nextId: number
}

function useTimeline(units: readonly TimedUnit[], durationMs: number): number {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const boundary = nextTimelineBoundary(units, now, durationMs)
    if (boundary === null) return
    const wait = Math.max(0, boundary - performance.now() + 8)
    const timer = window.setTimeout(() => setNow(performance.now()), wait)
    return () => window.clearTimeout(timer)
  }, [units, now, durationMs])
  return now
}

function useStageBox(ref: React.RefObject<HTMLElement | null>): StageBox | null {
  const [box, setBox] = useState<StageBox | null>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    let alive = true
    const measure = () => {
      if (!alive) return
      const rect = element.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const next = {
        width: rect.width,
        height: rect.height,
        left: rect.left,
        top: rect.top,
      }
      setBox((current) => current && current.width === next.width && current.height === next.height &&
        current.left === next.left && current.top === next.top ? current : next)
    }
    measure()
    void document.fonts.ready.then(measure)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    window.addEventListener('resize', measure)
    return () => {
      alive = false
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [ref])
  return box
}

export function PlumeApp() {
  const supported = useCaptureSupport()
  const inkCapture = useCaptureHandle()
  const sheet = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const box = useStageBox(sheet)
  const draft = useRef(new THREE.Vector2())
  const [scrollTop, setScrollTop] = useState(0)
  const [effects, setEffects] = useState<PlumeEffects>(defaultPlumeEffects)
  const [tuning, setTuning] = useState<PlumeTuning>(plumeTuning)
  const [released, setReleased] = useState<ReadonlyMap<string, Release>>(new Map())
  const [inFlight, setInFlight] = useState(false)
  const [clearCount, setClearCount] = useState(0)
  const [ledger, setLedger] = useState<TextLedger>(() => {
    const reconciled = reconcileUnits([], OPENING, plumeTuning.releaseUnit, performance.now(), plumeTuning.holdMs, 0)
    return { value: OPENING, units: reconciled.units, nextId: reconciled.nextId }
  })

  const durationMs = tuning.durationMs
  // With capture, a unit's clock is its release into the pool: a delayed or
  // failed capture keeps its DOM ink, because blank is never the fallback
  // for a visual enhancement. Until then its authored release time is the
  // next moment anything can change.
  const clocked = useMemo(() => supported
    ? ledger.units.map((unit) => {
      const release = released.get(unit.id)
      return release?.releaseAt === unit.releaseAt ? { ...unit, releaseAt: release.at } : unit
    })
    : ledger.units, [ledger.units, released, supported])
  const now = useTimeline(clocked, durationMs)
  const phaseOf = useCallback(
    (unit: TimedUnit): UnitPhase => {
      if (!supported) return unitPhase(unit, now, durationMs)
      const release = released.get(unit.id)
      if (release?.releaseAt !== unit.releaseAt) return 'held'
      return now < release.at + durationMs ? 'pluming' : 'gone'
    },
    [durationMs, now, released, supported],
  )
  const animating = supported ? inFlight : ledger.units.some((unit) => phaseOf(unit) === 'pluming')
  // Units past their hold and not yet released. The canvas draws on demand,
  // so a change here is what wakes it to release them.
  const due = supported
    ? ledger.units.filter((unit) => unit.releaseAt <= now && released.get(unit.id)?.releaseAt !== unit.releaseAt).length
    : 0

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const rect = sheet.current?.getBoundingClientRect()
      if (!rect) return
      const x = (event.clientX - (rect.left + rect.width / 2)) / Math.max(rect.width / 2, 1)
      const y = (rect.top + rect.height / 2 - event.clientY) / Math.max(rect.height / 2, 1)
      draft.current.set(Math.max(-1, Math.min(1, x)), Math.max(-0.45, Math.min(0.45, y)))
    }
    window.addEventListener('pointermove', move)
    return () => window.removeEventListener('pointermove', move)
  }, [])

  const changeText = useCallback((value: string, caret: number) => {
    setLedger((current) => {
      const reconciled = reconcileUnits(
        current.units,
        value,
        tuning.releaseUnit,
        performance.now(),
        tuning.holdMs,
        current.nextId,
        { before: current.value, caret },
      )
      return { value, units: reconciled.units, nextId: reconciled.nextId }
    })
  }, [tuning.holdMs, tuning.releaseUnit])

  const restore = useCallback(() => {
    setLedger((current) => ({
      ...current,
      units: rearmUnits(current.units, performance.now(), tuning.holdMs),
    }))
  }, [tuning.holdMs])

  const clear = useCallback(() => {
    setLedger((current) => ({ ...current, value: '', units: [] }))
    setReleased(new Map())
    setClearCount((count) => count + 1)
    setScrollTop(0)
  }, [])

  const toggle = useCallback((key: keyof PlumeEffects) => {
    setEffects((current) => ({ ...current, [key]: !current[key] }))
    if (!animating) restore()
  }, [animating, restore])

  const changeTuning = useCallback((next: PlumeTuning) => {
    const recapture = CAPTURE_TUNING_KEYS.some((key) => next[key] !== tuning[key])
    const replay = recapture || REPLAY_TUNING_KEYS.some((key) => next[key] !== tuning[key])
    setTuning(next)
    if (!replay && animating) return
    const editedAt = performance.now()
    setLedger((current) => {
      if (!recapture) return { ...current, units: rearmUnits(current.units, editedAt, next.holdMs) }
      const reconciled = reconcileUnits([], current.value, next.releaseUnit, editedAt, next.holdMs, current.nextId)
      return { ...current, units: reconciled.units, nextId: reconciled.nextId }
    })
  }, [animating, tuning])

  const reset = useCallback(() => {
    setEffects(defaultPlumeEffects)
    setTuning(plumeTuning)
    setLedger((current) => {
      const reconciled = reconcileUnits([], current.value, plumeTuning.releaseUnit,
        performance.now(), plumeTuning.holdMs, current.nextId)
      return { ...current, units: reconciled.units, nextId: reconciled.nextId }
    })
  }, [])

  // A visitor with a mouse or trackpad can type at once, after the opening
  // line. A touch visitor is left alone: focus there opens the keyboard over
  // the stage before they have seen it.
  useEffect(() => {
    const input = field.current
    const pointerCanHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches
    if (!input || !pointerCanHover) return
    input.focus({ preventScroll: true })
    input.setSelectionRange(input.value.length, input.value.length)
  }, [])

  // A text field matches :focus-visible on a click as well, so the ring
  // follows how focus arrived: a key press shows it; a press or the load
  // focus above does not.
  const [keyboardFocus, setKeyboardFocus] = useState(false)
  const lastInput = useRef<'key' | 'pointer'>('pointer')
  useEffect(() => {
    const noteKey = () => { lastInput.current = 'key' }
    const notePointer = () => { lastInput.current = 'pointer' }
    window.addEventListener('keydown', noteKey, true)
    window.addEventListener('pointerdown', notePointer, true)
    return () => {
      window.removeEventListener('keydown', noteKey, true)
      window.removeEventListener('pointerdown', notePointer, true)
    }
  }, [])

  // The whole stage is the writing surface: a press on empty paper writes
  // into the field instead of moving focus to the page.
  const focusField = useCallback((event: React.PointerEvent<HTMLElement>) => {
    const pressedPaper = event.target === event.currentTarget
    if (!pressedPaper || !field.current) return
    event.preventDefault()
    field.current.focus({ preventScroll: true })
  }, [])

  const noteReleases = useCallback((next: ReadonlyMap<string, Release>) => {
    setReleased((current) => new Map([...current, ...next]))
  }, [])

  // The parked capture lives outside this page's DOM ancestry. Carry the
  // same type values on every copy rather than relying on inherited styles.
  const typeStyle: PlumeStyle = {
    '--plume-font-family': FONT_FAMILIES[tuning.fontFamily],
    '--plume-type-scale': tuning.typeScale,
    '--plume-font-weight': tuning.fontWeight,
    '--plume-line-height': tuning.lineHeight,
    '--plume-letter-spacing': `${tuning.letterSpacing}em`,
    '--plume-ink': tuning.inkColor,
  }
  const pageStyle: PlumeStyle = {
    ...typeStyle,
    '--plume-text-width': `${tuning.textWidth}px`,
    '--plume-ghost-opacity': tuning.ghostOpacity,
    '--plume-ghost-blur': `${tuning.ghostBlur}px`,
    backgroundColor: tuning.backgroundColor,
  }
  const captureContent = (
    <PlumeCopy
      value={ledger.value}
      units={ledger.units}
      scrollTop={scrollTop}
      capture
      phaseOf={phaseOf}
      typeStyle={typeStyle}
    />
  )
  return (
    <main
      className="plume-page"
      style={pageStyle}
      data-degraded={!supported || undefined}
      data-afterglow={effects.afterglow || undefined}
      onPointerDown={focusField}
    >
      <section className="plume-work" aria-label="evaporating writing surface">
        <div ref={sheet} className="plume-sheet" data-keyboard-focus={keyboardFocus || undefined}>
          {/* The retained text sizes the centered field even after its ink
              fades. The final zero-width glyph preserves a trailing line. */}
          <div className="plume-measure plume-copy" style={typeStyle} aria-hidden="true">{ledger.value}{'\u200B'}</div>
          <PlumeCopy
            value={ledger.value}
            units={ledger.units}
            scrollTop={scrollTop}
            capture={false}
            phaseOf={phaseOf}
            typeStyle={typeStyle}
          />
          <textarea
            ref={field}
            className="plume-input plume-copy"
            style={typeStyle}
            value={ledger.value}
            onChange={(event) => changeText(event.target.value, event.target.selectionEnd)}
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            onFocus={() => setKeyboardFocus(lastInput.current === 'key')}
            onBlur={() => setKeyboardFocus(false)}
            aria-label="Write words that evaporate"
            aria-describedby="plume-note"
            maxLength={720}
            spellCheck={false}
            autoCapitalize="sentences"
          />
          <p id="plume-note" className="plume-note">What you type turns to particles a moment later.</p>
        </div>
      </section>

      {showChrome && <PlumeTweaks effects={effects} onToggle={toggle} onRestore={restore} onClear={clear}
        tuning={tuning} onTuningChange={changeTuning} onReset={reset}
        supported={supported} animating={animating} />}

      {supported && box ? (
        <>
          {/* The copy is written from the page's own field and cleared from the
              tweak panel — input that never lands on the captured content. */}
          <CaptureContent capture={inkCapture} size={[box.width, box.height]} live
            resolution={Math.min(3.4, Math.max(2, 3600 / box.width))}>
            {captureContent}
          </CaptureContent>

          <SurfaceCanvas
            id={PLUME_CANVAS_ID}
            softwareRendering="allow"
            className="plume-canvas"
            frameloop="demand"
            style={{ position: 'fixed', inset: 0 }}
            gl={{ alpha: true, antialias: false, depth: false }}
            camera={{ fov: FOV, position: [0, 0, 1000] }}
            onCreated={(state) => {
              state.gl.setClearAlpha(0)
              window.__r3f = state
            }}
          >
            <PlumeCamera />
            <PlumeFrames active={inFlight} />
            <PlumeParticles capture={inkCapture} box={box} units={ledger.units} due={due} clearCount={clearCount}
              sheet={sheet} durationMs={durationMs} effects={effects} tuning={tuning} draft={draft}
              onRelease={noteReleases} onInFlight={setInFlight} />
          </SurfaceCanvas>
        </>
      ) : null}

    </main>
  )
}