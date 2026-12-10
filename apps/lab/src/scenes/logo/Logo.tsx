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
} from 'react'
import {
  Surface,
  type SurfacePresentation,
  useCaptureSupport,
  useSurfaceHandle,
} from '@petepetrash/munari'
import { useCarriedMotion } from '@petepetrash/munari/advanced'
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
  LogoLetterHTML,
  type LetterBox,
  type WordMetrics,
} from './logoScene'
import { letterTransform, logoMotionProgram, type LogoMotionSample } from './logoMotion'
import { Button, Slider } from '@/components/system'
import { TuningGroup, TuningPanel } from '@/components/TuningPanel'
import './logo.css'

// ── the tweak panel ─────────────────────────────────────────────────────

// The panel shows the subset of LogoKnobs still being tuned by eye. The
// settled ones ship at LOGO_DEFAULTS and move in logoLaw.ts; adding a row
// back here exposes one again. The shader gate drives knobs through
// `window.__logo` rather than this list, so hiding a row cannot silently
// drop a material from its walk.
const SLIDERS: {
  key: keyof LogoKnobs
  label: string
  min: number
  max: number
  step: number
  sceneOnly?: boolean
}[] = [
  // 0.9, not 1: gloss becomes fx, the mix weight in
  // `mix(base.rgb, aces(lit) * base.a, fx)` (logoNodes.ts). At exactly 1
  // the page's own texel leaves the blend and the letters render from
  // lighting alone, which comes up black (2026-08-15). The cap is on what
  // the panel can ask for; LogoKnobs still carries the full range.
  { key: 'gloss', label: 'Gloss', min: 0, max: 0.9, step: 0.05, sceneOnly: true },
  { key: 'polish', label: 'Polish', min: 0, max: 2, step: 0.05, sceneOnly: true },
  { key: 'sheen', label: 'Sheen', min: 0, max: 2, step: 0.05, sceneOnly: true },
  { key: 'irid', label: 'Iridescence', min: 0, max: 2, step: 0.05, sceneOnly: true },
  { key: 'glow', label: 'Glow', min: 0, max: 2, step: 0.05, sceneOnly: true },
  { key: 'jelly', label: 'Jelly', min: 0, max: 1, step: 0.05, sceneOnly: true },
  { key: 'prism', label: 'Prism', min: 0, max: 1, step: 0.05, sceneOnly: true },
  // Not 'relief px': the number is a gain referenced to 22, and the px
  // it buys are per-material (LogoKnobs.relief).
  { key: 'relief', label: 'Relief', min: 0, max: 60, step: 2, sceneOnly: true },
  { key: 'extrude', label: 'Extrude (px)', min: 0, max: 80, step: 2, sceneOnly: true },
  { key: 'lightYaw', label: 'Light yaw (°)', min: -80, max: 80, step: 1, sceneOnly: true },
  { key: 'lightPitch', label: 'Light pitch (°)', min: -45, max: 80, step: 1, sceneOnly: true },
  { key: 'key', label: 'Key light', min: 0, max: 2, step: 0.05, sceneOnly: true },
  { key: 'keySoft', label: 'Key softness', min: 0.2, max: 2, step: 0.05, sceneOnly: true },
  { key: 'room', label: 'Room light', min: 0, max: 2, step: 0.05, sceneOnly: true },
  { key: 'waveScale', label: 'Wave scale', min: 0.3, max: 3, step: 0.05, sceneOnly: true },
  { key: 'waveSpeed', label: 'Wave speed', min: 0, max: 3, step: 0.05, sceneOnly: true },
  { key: 'waveAngle', label: 'Wave angle (°)', min: -90, max: 90, step: 5, sceneOnly: true },
]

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
  const knobsRef = useRef(knobs)
  knobsRef.current = knobs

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
  // Identity only. The view and the callbacks are stated once,
  // on the `<Surface>` that declares this handle.
  const surface = useSurfaceHandle('logo')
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
    seedWord(WORD.length, makeRng(SEED0), LOGO_DEFAULTS),
  )
  useEffect(() => {
    rRef.current = makeRng(seed)
    setPoses(seedWord(WORD.length, rRef.current, knobsRef.current))
  }, [seed])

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
  }, [])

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
  // swap frame would stop being pixel-identical.
  useEffect(() => {
    if (!running || inCrossing) return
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
  }, [running, inCrossing, seed, schedule])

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
  const posesRef = useRef(poses)
  posesRef.current = poses
  const reduced = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)'), [])
  const motion = useCarriedMotion(
    useMemo(
      () => logoMotionProgram({ floats, poses: posesRef, floatAmplitude: () => knobsRef.current.float, reduced }),
      [floats, reduced],
    ),
    useCallback((sample: LogoMotionSample) => {
      slotRefs.current.forEach((el, i) => {
        if (el) el.style.transform = `translateY(${sample.float[i]}em)`
      })
      letterRefs.current.forEach((el, i) => {
        const hop = sample.hops[i]
        if (el && hop) el.style.transform = letterTransform(hop)
      })
    }, []),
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
  const canvasRef = useRef<HTMLDivElement>(null)
  const syncPresented = useCallback((next: SurfacePresentation) => {
    // The hold changes inside a renderer frame. React state commits later,
    // which left one frame where the canvas had stopped writing but the page
    // letters were still hidden. Put the two CSS ownership flags on their
    // elements synchronously, then let React record the same state.
    if (wordRef.current) wordRef.current.dataset.phase = next === 'scene' ? 'gl' : 'page'
    if (canvasRef.current) canvasRef.current.dataset.holds = String(next === 'scene')
    setPresented(next)
  }, [])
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
  const copyKnobs = () => {
    const json = JSON.stringify(knobs, null, 2)
    console.log(json)
    void navigator.clipboard?.writeText(json).catch(() => {})
  }

  return (
    <div className="logo-page">
      <Surface.Root surface={surface} inScene={view === 'scene'} canvasId="logo" onPresentationChange={syncPresented} onMotionComplete={setSettledOn}>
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
          style={{ width: `${GRID.width}em`, fontSize: `calc(var(--logo-base) * ${textScale})` }}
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
        />
      )}

      </Surface.Root>
      <TuningPanel title="Wordmark" side="right" zIndex={200} ground="ink" onCopy={copyKnobs}>
        <TuningGroup title="Renderer" initialState="open">
          {/* The scene's subject, so it leads the panel: the same letters
              drawn by the page or by the 3D scene. Naming both renderers
              states which one owns the pixels right now, where a checkbox
              stated only the destination. A flip mid-crossing reverses the
              crossing, never skips it (crossingRequest, in the library), so
              both buttons stay live while one is in flight.
              `data-renderer` is the probe's handle: shader-compile walks the
              scene through both directions by name. */}
          {/* Only where there is a second renderer to name. Without the
              trial the 3D button offered a destination nothing could
              reach: the request mounted a Canvas whose frameloop never
              advanced, so react-three-fiber's `onCreated` stayed pending
              until the button was flipped back, then fired against the
              wrapper div it had just unmounted, throwing (2026-08-23). */}
          {supported && (
            <div className="logo-panel-row">
              <Button variant={view === 'page' ? 'solid' : 'outline'} compact data-renderer="html" aria-pressed={view === 'page'} onClick={() => request(false)}>
                HTML
              </Button>
              <Button variant={view === 'scene' ? 'solid' : 'outline'} compact data-renderer="gl" aria-pressed={view === 'scene'} onClick={() => request(true)}>
                3D
              </Button>
            </div>
          )}
          <div className="logo-panel-row">
            <Button variant="outline" compact onClick={() => setRunning((v) => !v)}>{running ? 'Pause' : 'Play'}</Button>
            <Button variant="outline" compact onClick={() => schedule(waveSteps(rRef.current, WORD.length))}>Wave</Button>
            <Button variant="outline" compact onClick={() => setSeed(Math.floor(Math.random() * 2 ** 31))}>Reroll</Button>
          </div>
          <Slider label="Text size" unit="×" min={0.5} max={2} step={0.05} value={textScale} onChange={setTextScale} />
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
              disabled={s.sceneOnly && phase === 'page'}
              onChange={(value) => setKnob(s.key, value)}
            />
          ))}
        </TuningGroup>
      </TuningPanel>

    </div>
  )
}
