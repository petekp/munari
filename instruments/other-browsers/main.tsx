// The page half of the other-browsers gate — one Surface holding a button and
// a field, on the root entry or on `/gpu` (`?binding=gpu`).
//
// run.mjs drives trusted input; nothing here dispatches events.
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari'
import { Surface as GpuSurface, SurfaceCanvas as GpuSurfaceCanvas, useSurfaceBrowserRefusal } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

enableSnapdomCapture()

const onGpu = new URLSearchParams(window.location.search).get('binding') === 'gpu'
// Not whole CSS px, so its snapDOM capture is cut to texels (snapdomSvgSize.ts).
const BOX = { left: 60, top: 60, width: 320.4, height: 160.3 }

interface Probe {
  ready: boolean
  clicks: number
  presentation: string
  refusal: string | null
  /** The tag the last trusted pointerdown reached. */
  lastDown: string
  show: (inScene: boolean) => void
  unmount: () => void
}

const probe: Probe = {
  ready: false,
  clicks: 0,
  presentation: 'page',
  refusal: null,
  lastDown: '',
  show: () => {},
  unmount: () => {},
}

declare global {
  interface Window {
    __otherBrowsers: Probe
  }
}
window.__otherBrowsers = probe

window.addEventListener('pointerdown', (e) => {
  if (e.isTrusted && e.target instanceof Element) probe.lastDown = e.target.tagName
}, true)

function present(presentation: SurfacePresentation) {
  probe.presentation = presentation ?? 'waiting'
}

const content = (
  <div id="card" style={{ width: BOX.width, height: BOX.height, background: 'rgb(20, 120, 220)', position: 'relative' }}>
    <button id="button" style={{ position: 'absolute', left: 20, top: 20, width: 160, height: 48 }} onClick={() => { probe.clicks++ }}>target</button>
    <input id="field" aria-label="field" style={{ position: 'absolute', left: 20, top: 96, width: 200, height: 32 }} />
  </div>
)

function Refusal() {
  probe.refusal = useSurfaceBrowserRefusal()
  return null
}

function App() {
  const [inScene, setInScene] = useState(onGpu)
  probe.show = setInScene
  probe.ready = true
  const canvasStyle = { position: 'fixed', inset: 0 } as const
  return (
    <>
      <div style={{ position: 'fixed', ...BOX }}>
        {onGpu
          ? <GpuSurface inScene={inScene} exclusive placement="match-dom" onPresentationChange={present}>{content}</GpuSurface>
          : <Surface.Root inScene={inScene} onPresentationChange={present}>
              <Surface.HTML>{content}</Surface.HTML>
              <Surface.Mesh />
            </Surface.Root>}
      </div>
      {onGpu
        ? <><Refusal /><GpuSurfaceCanvas pointerMode="surfaces" softwareRendering="allow" style={canvasStyle} /></>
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
const app = createRoot(root)
probe.unmount = () => app.unmount()
app.render(<App />)
