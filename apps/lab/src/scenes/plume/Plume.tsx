// Plume — a native writing field whose ink leaves as weather.
//
// The law: the textarea owns value, caret, selection, focus and scroll. A
// plain DOM mirror owns readable pixels. A separate parked mirror supplies
// immutable ink to one GPU cloud after a word's hold expires. No renderer
// is asked to imitate text editing.
//
// The fault behind the three layers, measured in docs/authoring.md: a focused
// field repaints its source about twice per second from caret blink alone.
// Keeping the field outside the capture preserves idle paint and prevents a
// shader from becoming the accessibility tree. Ownership: this file owns the
// React wiring and DOM. plumeLaw owns unit time, plumeCloud owns grains, and
// plumeNodes owns their motion.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  CaptureContent,
  useCaptureHandle,
  useCaptureFrame,
  type CaptureHandle,
  SurfaceCanvas,
  useCaptureSupport,
  type SourceUvRect,
  useCanvasFrame,
  getCanvasViewport,
} from '@petepetrash/munari'
import { cameraDistance, screenToPlane } from '@petepetrash/munari/advanced'
import { showChrome } from '../../bareMode'
import { buildPlumeGrid, stampPlumeReleases, type PlumeGrid } from './plumeCloud'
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
import { createPlumeMaterial, createPlumeValues } from './plumeNodes'
import { PlumeReleaseBridge } from './plumeReleaseBridge'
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

interface TextLedger {
  readonly value: string
  readonly units: readonly TimedUnit[]
  readonly nextId: number
}

interface StageBox {
  readonly width: number
  readonly height: number
  readonly left: number
  readonly top: number
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  )
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!query) return
    const change = () => setReduced(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  return reduced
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

const PLUME_CANVAS_ID = 'plume'

function PlumeCamera() {
  // SAFETY: SurfaceCanvas receives a perspective camera below. r3f exposes
  // the common Camera base, so the authored camera kind is narrowed here.
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera
  const size = useThree((state) => state.size)
  useEffect(() => {
    camera.fov = FOV
    camera.position.set(0, 0, cameraDistance(size.height, FOV))
    camera.near = 1
    camera.far = camera.position.z * 3
    camera.updateProjectionMatrix()
  }, [camera, size.height])
  return null
}

interface PlumeMaterialProps {
  readonly texture: THREE.Texture
  readonly grid: PlumeGrid
  readonly durationMs: number
  readonly reduced: boolean
  readonly effects: PlumeEffects
  readonly tuning: PlumeTuning
  readonly draft: React.RefObject<THREE.Vector2>
}

function PlumeMaterial({ texture, grid, durationMs, reduced, effects, tuning, draft }: PlumeMaterialProps) {
  const invalidate = useThree((state) => state.invalidate)
  const [values] = useState(() => createPlumeValues(grid))
  const material = useMemo(() => createPlumeMaterial(texture, values), [texture, values])
  useEffect(() => () => material.dispose(), [material])

  // A new grid starts its wind from rest, as a fresh cloud does.
  useLayoutEffect(() => {
    values.grain.value.set(grid.cellWidth, grid.cellHeight)
    values.pitchUv.value.set(1 / grid.cols, 1 / grid.rows)
    values.draft.value.set(0, 0)
    invalidate()
  }, [grid, invalidate, values])

  // Sliders update the existing material, and ask for one frame when the
  // cloud is at rest; otherwise a demand canvas can show old values.
  useLayoutEffect(() => {
    values.duration.value = durationMs / 1000
    values.stagger.value = tuning.staggerMs / 1000
    values.rise.value = tuning.rise
    values.spread.value = tuning.spread
    values.depth.value = tuning.depth
    values.turbulence.value = tuning.turbulence
    values.billow.value = tuning.billow
    values.shading.value = tuning.shading
    values.depthFog.value = tuning.depthFog
    values.turbulenceSpeed.value = tuning.turbulenceSpeed
    values.draftStrength.value = tuning.draftStrength
    values.particleSize.value = tuning.particleSize
    values.sizeVariation.value = tuning.sizeVariation
    values.particleGrowth.value = tuning.particleGrowth
    values.particleOpacity.value = tuning.particleOpacity
    values.particleSoftness.value = tuning.particleSoftness
    values.lifetimeVariation.value = tuning.lifetimeVariation
    values.sparkAmount.value = tuning.sparkAmount
    values.tint.value = tuning.tint
    values.wisps.value = effects.wisps ? 1 : 0
    values.draftOn.value = effects.draft ? 1 : 0
    values.reduced.value = reduced ? 1 : 0
    values.embers.value = effects.embers && !reduced ? 1 : 0
    values.smoke.value.set(tuning.particleColor)
    values.ember.value.set(tuning.sparkColor)
    values.paper.value.set(tuning.backgroundColor)
    invalidate()
  }, [durationMs, effects, invalidate, material, reduced, tuning, values])

  useCanvasFrame((_, dt) => {
    values.time.value = performance.now() / 1000
    values.draft.value.lerp(draft.current, 1 - Math.exp(-tuning.draftDamping * dt))
  })

  return <primitive object={material} attach="material" />
}

function sameIds(current: ReadonlySet<string>, next: ReadonlySet<string>): boolean {
  if (current.size !== next.size) return false
  for (const id of next) if (!current.has(id)) return false
  return true
}

function PlumeParticles({ capture, box, ids, onAnchors, ...material }: Omit<PlumeMaterialProps, 'texture'> & {
  capture: CaptureHandle
  box: NonNullable<ReturnType<typeof useStageBox>>
  ids: readonly string[]
  onAnchors: (anchors: Readonly<Record<string, SourceUvRect>>) => void
}) {
  const frames = useCaptureFrame(capture)
  const mesh = useRef<THREE.Mesh>(null)
  const invalidate = useThree((state) => state.invalidate)
  useCanvasFrame(() => {
    const view = getCanvasViewport(PLUME_CANVAS_ID)
    if (!mesh.current || !view) return
    screenToPlane(box.left + box.width / 2, box.top + box.height / 2, view, 0, mesh.current.position)
  })
  // A demand canvas draws only when asked, and a new box changes no prop R3F sees.
  useLayoutEffect(() => invalidate(), [invalidate, box])
  const frame = frames.get()
  if (!frame) return null
  return <mesh ref={mesh} frustumCulled={false} raycast={() => {}}>
    <primitive object={material.grid.geometry} attach="geometry" />
    <PlumeMaterial {...material} texture={frame.texture} />
    <PlumeReleaseBridge capture={capture} ids={ids} onAnchors={onAnchors} />
  </mesh>
}

export function PlumeApp() {
  const supported = useCaptureSupport()
  const reduced = useReducedMotion()
  const inkCapture = useCaptureHandle()
  const sheet = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const box = useStageBox(sheet)
  const draft = useRef(new THREE.Vector2())
  const [scrollTop, setScrollTop] = useState(0)
  const [effects, setEffects] = useState<PlumeEffects>(defaultPlumeEffects)
  const [tuning, setTuning] = useState<PlumeTuning>(plumeTuning)
  const [readyIds, setReadyIds] = useState<ReadonlySet<string>>(new Set())
  const readyIdsRef = useRef<ReadonlySet<string>>(new Set())
  const [paintedAnchors, setPaintedAnchors] = useState<Readonly<Record<string, SourceUvRect>> | null>(null)
  const [ledger, setLedger] = useState<TextLedger>(() => {
    const reconciled = reconcileUnits([], OPENING, plumeTuning.releaseUnit, performance.now(), plumeTuning.holdMs, 0)
    return { value: OPENING, units: reconciled.units, nextId: reconciled.nextId }
  })

  const durationMs = reduced ? tuning.reducedDurationMs : tuning.durationMs
  const now = useTimeline(ledger.units, durationMs)
  const phaseOf = useCallback(
    (unit: TimedUnit): UnitPhase => {
      const phase = unitPhase(unit, now, durationMs)
      // A delayed or failed capture keeps its DOM ink. Blank is never the
      // fallback for a visual enhancement.
      if (supported && phase !== 'held' && !readyIds.has(unit.id)) return 'held'
      return phase
    },
    [durationMs, now, readyIds, supported],
  )
  const animating = ledger.units.some((unit) => phaseOf(unit) === 'pluming')

  const grid = useMemo(
    () =>
      box
        ? buildPlumeGrid(box.width, box.height, tuning.pitch)
        : null,
    [box, tuning.pitch],
  )
  useEffect(() => () => grid?.geometry.dispose(), [grid])

  const unitIds = useMemo(() => ledger.units.map((unit) => unit.id), [ledger.units])
  const unitIdSignature = unitIds.join('\u0000')
  const releaseSignature = ledger.units
    .map((unit) => `${unit.id}:${unit.releaseAt.toFixed(2)}`)
    .join('\u0000')

  // An authored release time cannot predate the paint that supplies its
  // pixels. New anchors receive a full hold from their first usable painted
  // generation. This also makes a slow cold capture show the intact word,
  // not reveal a cloud whose clock already ended offscreen.
  useEffect(() => {
    if (!paintedAnchors) return
    const previous = readyIdsRef.current
    const next = new Set(
      ledger.units.filter((unit) => paintedAnchors[unit.id] !== undefined).map((unit) => unit.id),
    )
    const newlyReady = ledger.units.some(
      (unit) => next.has(unit.id) && !previous.has(unit.id),
    )
    readyIdsRef.current = next
    setReadyIds((current) => (sameIds(current, next) ? current : next))
    if (!newlyReady) return
    const releaseAt = performance.now() + tuning.holdMs
    setLedger((current) => ({
      ...current,
      units: current.units.map((unit) =>
        next.has(unit.id) && !previous.has(unit.id)
          ? { ...unit, releaseAt: Math.max(unit.releaseAt, releaseAt) }
          : unit,
      ),
    }))
  }, [paintedAnchors, unitIdSignature, ledger.units, tuning.holdMs])

  // Stamping lives in the page owner, not in the tunneled presenter. A
  // Restore changes no unit IDs and no anchor boxes, so an anchor effect in
  // that other reconciler has no reason to run. This primitive signature is
  // the release transaction: every new clock reaches the existing buffer.
  useEffect(() => {
    if (!grid || !paintedAnchors) return
    stampPlumeReleases(grid, ledger.units, paintedAnchors)
  }, [grid, ledger.units, paintedAnchors, releaseSignature])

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

  // The whole stage is the writing surface: a press on empty paper writes
  // into the field instead of moving focus to the page.
  const focusField = useCallback((event: React.PointerEvent<HTMLElement>) => {
    const pressedPaper = event.target === event.currentTarget
    if (!pressedPaper || !field.current) return
    event.preventDefault()
    field.current.focus({ preventScroll: true })
  }, [])

  const noteAnchors = useCallback((anchors: Readonly<Record<string, SourceUvRect>>) => {
    setPaintedAnchors((current) => (current === anchors ? current : anchors))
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
      data-reduced={reduced || undefined}
      data-afterglow={effects.afterglow || undefined}
      onPointerDown={focusField}
    >
      <section className="plume-work" aria-label="evaporating writing surface">
        <div ref={sheet} className="plume-sheet">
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
        supported={supported} reduced={reduced} animating={animating} />}

      {supported && box && grid ? (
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
            <PlumeFrames active={animating} />
            <PlumeParticles capture={inkCapture} box={box} grid={grid} ids={unitIds}
              onAnchors={noteAnchors} durationMs={durationMs} reduced={reduced}
              effects={effects} tuning={tuning} draft={draft} />
          </SurfaceCanvas>
        </>
      ) : null}

    </main>
  )
}