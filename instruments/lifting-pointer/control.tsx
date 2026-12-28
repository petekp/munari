// Control press fixture — a card in the scene with a 3D control on its left half
// and an HTML button on its right, on a page tall enough to scroll.
//
// `mode=` picks the canvas's pointerMode, and `engine=snapdom` the capture engine.
// `heard` records what the control and the card's HTML hear, in order, and
// `browser` the browser's own events, before anything can stop them.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

const params = new URLSearchParams(window.location.search)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })

const CARD = { left: 60, top: 240, width: 320, height: 160 }
// In the card's own units, where it is 1 wide and 1 tall.
const CONTROL = { x: -0.25, width: 0.3, height: 0.5 }

interface ControlPage {
  presentation: SurfacePresentation
  readonly heard: string[]
  readonly browser: string[]
  readonly controlAt: { x: number; y: number }
  readonly buttonAt: { x: number; y: number }
}

const control: ControlPage = {
  presentation: 'page',
  heard: [],
  browser: [],
  controlAt: { x: CARD.left + CARD.width * (0.5 + CONTROL.x), y: CARD.top + CARD.height / 2 },
  buttonAt: { x: CARD.left + CARD.width * 0.75, y: CARD.top + CARD.height / 2 },
}

declare global {
  interface Window {
    __control: ControlPage
  }
}
window.__control = control

for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click']) {
  window.addEventListener(type, (e) => {
    if (e.isTrusted) control.browser.push(type)
  }, true)
}

const hear = (who: string) => ({
  onPointerDown: () => { control.heard.push(`${who} down`) },
  onPointerUp: () => { control.heard.push(`${who} up`) },
  onPointerCancel: () => { control.heard.push(`${who} cancel`) },
  onClick: () => { control.heard.push(`${who} click`) },
})

function App() {
  const [inScene, setInScene] = useState(false)
  useEffect(() => setInScene(true), [])
  return (
    <>
      <div style={{ position: 'absolute', ...CARD }}>
        <Surface.Root inScene={inScene} onPresentationChange={(presentation) => { control.presentation = presentation }}>
          <Surface.HTML>
            <div {...hear('html')} style={{ width: CARD.width, height: CARD.height, background: '#e8e8f0', display: 'grid', justifyItems: 'end', alignItems: 'center' }}>
              <button style={{ width: CARD.width / 2, height: 64 }}>target</button>
            </div>
          </Surface.HTML>
          <Surface.Mesh>
            <mesh {...hear('control')} position={[CONTROL.x, 0, 0.01]} scale={[CONTROL.width, CONTROL.height, 1]}>
              <planeGeometry />
              <meshBasicMaterial color="#66aa88" />
            </mesh>
          </Surface.Mesh>
        </Surface.Root>
      </div>
      <SurfaceCanvas
        pointerMode={params.get('mode') === 'scene' ? 'scene' : 'surfaces'}
        softwareRendering="allow"
        frameloop="demand"
        orthographic
        camera={{ position: [0, 0, 20], near: 0.1, far: 100 }}
        gl={{ alpha: true }}
        style={{ position: 'fixed', inset: 0 }}
        onCreated={(state) => state.gl.setClearAlpha(0)}
      />
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('control.html has no #root')
createRoot(root).render(<App />)
