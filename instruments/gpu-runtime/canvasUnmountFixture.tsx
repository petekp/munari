// Canvas unmount fixture — a /gpu Surface declared beside its SurfaceCanvas,
// so the canvas can leave while the Surface stays mounted.
//
// `canvasUnmountCheck.mjs` serves this page in `gate:gpu`, unmounts the canvas
// while the scene holds the Surface, and records each frame after it.

import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { getGpuHostStats, Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

const id = 'canvas-unmount'
const params = new URLSearchParams(location.search)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const exclusive = params.get('exclusive') !== 'false'

const presentations: SurfacePresentation[] = []
const proof = {
  ready: false,
  presentations,
  request(_inScene: boolean) {},
  removeCanvas() {},
  stats: () => getGpuHostStats(id),
}
Object.assign(window, { canvasUnmountProof: proof })

function CanvasUnmountFixture() {
  const [inScene, request] = useState(false)
  const [canvas, setCanvas] = useState(true)
  proof.request = request
  proof.removeCanvas = () => flushSync(() => setCanvas(false))
  return (
    <>
      <div style={{ margin: 48, width: 360 }}>
        <Surface canvasId={id} size={[360, 160]} inScene={inScene} exclusive={exclusive}
          onPresentationChange={presentation => proof.presentations.push(presentation)}>
          <div id="card" style={{ width: 360, height: 160, background: '#fffeef', padding: 16, boxSizing: 'border-box', font: '16px/1.4 sans-serif', color: '#111' }}>
            The quick brown fox jumps over the lazy dog while the scene holds this card.
          </div>
        </Surface>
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
