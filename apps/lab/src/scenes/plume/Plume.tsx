// Plume — a native writing field whose ink leaves as weather.
//
// The law: the textarea owns value, caret, selection, focus and scroll. A
// plain DOM mirror owns readable pixels. A separate parked mirror supplies
// ink, copied once into the GPU pool in the frame a word's hold has expired
// and a capture shows it where the mirror does; the mirror hides it in that
// same frame, or while the field has focus leaves it faint in place, so the
// caret never sits among invisible letters. No renderer is asked to imitate
// text editing. Once every unit has gone, the page empties.
//
// The fault behind the three layers, measured in docs/authoring.md: a focused
// field repaints its source about twice per second from caret blink alone.
// Keeping the field outside the capture preserves idle paint and prevents a
// shader from becoming the accessibility tree. Ownership: this file owns the
// React wiring and DOM. plumeLaw owns unit time, plumeStage the page clock
// and stage box, plumeParticles owns when units release, plumePoolLaw owns
// release order and placement, plumeCloud owns grains and their ink, and
// plumeNodes owns their motion.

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
import { PixelPerfect } from '../../lib/PixelPerfect'
import { PlumeCopy, type PlumeStyle } from './plumeCopy'
import { useKeyboardFocus } from './plumeFocus'
import { useStageBox, useTimeline } from './plumeStage'
import {
  OPEN_HOLD,
  armOpenUnits,
  rearmUnits,
  reconcileUnits,
  unitPhase,
  type TimedUnit,
  type UnitPhase,
} from './plumeLaw'
import {
  PLUME_CANVAS_ID,
  PlumeParticles,
  type PlumeRig,
  type Release,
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

// A press on a control or in the tuning panel keeps its own behaviour; a
// press anywhere else on the page is a press on the paper.
const CHROME_SELECTOR = 'textarea, input, select, button, a, label, summary, [tabindex], [data-plume-controls]'

// Whitespace alone makes no unit, so it neither replaces the cleared text
// nor waits to be cleared.
function holdsText(value: string): boolean {
  return value.trim() !== ''
}

interface TextLedger {
  readonly value: string
  readonly units: readonly TimedUnit[]
  readonly nextId: number
}

export function PlumeApp() {
  const supported = useCaptureSupport()
  const inkCapture = useCaptureHandle()
  const sheet = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const baseline = useRef<HTMLSpanElement>(null)
  const draft = useRef(new THREE.Vector2())
  const [scrollTop, setScrollTop] = useState(0)
  const [effects, setEffects] = useState<PlumeEffects>(defaultPlumeEffects)
  const [tuning, setTuning] = useState<PlumeTuning>(plumeTuning)
  const box = useStageBox(sheet, baseline, tuning)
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

  // The open IME composition: where the replaced selection started, and how
  // much text follows it, which an IME leaves alone. An IME can compose over
  // text before the caret, so the composition's own start is not known.
  const composition = useRef<{ start: number, tail: number } | null>(null)
  // Where the selection started before the edit in flight, read at its
  // beforeinput: the change event sees only the caret the edit left. Undo,
  // redo, a drop and an autocorrect replacement change text away from the
  // selection, so they leave the caret as the only bound.
  const editStart = useRef<number | null>(null)
  // The sheet listens, so the field it replaces on each emptying is heard.
  // Chrome keeps one undo history per page: past the field's own steps,
  // Undo edits the panel's last number. A cancelled Undo stays on top of
  // that history, so cancelling it would block every later Undo.
  useEffect(() => {
    const host = sheet.current
    if (!host) return
    const noteStart = (event: InputEvent) => {
      const input = field.current
      if (event.target !== input || !input) return
      const editsAtSelection = !/^history|Drop$|^deleteByDrag$|^insertReplacementText$/.test(event.inputType)
      editStart.current = editsAtSelection ? input.selectionStart : null
    }
    host.addEventListener('beforeinput', noteStart)
    return () => host.removeEventListener('beforeinput', noteStart)
  }, [])
  // A selection in the field holds the page's emptying, so text selected to
  // copy or replace never vanishes under it. selectionchange arrives after
  // the selection moves, so the emptying reads the field itself; the state
  // only runs the emptying again once the selection closes.
  const [selecting, setSelecting] = useState(false)
  const selectionOpen = useCallback(() => {
    const input = field.current
    return input !== null && document.activeElement === input && input.selectionStart !== input.selectionEnd
  }, [])
  useEffect(() => {
    const note = () => setSelecting(selectionOpen())
    document.addEventListener('selectionchange', note)
    return () => document.removeEventListener('selectionchange', note)
  }, [selectionOpen])
  // The text the page last emptied, kept until committed text replaces it.
  // An IME's provisional text can still be cancelled, so it does not.
  const cleared = useRef('')
  const changeText = useCallback((value: string, caret: number) => {
    const open = composition.current
    if (!open && holdsText(value)) cleared.current = ''
    const holdMs = open ? OPEN_HOLD : tuning.holdMs
    const typedAt = editStart.current ?? caret
    editStart.current = null
    // A candidate can put the caret inside the composed text, all of which
    // is written, even letters that match the text it replaced.
    const start = open ? Math.min(typedAt, open.start) : typedAt
    const end = open ? Math.max(caret, value.length - open.tail) : caret
    setLedger((current) => {
      const reconciled = reconcileUnits(
        current.units,
        value,
        tuning.releaseUnit,
        performance.now(),
        holdMs,
        current.nextId,
        { before: current.value, start, end },
      )
      return { value, units: reconciled.units, nextId: reconciled.nextId }
    })
  }, [tuning.holdMs, tuning.releaseUnit])

  // The committed text is the event's: Safari and Firefox end a composition
  // before the input that removes a cancelled one from the field.
  const endComposition = useCallback((committed: string) => {
    composition.current = null
    if (holdsText(committed)) cleared.current = ''
    const endedAt = performance.now()
    setLedger((current) => ({ ...current, units: armOpenUnits(current.units, endedAt, tuning.holdMs) }))
  }, [tuning.holdMs])

  // Whenever script replaces the field's text, a new textarea takes it, so
  // Undo stops there: Chrome keeps a field's undo history when script sets
  // its value, and a new element starts with none. Kept, the old steps take
  // Undo and Redo presses with no visible change in this scene, and in a bare
  // textarea Redo writes the old text back (M2, 2026-12-17). Focus moves to
  // it if the old one had it. While the page has no focus it waits for the
  // window's return, so a framed scene never takes focus from the site
  // around it. A composition or edit open in the old element ends with it.
  const [fieldVersion, setFieldVersion] = useState(0)
  const refocus = useRef<'now' | 'on-return' | null>(null)
  const replaceField = useCallback(() => {
    composition.current = null
    editStart.current = null
    const focused = document.activeElement === field.current
    refocus.current = !focused ? null : document.hasFocus() ? 'now' : 'on-return'
    setFieldVersion((version) => version + 1)
    setScrollTop(0)
  }, [])
  useLayoutEffect(() => {
    const when = refocus.current
    refocus.current = null
    const focusField = () => field.current?.focus({ preventScroll: true })
    if (when === 'now') focusField()
    if (when !== 'on-return') return
    let timer = 0
    const focusOnReturn = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (!document.hasFocus()) return
        window.removeEventListener('focus', focusOnReturn)
        if (document.activeElement === document.body) focusField()
      })
    }
    window.addEventListener('focus', focusOnReturn)
    return () => {
      window.removeEventListener('focus', focusOnReturn)
      window.clearTimeout(timer)
    }
  }, [fieldVersion])

  // Restore, an effect switch, a tuning change and Reset all replay the
  // field's text, or once the page has emptied, the text it cleared. Text
  // taken from the clear is split again under the tuning of the moment.
  const replay = useCallback((next: PlumeTuning, resplit: boolean) => {
    const stashed = cleared.current
    cleared.current = ''
    if (!holdsText(ledger.value) && stashed !== '') replaceField()
    const at = performance.now()
    setLedger((current) => {
      const value = holdsText(current.value) ? current.value : stashed || current.value
      if (!resplit && value === current.value) {
        return { ...current, units: rearmUnits(current.units, at, next.holdMs) }
      }
      const reconciled = reconcileUnits([], value, next.releaseUnit, at, next.holdMs, current.nextId)
      return { value, units: reconciled.units, nextId: reconciled.nextId }
    })
  }, [ledger.value, replaceField])
  const restore = useCallback(() => replay(tuning, false), [replay, tuning])

  // Clear discards the text. The page's own emptying keeps it for a replay.
  const empty = useCallback((keep: boolean) => {
    cleared.current = keep ? ledger.value : ''
    replaceField()
    setLedger((current) => ({ ...current, value: '', units: [] }))
    setReleased(new Map())
    setClearCount((count) => count + 1)
    setSelecting(false)
  }, [ledger.value, replaceField])
  const clear = useCallback(() => empty(false), [empty])

  // Once every unit has gone, the page empties, so the next letter starts a
  // fresh centered line instead of landing among invisible ones. An open
  // composition and a selection hold it. It runs before paint, so no key
  // press lands between the render that finished the text and the emptying.
  const finished = ledger.units.length > 0 && !animating &&
    ledger.units.every((unit) => phaseOf(unit) === 'gone')
  useLayoutEffect(() => {
    if (!finished || composition.current) return
    if (selectionOpen()) setSelecting(true)
    else empty(true)
  }, [empty, finished, ledger, selecting, selectionOpen])

  const toggle = useCallback((key: keyof PlumeEffects) => {
    setEffects((current) => ({ ...current, [key]: !current[key] }))
    if (!animating) restore()
  }, [animating, restore])

  const changeTuning = useCallback((next: PlumeTuning) => {
    const recapture = CAPTURE_TUNING_KEYS.some((key) => next[key] !== tuning[key])
    const replays = recapture || REPLAY_TUNING_KEYS.some((key) => next[key] !== tuning[key])
    setTuning(next)
    if (!replays && animating) return
    replay(next, recapture)
  }, [animating, replay, tuning])

  const reset = useCallback(() => {
    setEffects(defaultPlumeEffects)
    setTuning(plumeTuning)
    replay(plumeTuning, true)
  }, [replay])

  const { keyboardFocus, noteFocus, noteBlur } = useKeyboardFocus(field)

  // The whole stage is the writing surface: a press on empty paper writes
  // into the field instead of moving focus to the page. The tuning panel is
  // not paper. A finger writes at the click, so a swipe opens no keyboard.
  const fingerPressed = useRef(false)
  const focusField = useCallback((event: React.MouseEvent<HTMLElement>) => {
    const pressedChrome = event.target instanceof Element && event.target.closest(CHROME_SELECTOR) !== null
    if (pressedChrome || !field.current) return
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
  const inkStyle: PlumeStyle = { ...typeStyle, '--plume-baseline-shift': `${box?.baselineShift ?? 0}px` }
  const pageStyle: PlumeStyle = {
    ...typeStyle,
    '--plume-text-width': `${tuning.textWidth}px`,
    '--plume-ghost-opacity': tuning.ghostOpacity,
    '--plume-ghost-blur': `${tuning.ghostBlur}px`,
    '--plume-trace-opacity': tuning.traceOpacity,
    backgroundColor: tuning.backgroundColor,
  }
  const captureContent = (
    <PlumeCopy
      value={ledger.value}
      units={ledger.units}
      scrollTop={scrollTop}
      capture
      phaseOf={phaseOf}
      typeStyle={inkStyle}
    />
  )
  return (
    <main
      className="plume-page"
      style={pageStyle}
      data-degraded={!supported || undefined}
      data-afterglow={effects.afterglow || undefined}
      onPointerDown={(event) => { fingerPressed.current = event.pointerType === 'touch'; if (!fingerPressed.current) focusField(event) }}
      onClick={(event) => { if (fingerPressed.current) focusField(event) }}
    >
      <section className="plume-work" aria-label="evaporating writing surface">
        <div ref={sheet} className="plume-sheet" data-keyboard-focus={keyboardFocus || undefined}>
          {/* The retained text sizes the centered field after its ink fades,
              until the page empties. The final zero-width glyph preserves a
              trailing line. */}
          <div className="plume-measure plume-copy" style={typeStyle} aria-hidden="true">{ledger.value}{'\u200B'}<span ref={baseline} className="plume-measure__baseline" /></div>
          <PlumeCopy
            value={ledger.value}
            units={ledger.units}
            scrollTop={scrollTop}
            capture={false}
            phaseOf={phaseOf}
            typeStyle={inkStyle}
          />
          <textarea
            key={fieldVersion}
            ref={field}
            className="plume-input plume-copy"
            style={inkStyle}
            value={ledger.value}
            // onChange skips an input event that leaves the value as it was,
            // such as a letter typed over the same evaporated letter, which
            // still writes new ink.
            onInput={(event) => changeText(event.currentTarget.value, event.currentTarget.selectionEnd)}
            onCompositionStart={(event) => {
              const input = event.currentTarget
              composition.current = { start: input.selectionStart, tail: input.value.length - input.selectionEnd }
            }}
            onCompositionEnd={(event) => endComposition(event.data)}
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            onFocus={noteFocus}
            onBlur={() => { noteBlur(); setSelecting(false) }}
            aria-label="Write words that evaporate"
            aria-describedby="plume-note"
            maxLength={720}
            spellCheck={false}
            autoCapitalize="sentences"
          />
          <p id="plume-note" className="plume-note">What you type turns to particles a moment later. Once it has all gone, the field empties.</p>
        </div>
      </section>

      {showChrome && <PlumeTweaks effects={effects} onToggle={toggle} onRestore={restore} onClear={clear}
        tuning={tuning} onTuningChange={changeTuning} onReset={reset}
        supported={supported} animating={animating} />}

      {supported && box ? (
        <>
          {/* The copy is written from the page's own field and cleared by the
              page or its tweak panel — input that never lands on the captured
              content. */}
          <CaptureContent capture={inkCapture} size={[box.width, box.height]} live>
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
            <PixelPerfect fov={FOV} />
            <PlumeParticles capture={inkCapture} box={box} units={ledger.units} released={released} due={due} clearCount={clearCount}
              sheet={sheet} durationMs={durationMs} effects={effects} tuning={tuning} draft={draft}
              onRelease={noteReleases} onInFlight={setInFlight} />
          </SurfaceCanvas>
        </>
      ) : null}

    </main>
  )
}