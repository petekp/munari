// Logo playground — six letters with changing fonts, colors and poses.
// This module owns the schedule, random seed, tuning panel and inspection API.
// Page and scene read the same letter state; the
// Surface protocol retains their presentation through each handoff.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  Surface,
  type SurfacePresentation,
  useCaptureSupport,
  useSurfaceHandle,
  useSurfaceStatus,
} from '@petepetrash/munari'
import { useLatest } from '../../lib/useLatest'
import { showChrome } from '../../bareMode'
import { useCarriedMotion } from '@petepetrash/munari/advanced'
import { logoRestClock } from './logoRest'
import {
  LOGO_DEFAULTS,
  beatPlan,
  makeRng,
  nextBeat,
  rollPose,
  seedWord,
  waveSteps,
  type BeatStep,
  type LetterPose,
  type LogoKnobs,
} from './logoLaw'
import {
  GRID,
  LogoScene,
  SEED0,
  WORD,
  ensureLogoFonts,
  type LetterBox,
  type WordMetrics,
} from './logoScene'
import { LogoLetterHTML } from './LogoLetterHTML'
import { letterTransform, logoMotionProgram, type LogoMotionSample } from './logoMotion'
import { Button, Slider } from '@/components/system'
import { TuningGroup, TuningPanel, copyKnobValues } from '@/components/TuningPanel'
import { SLIDERS } from './logoSliders'
import { TEXT_SCALE_MIN, TEXT_SCALE_STEP, useTextScaleMax } from './logoTextFit'
import './logo.css'

// ── the tweak panel ─────────────────────────────────────────────────────

/** The logo scene's probe handle: the shader gate walks the material states
 *  by setting knobs directly, independent of which rows the panel shows. */
export interface LogoProbeApi {
  setKnob: (key: keyof LogoKnobs, value: number) => void
}

// ── the page ────────────────────────────────────────────────────────────

// Tilt, squish and float at zero, so each letter's hop only translates and
// its drift leaves the page slot between device pixels. `?probe=upright`
// boots in this pose.
const UPRIGHT_POSE = { tilt: 0, squish: 0, float: 0 } satisfies Partial<LogoKnobs>

export function LogoApp() {
  useEffect(ensureLogoFonts, [])

  const [probe] = useState(() => new URLSearchParams(window.location.search).get('probe'))
  const [knobs, setKnobs] = useState<LogoKnobs>(() => (probe === 'upright' ? { ...LOGO_DEFAULTS, ...UPRIGHT_POSE } : LOGO_DEFAULTS))
  // Multiplies the stylesheet's responsive base (--logo-base) rather than
  // naming a px size, so the wordmark still answers the viewport at every
  // setting. Not a LogoKnob: those reach the shaders through a ref, and this
  // one never leaves the DOM. Everything downstream is em — slots, drift,
  // float amplitude — and the scene's twins size themselves from the fontPx
  // measured below, so this single number carries the whole scene.
  const [textScale, setTextScale] = useState(1)
  const [seed, setSeed] = useState(SEED0)
  // `?probe=still` boots with the conductor paused, so no beat re-rolls a
  // letter's pose mid-measurement. The shader-compile gate
  // (instruments/shader-compile/run.mjs) builds its materials on this
  // still page. `?probe=upright` boots paused too, in UPRIGHT_POSE.
  const [running, setRunning] = useState(() => probe !== 'still' && probe !== 'upright')
  const knobsRef = useLatest(knobs)
  const ambient = useSyncExternalStore(logoRestClock.subscribe, logoRestClock.active)
  useEffect(() => {
    logoRestClock.wake()
  }, [knobs])

  // The shader gate reaches materials the panel no longer exposes. Driving
  // knobs from here keeps its walk independent of panel layout: a hidden row
  // costs the gate nothing, where clicking a slider that stopped existing
  // passed while proving less.
  useEffect(() => {
    window.__logo = { setKnob: (key, value) => setKnobs((k) => ({ ...k, [key]: value })) }
    return () => {
      delete window.__logo
    }
  }, [])

  // The handoff is the library's now (this page is where it bled
  // first): six parts must each prove a post-draw color write, and the
  // float and the hop are carried (logoMotion.ts), which is what makes the
  // swap frame pixel-identical even mid-breath. The handle holds the phases,
  // the evidence gate, and the reversal rule; this page reads back what it
  // needs to dress the DOM.
  const supported = useCaptureSupport()
  const [view, setView] = useState<SurfacePresentation>('page')
  const [presented, setPresented] = useState<SurfacePresentation>('page')
  const [settledOn, setSettledOn] = useState<SurfacePresentation>('page')
  // A press before the blur pass is built waits for it on the page.
  const [fieldsReady, setFieldsReady] = useState(false)
  const markFieldsReady = useCallback(() => setFieldsReady(true), [])
  // Identity only. The view and the callbacks are stated once,
  // on the `<Surface>` that declares this handle.
  const surface = useSurfaceHandle('logo')
  // Capture support decides whether the scene mounts at all; the status also
  // turns unsupported when the mounted renderer cannot start, as with no GPU.
  const sceneReachable = useSurfaceStatus(surface).supported
  const request = useCallback((toScene: boolean) => {
    setView(toScene ? 'scene' : 'page')
  }, [])
  const inCrossing = view !== presented || view !== settledOn
  // Who shows the letters. The page keeps them until it actually lets
  // go, which is a draw, not a commit — so the phase the word wears is
  // read from the hold rather than from the request.
  const phase = presented === 'scene' ? 'gl' : inCrossing ? 'lifting' : 'page'

  const rRef = useRef(makeRng(SEED0))
  const [poses, setPoses] = useState<LetterPose[]>(() =>
    seedWord(WORD.length, makeRng(SEED0), knobs),
  )
  useEffect(() => {
    rRef.current = makeRng(seed)
    setPoses(seedWord(WORD.length, rRef.current, knobsRef.current))
  }, [seed, knobsRef])

  // One letter re-rolls against its own current pose AND both standing
  // neighbors — the constraint that keeps the word six distinct voices.
  const swapLetter = useCallback((i: number) => {
    setPoses((prev) => {
      const near = [prev[i - 1], prev[i + 1]].filter((p) => p !== undefined)
      const next = prev.slice()
      next[i] = rollPose(
        rRef.current,
        {
          fonts: [prev[i].font, ...near.map((p) => p.font)],
          colors: [prev[i].color, ...near.map((p) => p.color)],
          materialIndices: [prev[i].materialIndex, ...near.map((p) => p.materialIndex)],
        },
        knobsRef.current,
      )
      return next
    })
  }, [knobsRef])

  // Wave steps land on their own delays; the ids are kept so pausing (or
  // leaving the page) silences a sweep already in the air.
  const pending = useRef<number[]>([])
  const schedule = useCallback(
    (steps: BeatStep[]) => {
      for (const s of steps) {
        if (s.delay === 0) swapLetter(s.letter)
        else pending.current.push(window.setTimeout(() => swapLetter(s.letter), s.delay))
      }
    },
    [swapLetter],
  )

  // The conductor: a swung setTimeout chain, reading knobs through the
  // ref so dragging tempo never restarts the loop mid-phrase. It rests
  // during a crossing — a beat landing mid-handoff would put the page
  // letter and its twin mid-transition on different clocks, and the
  // swap frame would stop being pixel-identical. It rests with the rest
  // clock too, so an idle page schedules no beat.
  useEffect(() => {
    if (!running || inCrossing || !ambient) return
    let beat = 0
    const tick = () => {
      schedule(beatPlan(rRef.current, WORD.length, knobsRef.current))
      beat = window.setTimeout(tick, nextBeat(rRef.current, knobsRef.current))
    }
    beat = window.setTimeout(tick, nextBeat(rRef.current, knobsRef.current))
    return () => {
      clearTimeout(beat)
      pending.current.forEach(clearTimeout)
      pending.current = []
    }
  }, [running, inCrossing, ambient, seed, schedule, knobsRef])

  // Idle float: per-letter period and phase rolled once per take, so six
  // letters breathe out of step instead of pumping in unison.
  const floats = useMemo(() => {
    const r = makeRng(seed ^ 0x9e3779b9)
    return WORD.split('').map(() => ({
      dur: 2600 + r() * 2400,
      delay: -r() * 2600,
    }))
  }, [seed])

  // The float and the hop are CARRIED (useCarriedMotion): one clock owns
  // them, the page writes each sample to the slots and letters and the
  // meshes read the same sample, so a crossing never waits for them — the
  // letters keep breathing and hopping straight through the swap in both
  // directions (decisions.md #30).
  const slotRefs = useRef<(HTMLElement | null)[]>([])
  const letterRefs = useRef<(HTMLElement | null)[]>([])
  const posesRef = useLatest(poses)
  const writeSample = useCallback((sample: LogoMotionSample) => {
    slotRefs.current.forEach((el, i) => {
      if (el) el.style.transform = `translateY(${sample.float[i]}em)`
    })
    letterRefs.current.forEach((el, i) => {
      const hop = sample.hops[i]
      if (el && hop) el.style.transform = letterTransform(hop)
    })
  }, [])
  // While the scene presents, the page letters are hidden and the meshes read
  // the sample themselves, so the page skips the twelve style writes that
  // would wake the page slots' device-grid hook every frame.
  // syncPresented writes the current sample when the page takes the word back.
  const presentedRef = useRef<SurfacePresentation>('page')
  const motion = useCarriedMotion(
    useMemo(
      () => logoMotionProgram({ floats, poses: posesRef, floatAmplitude: () => knobsRef.current.float }),
      [floats, posesRef, knobsRef],
    ),
    useCallback((sample: LogoMotionSample) => {
      if (presentedRef.current !== 'scene') writeSample(sample)
    }, [writeSample]),
    { clock: logoRestClock },
  )

  // ── measurement for scene mode ──
  // The word is measured for exactly two numbers — its viewport origin
  // and its resolved font-size — and every center is COMPUTED from the
  // same grid the page renders (slotLayout, in em). Reading centers
  // back through offsetLeft/offsetWidth loses the truth: those APIs are
  // integers by spec while the 9vw font-size makes the real geometry
  // fractional, and the stacked rounding stood each twin up to ~1 CSS
  // px (two device px on Retina) off its letter — a visible up-and-
  // sideways step at the swap frame (2026-08-13).
  const wordRef = useRef<HTMLDivElement>(null)
  const textScaleMax = useTextScaleMax(wordRef, GRID.width, textScale)
  const shownTextScale = Math.min(textScale, textScaleMax)
  const canvasRef = useRef<HTMLDivElement>(null)
  const syncPresented = useCallback((next: SurfacePresentation) => {
    // The hold changes inside a renderer frame. React state commits later,
    // which left one frame where the canvas had stopped writing but the page
    // letters were still hidden. Put the two CSS ownership flags on their
    // elements synchronously, then let React record the same state.
    if (wordRef.current) wordRef.current.dataset.phase = next === 'scene' ? 'gl' : 'page'
    if (canvasRef.current) canvasRef.current.dataset.holds = String(next === 'scene')
    presentedRef.current = next
    if (next !== 'scene') writeSample(motion.sample())
    setPresented(next)
  }, [writeSample, motion])
  const [metrics, setMetrics] = useState<WordMetrics | null>(null)
  const lastKey = useRef('')
  const measure = useCallback(() => {
    const word = wordRef.current
    if (!word) return
    const wr = word.getBoundingClientRect()
    const fontPx = parseFloat(getComputedStyle(word).fontSize)
    const pad = Math.round(fontPx * 0.45)
    // Slots sit at top: 0 with height 1em, so every vertical center is
    // 0.5em below the word's own top — no per-letter reads at all.
    const boxes: LetterBox[] = GRID.slots.map((slot) => {
      const w = Math.ceil((slot.width * fontPx + pad * 2) / 16) * 16
      const h = Math.ceil((fontPx + pad * 2) / 16) * 16
      const slotX = wr.left + slot.left * fontPx
      const insetX = (slot.width * fontPx - w) / 2
      const insetY = (fontPx - h) / 2
      return { cx: slotX + insetX + w / 2, cy: wr.top + insetY + h / 2, slotX, slotY: wr.top, insetX, insetY, w, h }
    })
    const key = `${fontPx}|${boxes
      .map((b) => `${b.cx.toFixed(2)},${b.cy.toFixed(2)},${b.w},${b.h}`)
      .join(' ')}`
    if (key === lastKey.current) return
    lastKey.current = key
    setMetrics({ fontPx, boxes })
  }, [])
  // The grid only moves when the viewport does (the word's font-size is
  // a clamp on vw) — but re-measuring after every commit is cheap with
  // the key dedupe, and it makes the lift's first frame correct
  // without ordering assumptions.
  useLayoutEffect(() => {
    if (supported) measure()
  })
  useEffect(() => {
    if (!supported) return
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [supported, measure])

  const setKnob = (key: keyof LogoKnobs, value: number) =>
    setKnobs((k) => ({ ...k, [key]: value }))
  const copyKnobs = () => copyKnobValues(JSON.stringify(knobs, null, 2))

  return (
    <div className="logo-page">
      <Surface.Root surface={surface} inScene={view === 'scene' && fieldsReady} canvasId="logo" onPresentationChange={syncPresented} onMotionComplete={setSettledOn}>
      <div className="logo-plate">
        <div className="logo-page-copy">
          <div
          className="logo-word"
          ref={wordRef}
          // The protocol phase, worn on the DOM: logo.css keys letter
          // visibility off it, and an instrument can read it to know
          // when a crossing is mid-air.
          data-phase={phase}
          // React writes this during the commit, so the layout effect that
          // measures fontPx below reads the new size in the same frame —
          // an effect that set it afterwards would leave the twins one
          // commit behind, at the wrong size for a frame after every step.
          style={{ width: `${GRID.width}em`, fontSize: `calc(var(--logo-base) * ${shownTextScale})` }}
        >
          {WORD.split('').map((ch, i) => (
            <span
              key={i}
              className="logo-slot"
              // The carrier writes this slot's transform every frame —
              // the float never pauses for a crossing, because the
              // meshes are reading the same sample it is writing.
              ref={(el) => {
                slotRefs.current[i] = el
              }}
              style={{
                left: `${GRID.slots[i].left}em`,
                width: `${GRID.slots[i].width}em`,
              }}
            >
              <span
                className="logo-letter"
                // The carrier writes this transform every frame. Seeded once
                // here so the first paint does not wait a frame for it.
                ref={(el) => {
                  letterRefs.current[i] = el
                  if (el && !el.style.transform) el.style.transform = letterTransform(motion.sample().hops[i] ?? poses[i])
                }}
                style={{ flexShrink: 0 }}
              >
                <LogoLetterHTML index={i} text={ch} pose={poses[i]} box={metrics?.boxes[i]} fontPx={metrics?.fontPx} />
              </span>
            </span>
          ))}
          </div>
          {/* The demo's one essential action, so it stays on the stage under
              the word it moves rather than inside the closed Tweaks panel.
              Naming both renderers states which one owns the pixels right
              now. A flip mid-crossing reverses the crossing, never skips it
              (crossingRequest, in the library), so both buttons stay live
              while one is in flight. `data-renderer` is the probes' handle.
              Only where there is a second renderer to name: without the
              trial the 3D button offered a destination nothing could reach,
              and react-three-fiber's `onCreated` later fired against an
              unmounted wrapper, throwing (2026-08-23). With no GPU the
              renderer refuses after mounting, and 3D did nothing when
              pressed (gate:no-gpu, 2026-12-20). */}
          {sceneReachable && (
            <div className="logo-renderer" role="group" aria-label="Renderer" data-ground="ink">
              <Button variant={view === 'page' ? 'solid' : 'outline'} compact data-renderer="html" aria-pressed={view === 'page'} onClick={() => request(false)}>
                HTML
              </Button>
              <Button variant={view === 'scene' ? 'solid' : 'outline'} compact data-renderer="gl" aria-pressed={view === 'scene'} onClick={() => request(true)}>
                3D
              </Button>
            </div>
          )}
        </div>
      </div>

      {supported && metrics && (
        <LogoScene
          poses={poses}
          metrics={metrics}
          knobs={knobsRef}
          surface={surface}
          presented={presented}
          canvasRef={canvasRef}
          carried={motion.sample}
          solid={knobs.extrude > 0}
          onFieldsReady={markFieldsReady}
        />
      )}

      </Surface.Root>
      {showChrome && <TuningPanel title="Wordmark" side="right" zIndex={200} ground="ink" onCopy={copyKnobs}>
        <TuningGroup title="Letters" initialState="open">
          <div className="logo-panel-row">
            <Button variant="outline" compact onClick={() => setRunning((v) => !v)}>{running ? 'Pause' : 'Play'}</Button>
            <Button variant="outline" compact onClick={() => schedule(waveSteps(rRef.current, WORD.length))}>Wave</Button>
            <Button variant="outline" compact onClick={() => setSeed(Math.floor(Math.random() * 2 ** 31))}>Reroll</Button>
          </div>
          <Slider label="Text size" unit="×" min={TEXT_SCALE_MIN} max={textScaleMax} step={TEXT_SCALE_STEP} value={shownTextScale} onChange={setTextScale} />
        </TuningGroup>
        <TuningGroup title="Material and light" initialState="open">
          {SLIDERS.map((s) => (
            <Slider
              key={s.key}
              label={s.label}
              min={s.min}
              max={s.max}
              step={s.step}
              value={knobs[s.key]}
              disabled={s.sceneOnly && !sceneReachable}
              onChange={(value) => {
                // These knobs change only the 3D letters, so a drag on the
                // page lifts the word and shows the change it asked for.
                if (s.sceneOnly && view === 'page') request(true)
                setKnob(s.key, value)
              }}
            />
          ))}
        </TuningGroup>
      </TuningPanel>}

    </div>
  )
}
