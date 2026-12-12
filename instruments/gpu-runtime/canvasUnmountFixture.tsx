// Canvas unmount fixture — a /gpu Surface declared beside its SurfaceCanvas,
// so the canvas can leave while the Surface stays mounted.
//
// `canvasUnmountCheck.mjs` serves this page in `gate:gpu`, unmounts the canvas
// while the scene holds the Surface, and records each frame after it.
// `surfaceUnmountCheck.mjs` unmounts the Surface instead, after a frame's draw.

import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { getGpuHostStats, Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

const id = 'canvas-unmount'
const params = new URLSearchParams(location.search)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const exclusive = params.get('exclusive') !== 'false'

interface SurfaceDeparture {
  readonly drawsBefore: number
  readonly drawsBeforePaint: number
  readonly cardConnected: boolean
}

const presentations: SurfacePresentation[] = []
let departAfterDraw: ((departure: SurfaceDeparture) => void) | null = null
const proof = {
  ready: false,
  presentations,
  request(_inScene: boolean) {},
  removeCanvas() {},
  removeSurface() {},
  /** Unmounts the Surface in a microtask after a frame's draw, as an onFrame-driven update does, and reports the canvas's draws before that paint. */
  removeSurfaceAfterDraw: () => new Promise<SurfaceDeparture>((resolve) => { departAfterDraw = resolve }),
  stats: () => getGpuHostStats(id),
}

function onFrame(): boolean {
  const resolve = departAfterDraw
  if (!resolve) return false
  departAfterDraw = null
  queueMicrotask(() => {
    const drawsBefore = proof.stats().renderCount
    proof.removeSurface()
    queueMicrotask(() => resolve({ drawsBefore, drawsBeforePaint: proof.stats().renderCount, cardConnected: Boolean(document.getElementById('card')) }))
  })
  return true
}
Object.assign(window, { canvasUnmountProof: proof })

function CanvasUnmountFixture() {
  const [inScene, request] = useState(false)
  const [canvas, setCanvas] = useState(true)
  const [surface, setSurface] = useState(true)
  proof.request = request
  proof.removeCanvas = () => flushSync(() => setCanvas(false))
  proof.removeSurface = () => flushSync(() => setSurface(false))
  return (
    <>
      <div style={{ margin: 48, width: 360 }}>
        {surface && <Surface canvasId={id} size={[360, 160]} inScene={inScene} exclusive={exclusive} onFrame={onFrame}
          onPresentationChange={presentation => proof.presentations.push(presentation)}>
          <div id="card" style={{ width: 360, height: 160, background: '#fffeef', padding: 16, boxSizing: 'border-box', font: '16px/1.4 sans-serif', color: '#111' }}>
            The quick brown fox jumps over the lazy dog while the scene holds this card.
          </div>
        </Surface>}
      </div>
      {canvas && (
        <SurfaceCanvas id={id} frameloop="demand" pointerMode="surfaces" softwareRendering="allow"
          style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }} onReady={() => { proof.ready = true }} />
      )}
    </>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The canvas unmount fixture needs a #root element')
createRoot(container).render(<CanvasUnmountFixture />)
