// Press reach page — one card in the scene, with page buttons beside it and below
// it, all under a canvas that covers the window.
//
// `binding=three|gpu`, `engine=snapdom` and `route=relay` pick the path. `heard`
// records the browser's own events by the element they reached, and `scene` what the
// card's HTML hears.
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
const route = params.get('route') === 'relay' ? 'relay' : 'auto'

const CARD = { left: 60, top: 60, width: 320, height: 160 }

type Place = 'here' | 'moved' | 'gone'

interface Heard {
  readonly type: string
  readonly on: string
}

const nameOf = (target: EventTarget | null) =>
  target instanceof HTMLCanvasElement ? 'canvas'
  : target instanceof Element ? (target.closest('[data-name]')?.getAttribute('data-name') ?? target.tagName.toLowerCase())
  : 'window'

const heard: Heard[] = []
const scene: string[] = []

const reach = {
  presentation: 'page',
  heard,
  scene,
  show: (_: Place) => {},
  /** What the browser would hit at a point, after each of `count` drawn frames. */
  watch: (x: number, y: number, count: number) => new Promise<string[]>((resolve) => {
    const tops: string[] = []
    const next = () => requestAnimationFrame(() => {
      // A task after the frame's own callbacks, when a press would land.
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => {
        tops.push(nameOf(document.elementFromPoint(x, y)))
        if (tops.length < count) next()
        else resolve(tops)
      }
      port2.postMessage(0)
    })
    next()
  }),
}

declare global {
  interface Window {
    __reach: typeof reach
  }
}
window.__reach = reach

for (const type of ['pointerover', 'pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'click']) {
  window.addEventListener(type, (e) => {
    if (!e.isTrusted) return
    heard.push({ type, on: nameOf(e.target) })
  }, true)
}

function App() {
  const [inScene, setInScene] = useState(false)
  const [place, setPlace] = useState<Place>('here')
  useEffect(() => {
    reach.show = (next) => flushSync(() => setPlace(next))
    setInScene(true)
  }, [])
  const present = (presentation: SurfacePresentation) => { reach.presentation = presentation ?? 'waiting' }
  const content = (
    <div data-name="card" onPointerOver={() => { scene.push('html over') }} style={{ width: CARD.width, height: CARD.height, background: '#e8e8f0' }} />
  )
  const canvasStyle = { position: 'fixed', inset: 0 } as const
  const left = place === 'moved' ? 440 : CARD.left
  return (
    <>
      <button data-name="beside" style={{ position: 'absolute', left: 380, top: 60, width: 60, height: 160 }}>beside</button>
      <button data-name="below" style={{ position: 'absolute', left: 60, top: 320, width: 320, height: 160 }}>below</button>
      {place !== 'gone' && (
        <div style={{ position: 'absolute', ...CARD, left }}>
          {onGpu
            ? <GpuSurface inScene={inScene} exclusive placement="match-dom" pointerRoute={route} onPresentationChange={present}>{content}</GpuSurface>
            : <Surface.Root inScene={inScene} onPresentationChange={present}>
                <Surface.HTML>{content}</Surface.HTML>
                <Surface.Mesh pointerRoute={route} />
              </Surface.Root>}
        </div>
      )}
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

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')
createRoot(root).render(<App />)