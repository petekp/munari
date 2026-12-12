// Glass comparison — the four glass presets, each in two tints, over a
// backdrop Surface that the glass bends, under one key light the page drags
// (?scene=material-finishes&compare=glass). With &finish=<id>&count=<n> the
// page shows n cards of one finish over the same backdrop instead, so a
// glass finish's cost can be measured against another finish on the same
// page; &bare hides the captions.
//
// The law: a glass finish shows only what the canvas drew before it, so the
// backdrop is a Surface mounted before the cards in the same WebGPU canvas,
// and the page behind the canvas is never bent.
//
// Ownership: `@petepetrash/munari/gpu` builds and lights the glass; this
// module owns the backdrop, the cards, and the light handle.

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import {
  Surface,
  SurfaceCanvas,
  requestGpuFrame,
  supportsCapture,
  type GpuRenderer,
  type SurfaceFinish,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import { finishes, inks, type FinishPreset } from './recipe/finishes'
import { keyLight, lightingOf, startStudio, studio, windowSize } from './materialFinishesTuning'

interface GlassLook {
  readonly preset: FinishPreset
  readonly label: string
  readonly tint: string
  readonly ink: string
}

const GLASS_LOOKS: readonly GlassLook[] = [
  { preset: 'glass-clear', label: 'Clear', tint: '#eef4f1', ink: '#15181c' },
  { preset: 'glass-clear', label: 'Clear, bottle green', tint: '#a9d8bd', ink: '#15181c' },
  { preset: 'glass-cobalt', label: 'Tinted, cobalt', tint: '#3d6fd6', ink: '#f5f2ee' },
  { preset: 'glass-cobalt', label: 'Tinted, amber', tint: '#d98a2b', ink: '#15181c' },
  { preset: 'glass-frosted', label: 'Frosted', tint: '#f2f4f6', ink: '#15181c' },
  { preset: 'glass-frosted', label: 'Frosted, rose', tint: '#f0bcc8', ink: '#15181c' },
  { preset: 'glass-crystal', label: 'Crystal', tint: '#f7f7fa', ink: '#15181c' },
  { preset: 'glass-crystal', label: 'Crystal, violet', tint: '#b7a3ea', ink: '#15181c' },
]

const KEY_STEP = 0.02
const MAX_BENCH_CARDS = 12

function isPreset(value: string | null): value is FinishPreset {
  return value !== null && value in finishes
}

interface BenchCard {
  readonly finish: SurfaceFinish
  readonly ink: string
  readonly label: string
}

function readCards(): readonly BenchCard[] {
  const params = new URLSearchParams(window.location.search)
  const finish = params.get('finish')
  if (!isPreset(finish)) {
    return GLASS_LOOKS.map((look) => ({ finish: { ...finishes[look.preset], color: look.tint }, ink: look.ink, label: `${look.label} · ${look.preset} · ${look.tint}` }))
  }
  const count = Math.min(Math.max(Number(params.get('count') ?? 4) || 4, 1), MAX_BENCH_CARDS)
  return Array.from({ length: count }, () => ({ finish: finishes[finish], ink: inks[finish].ink, label: finish }))
}

function recordPresented(presentation: SurfacePresentation) {
  if (presentation === 'scene') (window.__glassPresented ??= []).push(performance.now())
}

type CardStyle = CSSProperties & { readonly '--mfg-ink': string }

function GlassCard({ canvasId, inScene, card, index }: { readonly canvasId: string; readonly inScene: boolean; readonly card: BenchCard; readonly index: number }) {
  const [added, setAdded] = useState(0)
  const style: CardStyle = { '--mfg-ink': card.ink }
  return (
    <figure className="mfg-item">
      <figcaption className="mfg-caption">{card.label}</figcaption>
      <Surface canvasId={canvasId} inScene={inScene} finish={card.finish} onPresentationChange={recordPresented}>
        <div className="mfg-card" style={style} data-glass-card={index}>
          <p className="mfg-label">Reading list</p>
          <h2 className="mfg-title">Field notes</h2>
          <p className="mfg-body">Small type stays legible at 13 px, and the button still takes a click.</p>
          <button type="button" className="mfg-button" onClick={() => setAdded((n) => n + 1)}>
            {added === 0 ? 'Save' : `Saved ${added}`}
          </button>
        </div>
      </Surface>
    </figure>
  )
}

function Backdrop({ canvasId, inScene }: { readonly canvasId: string; readonly inScene: boolean }) {
  return (
    <Surface canvasId={canvasId} inScene={inScene} pointerEvents="none">
      <div className="mfg-backdrop" aria-hidden>
        <div className="mfg-stripes" />
        <span className="mfg-disc mfg-disc--a" />
        <span className="mfg-disc mfg-disc--b" />
        <span className="mfg-disc mfg-disc--c" />
        <p className="mfg-poster mfg-poster--a">HTML, 3D, and Shaders, Unified.</p>
        <p className="mfg-poster mfg-poster--b">Retained text keeps its focus and its input.</p>
        <p className="mfg-poster mfg-poster--c">0123456789 — ABCDEFGHIJKLM</p>
      </div>
    </Surface>
  )
}

declare global {
  interface Window {
    /** Mean ms per frame over `batches` batches of `frames` back-to-back frames, timed to the GPU queue. */
    __glassBench?: (frames?: number, batches?: number) => Promise<readonly number[]>
    /** performance.now() when each card first presented in the canvas. */
    __glassPresented?: number[]
  }
}

function keyDelta(key: string): readonly [number, number] | null {
  switch (key) {
    case 'ArrowLeft': return [-KEY_STEP, 0]
    case 'ArrowRight': return [KEY_STEP, 0]
    case 'ArrowUp': return [0, -KEY_STEP]
    case 'ArrowDown': return [0, KEY_STEP]
    default: return null
  }
}

const CANVAS_ID = 'material-finishes-glass'

export function MaterialFinishesGlass({ onReady }: { readonly onReady?: () => void }) {
  const [supported] = useState(() => supportsCapture())
  const canvasId = CANVAS_ID
  const [cards] = useState(() => {
    startStudio('point')
    return readCards()
  })
  const bare = new URLSearchParams(window.location.search).has('bare')
  const handleRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const release = keyLight.subscribe(({ x, y }) => {
      const handle = handleRef.current
      if (!handle || x === null || y === null) return
      handle.style.left = `${x}px`
      handle.style.top = `${y}px`
    })
    return release
  }, [])

  useEffect(() => {
    return () => {
      delete window.__glassBench
    }
  }, [])

  useEffect(() => {
    let alive = true
    void (document.fonts?.ready ?? Promise.resolve()).then(() => {
      if (alive) requestAnimationFrame(() => onReady?.())
    })
    return () => {
      alive = false
    }
  }, [onReady])

  const handleReady = (renderer: GpuRenderer) => {
    const device = renderer.device
    window.__glassBench = async (frames = 30, batches = 8) => {
      const results: number[] = []
      for (let batch = 0; batch < batches; batch++) {
        await device.queue.onSubmittedWorkDone()
        const start = performance.now()
        for (let frame = 0; frame < frames; frame++) {
          requestGpuFrame(canvasId)
          await new Promise<void>((r) => requestAnimationFrame(() => r()))
        }
        await device.queue.onSubmittedWorkDone()
        results.push((performance.now() - start) / frames)
      }
      return results
    }
  }

  const moveLight = (x: number, y: number) => {
    studio.keyX = Math.min(Math.max(x, 0), 1)
    studio.keyY = Math.min(Math.max(y, 0), 1)
    const { width, height } = windowSize()
    keyLight.set({ x: studio.keyX * width, y: studio.keyY * height })
  }
  const onHandlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onHandlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const { width, height } = windowSize()
    moveLight(event.clientX / width, event.clientY / height)
  }
  const onHandleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const delta = keyDelta(event.key)
    if (!delta) return
    event.preventDefault()
    moveLight(studio.keyX + delta[0], studio.keyY + delta[1])
  }

  return (
    <div className="mfg-page" data-bare={bare || undefined}>
      {supported && (
        <SurfaceCanvas
          softwareRendering="allow"
          id={canvasId}
          pointerMode="surfaces"
          frameloop="demand"
          style={{ position: 'fixed', inset: 0, zIndex: 10 }}
          lighting={lightingOf(false)}
          onReady={handleReady}
        />
      )}
      <Backdrop canvasId={canvasId} inScene={supported} />
      <main className="mfg-grid">
        {cards.map((card, index) => (
          <GlassCard key={index} canvasId={canvasId} inScene={supported} card={card} index={index} />
        ))}
      </main>
      {supported && (
        <button
          ref={handleRef}
          type="button"
          className="mf-light-handle"
          style={{ left: `${studio.keyX * 100}%`, top: `${studio.keyY * 100}%` }}
          aria-label="Studio light. Drag or use the arrow keys to move it over the cards."
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onKeyDown={onHandleKeyDown}
        >
          <span className="mf-light-dot" aria-hidden />
        </button>
      )}
    </div>
  )
}
