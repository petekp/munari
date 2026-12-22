// Landing press page — one Surface on either binding, asked back to the page
// while its button is pressed or clicked (decisions.md #133).
//
// `?binding=three|gpu` picks the binding and `&engine=snapdom` the capture
// engine. landingPress.mjs supplies the trusted press and judges what
// `window.__landing` recorded; nothing here dispatches an event.
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari'
import { Surface as GpuSurface, SurfaceCanvas as GpuSurfaceCanvas } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

const params = new URLSearchParams(window.location.search)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const onGpu = params.get('binding') === 'gpu'

const BOX = { left: 60, top: 60, width: 320, height: 160 }

const landing = {
  ready: false,
  presentation: 'page',
  clicks: 0,
  requestedAt: 0,
  landedAt: 0,
  downAt: 0,
  upAt: 0,
  /** Ask for the page at the next trusted pointerdown. */
  landOnPress: false,
  center: { x: BOX.left + BOX.width / 2, y: BOX.top + BOX.height / 2 },
  show: (_: boolean) => {},
  /** Runs the page's zero-delay timers `ms` late from now on. */
  delayTimers(ms: number) {
    const run = window.setTimeout.bind(window)
    window.setTimeout = Object.assign((handler: TimerHandler, delay = 0, ...rest: unknown[]) => run(handler, delay > 0 ? delay : ms, ...rest), window.setTimeout)
  },
  land() {
    landing.requestedAt = performance.now()
    landing.show(false)
  },
  reset() {
    landing.clicks = landing.requestedAt = landing.landedAt = landing.downAt = landing.upAt = 0
  },
}

declare global {
  interface Window {
    __landing: typeof landing
  }
}
window.__landing = landing

window.addEventListener('pointerdown', (e) => {
  if (!e.isTrusted) return
  landing.downAt = performance.now()
  if (landing.landOnPress) landing.land()
  landing.landOnPress = false
}, true)
window.addEventListener('pointerup', (e) => {
  if (e.isTrusted) landing.upAt = performance.now()
}, true)

function present(presentation: SurfacePresentation) {
  landing.presentation = presentation ?? 'waiting'
  if (presentation === 'page') landing.landedAt = performance.now()
}

function App() {
  const [inScene, setInScene] = useState(false)
  useEffect(() => {
    // Steady clicks also hold back React's scheduler: one request rendered through
    // it had not reached the Surface after 5 s of them (M2, 2026-12-21).
    landing.show = (next) => flushSync(() => setInScene(next))
    landing.ready = true
  }, [])
  const content = (
    <div style={{ width: BOX.width, height: BOX.height, background: '#e8e8f0', display: 'grid', placeItems: 'center' }}>
      <button style={{ width: 220, height: 64 }} onClick={() => { landing.clicks++ }}>target</button>
    </div>
  )
  const canvasStyle = { position: 'fixed', inset: 0 } as const
  return (
    <>
      <div style={{ position: 'fixed', ...BOX }}>
        {onGpu
          ? <GpuSurface inScene={inScene} exclusive placement="match-dom" onPresentationChange={present}>{content}</GpuSurface>
          : <Surface inScene={inScene} onPresentationChange={present}>{content}</Surface>}
      </div>
      {onGpu
        ? <GpuSurfaceCanvas pointerMode="surfaces" softwareRendering="allow" style={canvasStyle} />
        : <SurfaceCanvas
            pointerMode="surfaces"
            softwareRendering="allow"
            frameloop="demand"
            orthographic
            camera={{ position: [0, 0, 20], near: 0.1, far: 100 }}
            gl={{ alpha: true }}
            style={canvasStyle}
            onCreated={(state) => state.gl.setClearAlpha(0)}
          />}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
