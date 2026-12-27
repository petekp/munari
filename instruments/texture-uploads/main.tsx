// The page half of the texture-uploads probe — one Surface whose color and
// size the runner changes, and the paint count the runner reads.
//
// The law: the fixture goes through the published entries, so the uploads the
// runner counts are the ones a consumer's Surface makes. Each change calls
// useSurfaceRefresh(), the request decisions.md #64 gives content that must
// change in the scene on every engine. `live` would repaint only on
// HTML-in-canvas: snapDOM ignores it, so from 2026-11-21 the snapDOM runs
// waited 20 s for a paint that never came.
//
// The fault: measured 2026-09-29, each changed image was uploaded twice on
// both engines. The second upload covers a draw that resolves late on the
// HTML-in-canvas engine. snapDOM draws before it counts the paint, so its
// second upload sent the same image again (decisions.md #60).
//
// Ownership: this page owns the fixture. run.mjs owns the browser, the upload
// count, the steps, the screenshots, and the verdict.
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SceneSurface, SurfaceCanvas, useSurfaceHandle, useSurfaceRefresh } from '@petepetrash/munari'
import { paintStats } from '@petepetrash/munari/advanced'
import '@petepetrash/munari/style.css'
import { isCompleteDraw } from '../completeDraw.ts'

interface FixtureState {
  blue: boolean
  big: boolean
}

interface UploadFixture {
  paints: () => number
  completeDraw: () => boolean
  set: (next: FixtureState) => void
}

declare global {
  interface Window {
    __uploadFixture: UploadFixture
  }
}

const fixture: UploadFixture = {
  paints: () => paintStats().reduce((sum, source) => sum + source.paints, 0),
  completeDraw: () => false,
  set: () => {},
}
window.__uploadFixture = fixture

const params = new URLSearchParams(location.search)
const asked = params.get('resolution') ?? 'auto'
const field = params.has('field')
const resolution = asked === 'auto' ? 'auto' : Number(asked)

function Fixture() {
  const [state, setState] = useState<FixtureState>({ blue: false, big: false })
  const surface = useSurfaceHandle()
  const refresh = useSurfaceRefresh(surface)
  const mounted = useRef(false)
  useEffect(() => {
    fixture.set = setState
  }, [])
  useEffect(() => {
    if (mounted.current) refresh()
    mounted.current = true
  }, [state, refresh])
  // A caret's upload sends the whole store, so its case uses a large one.
  const [width, height] = field ? [1200, 1000] : state.big ? [300, 180] : [240, 120]
  return (
    <SurfaceCanvas
      camera={{ fov: 75 }}
      frameloop="demand"
      softwareRendering="allow"
      style={{ width: 600, height: 400 }}
      onCreated={({ gl }) => {
        fixture.completeDraw = () => isCompleteDraw(gl)
      }}
    >
      <SceneSurface.Root surface={surface}>
        <SceneSurface.HTML size={[width, height]} resolution={resolution}>
          <div style={{ width, height, background: state.blue ? 'rgb(0,0,255)' : 'rgb(255,0,0)' }}>
            {field && <input aria-label="Note" defaultValue="note" style={{ width: 600, height: 300, font: '200px Arial' }} />}
          </div>
        </SceneSurface.HTML>
        <SceneSurface.Mesh scale={[2, 1, 1]} />
      </SceneSurface.Root>
    </SurfaceCanvas>
  )
}

async function start() {
  if (params.get('engine') === 'snapdom') {
    const { enableSnapdomCapture } = await import('@petepetrash/munari/snapdom')
    // `always` keeps snapDOM installed in a browser that has HTML-in-canvas.
    enableSnapdomCapture({ always: true })
  }
  const root = document.getElementById('root')
  if (!root) throw new Error('texture-uploads: the page has no #root')
  createRoot(root).render(<Fixture />)
}

void start()
