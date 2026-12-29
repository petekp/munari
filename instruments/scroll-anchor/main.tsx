// Scroll anchor fixture — a flat card drawn in the scene, on a canvas inside the
// section that scrolls. The blue marker is part of the captured card. The magenta
// one is page HTML at the same height.
//
// `canvas=fixed` pins the canvas to the viewport instead, so the scene has to
// follow the scroll from JavaScript.
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, createSurface } from '@petepetrash/munari'
import '@petepetrash/munari/style.css'

const CANVAS_ID = 'scroll-anchor'
const card = createSurface('scroll-card')
const position = new URLSearchParams(window.location.search).get('canvas') === 'fixed' ? 'fixed' : 'absolute'

function App() {
  return (
    <div className="scroller">
      <div className="stage">
        <div className="place">
          <Surface.Root surface={card} canvasId={CANVAS_ID} inScene>
            <Surface.HTML size={[480, 300]}>
              <div className="card">
                <span className="marker captured" />
                <strong>Scroll card</strong>
                <p>The scene draws this card where the page would.</p>
              </div>
            </Surface.HTML>
          </Surface.Root>
        </div>
        <span className="marker native" />
        <SurfaceCanvas id={CANVAS_ID} pointerMode="surfaces" softwareRendering="allow" lighting="none" gl={{ alpha: true }} style={{ position, inset: 0 }} onCreated={({ gl }) => gl.setClearAlpha(0)}>
          <Surface.Scene surface={card}>
            <Surface.Mesh surface={card} placement="match-dom" />
          </Surface.Scene>
        </SurfaceCanvas>
      </div>
      <div className="tail" />
    </div>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')
createRoot(root).render(<App />)
