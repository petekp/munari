// Home seam — one live form beside the intro: flat on the page left
// of a seam the visitor drags, curled into the scene right of it.
//
// The scene takes the form while the seam is anywhere over it or within
// HANDOFF_REACH_PX of its right edge, so every handoff happens while the whole
// form is still flat and the scene copy draws exactly what the page drew. The
// curl starts only after the scene holds the form. Typing carries on across the
// seam because focus and value belong to the one element, never to a copy.
//
// Ownership: the curl law is homeSeamCurlLaw.ts and its lighting is
// homeSeamCurl.material.ts; this file owns the seam, the sweep and the form.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import {
  Surface,
  SurfaceCanvas,
  followPress,
  pageShadow,
  requestGpuFrame,
  useCaptureSupport,
  type FollowedPress,
  type SurfaceFrameContext,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import { homeSeamCurlManifest, type HomeSeamCurlUniforms } from './homeSeamCurl.material.gen'
import { SEAM_CURL, SEAM_MESH_SEGMENTS, curlPlace } from './homeSeamCurlLaw'

// Where the seam rests once the scene holds the form: a little right of its
// centre, so the curl shows before anyone touches it.
const REST_FRACTION = 0.58
// The seam first appears just right of the form, inside the handoff reach, so
// the scene takes a flat form and the curl then glides in.
const START_OUTSIDE_PX = 12
const HANDOFF_REACH_PX = 24
const GLIDE_MS = 1200
const SWEEP_PERIOD_MS = 7000
const SWEEP_OVERSHOOT_PX = 36
const KEY_STEP_PX = 12
// From the seam to the far end of its wider label: the gap home.css leaves, then "scene".
const LABEL_REACH_PX = 40
// Room for the curled side, which projects past the form's page box toward the viewer.
const CANVAS_OVERHANG = { position: 'absolute', inset: '-40px -72px' } as const
const FORM_EFFECTS = [pageShadow({ opacity: 0.16, blur: 14, elevationScale: 0.35 })]
const LIGHT_HEIGHT_PX = 520
const SPECULAR = 0.55

interface Box {
  readonly left: number
  readonly right: number
}

function preventFocusSteal(event: { preventDefault(): void }) {
  event.preventDefault()
}

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)

export function HomeSeam() {
  const canvasId = `home-seam-${useId()}`
  const supported = useCaptureSupport()
  const stageRef = useRef<HTMLDivElement>(null)
  const formBoxRef = useRef<HTMLDivElement>(null)
  const [stageWidth, setStageWidth] = useState(0)
  const [form, setForm] = useState<Box | null>(null)
  const [seamX, setSeamX] = useState<number | null>(null)
  const [sweeping, setSweeping] = useState(false)
  const [presentation, setPresentation] = useState<SurfacePresentation>('page')
  const [submitted, setSubmitted] = useState(false)
  // The glide in runs once, and never after the visitor has moved the seam.
  const [glided, setGlided] = useState(false)
  const seamRef = useRef(0)
  const pointerRef = useRef<{ x: number; y: number } | null>(null)

  useLayoutEffect(() => {
    const stage = stageRef.current
    const box = formBoxRef.current
    if (!stage || !box) return
    let lastForm: Box | null = null
    const measure = () => {
      const s = stage.getBoundingClientRect()
      const b = box.getBoundingClientRect()
      setStageWidth(s.width)
      const next = { left: b.left - s.left, right: b.right - s.left }
      const last = lastForm
      lastForm = next
      setForm(next)
      // The seam keeps its place on the form when the layout moves or resizes it.
      if (last && last.right > last.left) {
        const scale = (next.right - next.left) / (last.right - last.left)
        setSeamX((x) => x === null ? null : Math.max(0, Math.min(s.width, next.left + (x - last.left) * scale)))
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (form && seamX === null) setSeamX(form.right + START_OUTSIDE_PX)
  }, [form, seamX])

  useEffect(() => {
    if (seamX === null) return
    seamRef.current = seamX
    requestGpuFrame(canvasId)
  }, [seamX, canvasId])

  const restX = form ? form.left + (form.right - form.left) * REST_FRACTION : null
  const glideCanRun = !glided && presentation === 'scene'
  useEffect(() => {
    if (!glideCanRun || restX === null) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setSeamX(restX)
      setGlided(true)
      return
    }
    const from = seamRef.current
    const start = performance.now()
    let raf = 0
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / GLIDE_MS)
      setSeamX(from + (restX - from) * easeInOut(t))
      if (t < 1) raf = requestAnimationFrame(step)
      else setGlided(true)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [glideCanRun, restX])

  useEffect(() => {
    if (!sweeping || !form) return
    const from = form.left - SWEEP_OVERSHOOT_PX
    const to = form.right + SWEEP_OVERSHOOT_PX
    const start = performance.now()
    const phase0 = Math.acos(Math.max(-1, Math.min(1, 1 - (2 * (seamRef.current - from)) / (to - from))))
    let raf = 0
    const step = (now: number) => {
      const phase = phase0 + ((now - start) / SWEEP_PERIOD_MS) * Math.PI * 2
      setSeamX(from + ((1 - Math.cos(phase)) / 2) * (to - from))
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [sweeping, form])

  const clampSeam = useCallback((x: number) => Math.max(0, Math.min(stageWidth, x)), [stageWidth])
  const takeOver = () => {
    setSweeping(false)
    setGlided(true)
  }

  const press = useRef<FollowedPress | null>(null)
  useEffect(() => () => press.current?.cancel(), [])
  const onHandleDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || press.current) return
    const stage = stageRef.current
    if (!stage) return
    event.preventDefault()
    takeOver()
    const seamFromPointer = stage.getBoundingClientRect().left + seamRef.current - event.clientX
    press.current = followPress(event.nativeEvent, {
      move({ clientX }) {
        const box = stage.getBoundingClientRect()
        setSeamX(Math.max(0, Math.min(box.width, clientX + seamFromPointer - box.left)))
      },
      end() {
        press.current = null
      },
    })
    press.current.capture(event.currentTarget)
  }
  const onHandleKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta = event.key === 'ArrowLeft' ? -KEY_STEP_PX : event.key === 'ArrowRight' ? KEY_STEP_PX : 0
    if (delta === 0) return
    event.preventDefault()
    takeOver()
    setSeamX((x) => clampSeam((x ?? 0) + delta))
  }

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onMove = (event: globalThis.PointerEvent) => {
      pointerRef.current = { x: event.clientX, y: event.clientY }
      requestGpuFrame(canvasId)
    }
    stage.addEventListener('pointermove', onMove, { passive: true })
    return () => stage.removeEventListener('pointermove', onMove)
  }, [canvasId])

  const onFrame = useCallback((ctx: SurfaceFrameContext<HomeSeamCurlUniforms>) => {
    const stage = stageRef.current
    const rect = ctx.pageRect
    if (!stage || !rect) return false
    const stageLeft = stage.getBoundingClientRect().left
    const seamLocal = stageLeft + seamRef.current - (rect.left + rect.width / 2)
    const seamContent = seamLocal + ctx.size[0] / 2
    ctx.deform((x, y) => curlPlace(x, y, seamContent, SEAM_CURL.radius, SEAM_CURL.maxAngle))
    const vp = ctx.viewport
    const pointer = pointerRef.current ?? { x: rect.left - 60, y: rect.top - 120 }
    ctx.setUniforms({
      curl: [seamLocal, SEAM_CURL.radius, SEAM_CURL.maxAngle, 1],
      light: [pointer.x - vp.left - vp.width / 2, vp.height / 2 - (pointer.y - vp.top), LIGHT_HEIGHT_PX, SPECULAR],
    })
    return false
  }, [])

  const seamInReach = form !== null && seamX !== null && seamX < form.right + HANDOFF_REACH_PX
  const inScene = supported && seamInReach
  const seamShown = supported && seamX !== null
  const pageLabelFits = seamX !== null && seamX >= LABEL_REACH_PX
  const sceneLabelFits = seamX !== null && seamX <= stageWidth - LABEL_REACH_PX

  return (
    <figure className="home-seam" aria-label="A live form split by a seam" data-presentation={supported ? presentation : 'none'}>
      <div className="home-seam-stage" ref={stageRef}>
        {supported && (
          <SurfaceCanvas id={canvasId} pointerMode="surfaces" style={CANVAS_OVERHANG} />
        )}
        <div className="home-seam-form-box" ref={formBoxRef}>
          <Surface<HomeSeamCurlUniforms>
            canvasId={canvasId}
            inScene={inScene}
            material={homeSeamCurlManifest}
            segments={SEAM_MESH_SEGMENTS}
            effects={FORM_EFFECTS}
            onFrame={onFrame}
            onPresentationChange={setPresentation}
          >
            <form
              className="home-seam-form"
              onSubmit={(event) => {
                event.preventDefault()
                setSubmitted(true)
              }}
            >
              <label htmlFor={`${canvasId}-email`}>Your email</label>
              <div className="home-seam-row">
                <input
                  id={`${canvasId}-email`}
                  name="email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="you@example.com"
                  required
                />
                <button type="submit">Subscribe</button>
              </div>
              <p className="home-seam-note">{submitted ? 'Nothing was sent. This form is here to show the seam.' : 'A live form for this demo. Nothing is sent.'}</p>
            </form>
          </Surface>
        </div>
        {seamShown && (
          <div
            className="home-seam-handle"
            role="slider"
            tabIndex={0}
            aria-label="Seam between page and scene"
            aria-valuemin={0}
            aria-valuemax={Math.round(stageWidth)}
            aria-valuenow={Math.round(seamX)}
            style={{ transform: `translateX(${seamX}px)` }}
            onPointerDown={onHandleDown}
            onMouseDown={preventFocusSteal}
            onKeyDown={onHandleKey}
          >
            <span className="home-seam-label home-seam-label-page" data-fits={pageLabelFits}>page</span>
            <span className="home-seam-label home-seam-label-scene" data-fits={sceneLabelFits}>scene</span>
            <span className="home-seam-grip" aria-hidden />
          </div>
        )}
      </div>
      <figcaption className="home-seam-caption">
        {supported ? (
          <>
            <p>Drag the seam across the form and keep typing. Left of it the form is HTML on the page; right of it the same element curls in 3D.</p>
            <button type="button" className="m-touch-target" aria-pressed={sweeping} onMouseDown={preventFocusSteal} onClick={() => { setGlided(true); setSweeping((on) => !on) }}>
              {sweeping ? 'Stop sweep' : 'Sweep the seam'}
            </button>
          </>
        ) : (
          <p>This browser shows the form as plain HTML, which still takes typing.</p>
        )}
      </figcaption>
    </figure>
  )
}
