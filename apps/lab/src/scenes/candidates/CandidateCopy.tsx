// Candidate 6 — copy, as something leaving with you (`@petepetrash/munari/gpu`).
//
// Press Copy and a captured clone of the block lifts into WebGPU without
// disturbing the visible DOM: the sheet tips, twists, and pulls into the
// cursor along a bowed arc while the original stays live on the page (`exclusive={false}`).

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import {
  Surface,
  SurfaceCanvas,
  requestGpuFrame,
  supportsCapture,
  type SurfaceFrameContext,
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

export function CandidateCopy() {
  const [supported] = useState(() => supportsCapture())
  const holder = useRef<HTMLDivElement>(null)
  const cursorRef = useRef<[number, number]>([0, 0])
  const poseRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 })
  const shapeRef = useRef<FlightShape>({ twist: 1, arc: 1, swayX: 1, swayY: 0 })
  const elapsedRef = useRef(0)
  const finishingRef = useRef(false)
  const [size, setSize] = useState<readonly [number, number] | null>(null)
  const [flying, setFlying] = useState(false)
  const [gone, setGone] = useState(false)
  const [copies, setCopies] = useState(0)

  const measureHolder = useCallback(() => {
    const el = holder.current
    if (!el) return
    const r = el.getBoundingClientRect()
    if (r.width <= 0) return
    setSize((cur) => (cur && cur[0] === r.width && cur[1] === r.height ? cur : [r.width, r.height]))
    poseRef.current = {
      x: r.left + r.width / 2 - window.innerWidth / 2,
      y: window.innerHeight / 2 - (r.top + r.height / 2),
    }
  }, [])

  useLayoutEffect(() => {
    void document.fonts.ready.then(measureHolder)
    measureHolder()
    const el = holder.current
    if (!el) return
    const ro = new ResizeObserver(measureHolder)
    ro.observe(el)
    window.addEventListener('resize', measureHolder)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measureHolder)
    }
  }, [measureHolder])

  const track = useCallback((clientX: number, clientY: number) => {
    const el = holder.current
    if (!el) return
    const r = el.getBoundingClientRect()
    cursorRef.current = [clientX - (r.left + r.width / 2), r.top + r.height / 2 - clientY]
  }, [])

  useEffect(() => {
    if (!flying) return
    const move = (e: PointerEvent) => track(e.clientX, e.clientY)
    window.addEventListener('pointermove', move)
    return () => window.removeEventListener('pointermove', move)
  }, [flying, track])

  const copy = useCallback(
    (e: MouseEvent) => {
      measureHolder()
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
    [measureHolder, track, supported],
  )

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
      ctx.setPose({ x: poseRef.current.x, y: poseRef.current.y, z: 0 })
      ctx.setUniforms({
        cursor: cursorRef.current,
        sway: [shape.swayX * copyTuning.sway, shape.swayY * copyTuning.sway],
        paramsA: [t, span, copyTuning.twist * shape.twist, copyTuning.arc * shape.arc],
        paramsB: [copyTuning.lag, copyTuning.diffuse, copyTuning.specPow, copyTuning.specGain],
      })
      if (t >= 1) {
        if (!finishingRef.current) {
          finishingRef.current = true
          queueMicrotask(() => {
            setFlying(false)
            setGone(false)
          })
        }
        return false
      }
      return true
    },
    [],
  )

  const block = (
    <pre className="cand-code">
      <code>
        {tokenize(SNIPPET).map((t, i) => (
          <span key={i} data-tok={t.kind}>
            {t.text}
          </span>
        ))}
      </code>
    </pre>
  )

  return (
    <div className="cand-page cand-page--center">
      {supported && (
        <SurfaceCanvas
          softwareRendering="allow"
          id={CANVAS_ID}
          pointerMode="surfaces"
          frameloop="demand"
          style={{ position: 'fixed', inset: 0, zIndex: 40, pointerEvents: 'none' }}
        />
      )}
      <div className="cand-code-wrap">
        <div className="cand-code-bar">
          <span>Surface.tsx</span>
          <button type="button" className="cand-btn cand-btn--small" onClick={copy}>
            Copy
          </button>
        </div>
        <div ref={holder} className="cand-code-holder" data-gone={gone || undefined}>
          {block}
        </div>
        {supported && size && (
          <Surface
            canvasId={CANVAS_ID}
            exclusive={false}
            inScene={flying}
            size={size}
            resolution={2}
            segments={[48, 32]}
            placement="manual"
            pointerEvents="none"
            material={suckCopyManifest}
            onFrame={onFrame}
            onPresentationChange={(p) => setGone(p === 'scene')}
          >
            {block}
          </Surface>
        )}
      </div>
      <p className="cand-hint">
        Copied {copies} {copies === 1 ? 'time' : 'times'}. The block never
        actually left — move the mouse while it runs and the copy follows the
        cursor, then watch the original come back.
      </p>
    </div>
  )
}
