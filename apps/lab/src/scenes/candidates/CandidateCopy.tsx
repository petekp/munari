// Candidate 6 — copy, as something leaving with you (`@petepetrash/munari/gpu`).
//
// Press Copy and the block itself lifts into WebGPU: an ElementSurface draws
// its copy in its place, and the scene's copy replaces it for the flight. The
// sheet tips, twists, and pulls into the cursor along a bowed arc, leaving a
// hole on the page, then the block grows back in place.
//
// The canvas sits inside the page's scroller, so the block and the canvas
// scroll together and the copy can be drawn where the page draws the block.

import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import {
  ElementSurface,
  Surface,
  SurfaceCanvas,
  requestGpuFrame,
  supportsCapture,
  type SurfaceFrameContext,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import { suckCopyManifest, type SuckCopyUniforms } from './suckCopy.material.gen'
import { tokenize } from './candidateTokens'
import { copyTuning } from './candidateTuning'

const CANVAS_ID = 'candidate-copy'

const SNIPPET = `<SurfaceCanvas />

<Surface inScene={selected}>
  <Card />
</Surface>`

interface FlightShape {
  twist: number
  arc: number
  swayX: number
  swayY: number
}

function rollShape(): FlightShape {
  const a = Math.random() * Math.PI * 2
  return {
    twist: (Math.random() < 0.5 ? -1 : 1) * (0.75 + Math.random() * 0.5),
    arc: 0.8 + Math.random() * 0.4,
    swayX: Math.cos(a),
    swayY: Math.sin(a),
  }
}

// The regeneration that fills the hole the flight leaves: back slow and out
// of focus, so the block reads as rebuilt rather than returned.
const REGROW: Keyframe[] = [{ opacity: 0, filter: 'blur(5px)' }, { opacity: 1, filter: 'blur(0px)' }]
const REGROW_MS = 360

export function CandidateCopy() {
  const [supported] = useState(() => supportsCapture())
  const [holder, setHolder] = useState<HTMLDivElement | null>(null)
  const cursorRef = useRef<[number, number]>([0, 0])
  const shapeRef = useRef<FlightShape>({ twist: 1, arc: 1, swayX: 1, swayY: 0 })
  const elapsedRef = useRef(0)
  const finishingRef = useRef(false)
  const regrowRef = useRef<Animation | null>(null)
  const flownRef = useRef(false)
  const [regrown, setRegrown] = useState(0)
  const [flying, setFlying] = useState(false)
  const [copies, setCopies] = useState(0)

  const track = useCallback((clientX: number, clientY: number) => {
    const el = holder
    if (!el) return
    const r = el.getBoundingClientRect()
    cursorRef.current = [clientX - (r.left + r.width / 2), r.top + r.height / 2 - clientY]
  }, [holder])

  useEffect(() => {
    if (!flying) return
    const move = (e: PointerEvent) => track(e.clientX, e.clientY)
    window.addEventListener('pointermove', move)
    return () => window.removeEventListener('pointermove', move)
  }, [flying, track])

  const copy = useCallback(
    (e: MouseEvent) => {
      // A block still growing back would be copied half transparent.
      regrowRef.current?.finish()
      shapeRef.current = rollShape()
      track(e.clientX, e.clientY)
      void navigator.clipboard?.writeText(SNIPPET).catch(() => undefined)
      setCopies((n) => n + 1)
      if (!supported) return
      elapsedRef.current = 0
      finishingRef.current = false
      setFlying(true)
      requestGpuFrame(CANVAS_ID)
    },
    [track, supported],
  )

  // The copy follows the block's mutations, not a script animation on it, so
  // the copy is rebuilt once the block has grown back.
  const onPresentationChange = useCallback((presentation: SurfacePresentation) => {
    if (presentation === 'scene') flownRef.current = true
    if (presentation !== 'page' || !flownRef.current || !holder) return
    flownRef.current = false
    const regrow = holder.animate(REGROW, { duration: REGROW_MS, easing: 'ease' })
    regrowRef.current = regrow
    void regrow.finished.then(() => setRegrown((n) => n + 1), () => undefined)
  }, [holder])

  const onFrame = useCallback(
    (ctx: SurfaceFrameContext<SuckCopyUniforms>) => {
      if (ctx.phase === 'page') return false
      if (ctx.presentation === 'scene') {
        elapsedRef.current += ctx.dtMs
      }
      const durationMs = Math.max(1, copyTuning.durationMs)
      const t = Math.min(1, elapsedRef.current / durationMs)
      const shape = shapeRef.current
      const span = Math.hypot(ctx.size[0], ctx.size[1])
      ctx.setUniforms({
        cursor: cursorRef.current,
        sway: [shape.swayX * copyTuning.sway, shape.swayY * copyTuning.sway],
        paramsA: [t, span, copyTuning.twist * shape.twist, copyTuning.arc * shape.arc],
        paramsB: [copyTuning.lag, copyTuning.diffuse, copyTuning.specPow, copyTuning.specGain],
      })
      if (t >= 1) {
        if (!finishingRef.current) {
          finishingRef.current = true
          queueMicrotask(() => setFlying(false))
        }
        return false
      }
      return true
    },
    [],
  )

  return (
    <div className="cand-page cand-page--center">
      {supported && (
        <SurfaceCanvas
          softwareRendering="allow"
          id={CANVAS_ID}
          pointerMode="surfaces"
          frameloop="demand"
          style={{ position: 'absolute', inset: 0, zIndex: 40, pointerEvents: 'none' }}
        />
      )}
      {supported && <Surface.Prewarm canvasId={CANVAS_ID} surfaces={[{ material: suckCopyManifest }]} />}
      <div className="cand-code-wrap">
        <div className="cand-code-bar">
          <span>Surface.tsx</span>
          <button type="button" className="cand-btn cand-btn--small" onClick={copy}>
            Copy
          </button>
        </div>
        <div ref={setHolder} className="cand-code-holder">
          <pre className="cand-code">
            <code>
              {tokenize(SNIPPET).map((t, i) => (
                <span key={i} data-tok={t.kind}>
                  {t.text}
                </span>
              ))}
            </code>
          </pre>
        </div>
        {supported && (
          <ElementSurface
            canvasId={CANVAS_ID}
            element={holder}
            inScene={flying}
            resolution={2}
            segments={[48, 32]}
            material={suckCopyManifest}
            onFrame={onFrame}
            onPresentationChange={onPresentationChange}
            refreshKey={regrown}
          />
        )}
      </div>
      <p className="cand-hint">
        Copied {copies} {copies === 1 ? 'time' : 'times'}. Move the mouse or
        slide a finger while it runs and the block follows, then watch it grow
        back in place.
      </p>
    </div>
  )
}
