// Frame step fixture — one Surface on each binding's canvas, recording how
// far each drawn frame advances the canvas clock.
//
// `frameStepCheck.mjs` serves this page in `gate:gpu` with ?binding=gpu for
// the /gpu SurfaceCanvas or ?binding=three for the three.js one. While
// `proof.busy` is set, each frame blocks the main thread for BUSY_MS and asks
// for the next frame, so the loop runs well below 30 frames a second. While
// `proof.drawing` is set, each frame asks for the next before it submits,
// without blocking; `framePacingCheck.mjs` serves both pages for that.

import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame, useThree } from '@react-three/fiber'
import { Surface as SceneSurface, SurfaceCanvas as SceneCanvas, useSurfaceDriver, type SurfacePresentation as ScenePresentation } from '@petepetrash/munari'
import { requestGpuFrame, Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari/gpu'

const id = 'frame-step'
const BUSY_MS = 70
const binding = new URLSearchParams(location.search).get('binding') === 'three' ? 'three' : 'gpu'

interface FrameRow { dtMs: number, atMs: number }
const frames: FrameRow[] = []
const presentations: Array<SurfacePresentation | ScenePresentation> = []
const proof = {
  binding,
  ready: false,
  busy: false,
  drawing: false,
  frames,
  presentations,
  wake() { requestGpuFrame(id) },
}
Object.assign(window, { frameStepProof: proof })

function record(dtMs: number) {
  frames.push({ dtMs, atMs: performance.now() })
  if (proof.drawing) {
    proof.wake()
    return false
  }
  if (!proof.busy) return false
  const until = performance.now() + BUSY_MS
  while (performance.now() < until) { /* block the frame */ }
  return true
}

const card = (
  <div id="card" style={{ width: 240, height: 120, background: '#fffeef', padding: 16, boxSizing: 'border-box', font: '16px/1.4 sans-serif', color: '#111' }}>
    Frame step
  </div>
)

function GpuFixture() {
  return (
    <>
      <div style={{ margin: 48, width: 240 }}>
        <Surface canvasId={id} size={[240, 120]} inScene onFrame={(ctx) => record(ctx.dtMs)}
          onPresentationChange={(presentation) => presentations.push(presentation)}>
          {card}
        </Surface>
      </div>
      <SurfaceCanvas id={id} frameloop="demand" pointerMode="surfaces" softwareRendering="allow"
        style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }} onReady={() => { proof.ready = true }} />
    </>
  )
}

function SceneDriver() {
  useSurfaceDriver((frame) => {
    record(frame.dtMs)
    return frame.target === 'scene' ? 1 : 0
  })
  return null
}

function SceneLoop() {
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => {
    proof.wake = () => invalidate()
    proof.ready = true
  }, [invalidate])
  useFrame(() => {
    if (proof.busy || proof.drawing) invalidate()
  })
  return null
}

function ThreeFixture() {
  return (
    <>
      <SceneCanvas id={id} camera={{ fov: 75 }} frameloop="demand" softwareRendering="allow" pointerMode="surfaces" style={{ position: 'fixed', inset: 0 }}>
        <SceneLoop />
      </SceneCanvas>
      <div style={{ margin: 48, width: 240 }}>
        <SceneSurface canvasId={id} inScene onPresentationChange={(presentation) => presentations.push(presentation)}>
          <SceneDriver />
          {card}
        </SceneSurface>
      </div>
    </>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The frame step fixture needs a #root element')
createRoot(container).render(binding === 'three' ? <ThreeFixture /> : <GpuFixture />)
