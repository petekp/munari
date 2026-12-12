// The lift-cover root fixture: two Surfaces on one three.js SurfaceCanvas whose page
// boxes overlap, with Front Card stacked above Back Card on the page (z-index) and in
// the scene (renderOrder 1 over 0). `window.__rootFixture.lift(true)` asks both into
// the scene in one commit and `lift(false)` returns both to the page, so the probe can
// see which lands first. `?capture=snapdom` captures through snapDOM, and
// `?front=physical` draws Front Card with a physical transmission material, so the
// two cards build different pipelines.
import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, applyCornerMask, createSurface, useSurfaceNodes, type SurfaceHandle } from '@petepetrash/munari'
import { uv } from 'three/tsl'
import { MeshPhysicalNodeMaterial } from 'three/webgpu'
import '@petepetrash/munari/style.css'

if (new URLSearchParams(location.search).get('capture') === 'snapdom') {
  const { enableSnapdomCapture } = await import('@petepetrash/munari/snapdom')
  enableSnapdomCapture({ always: true })
}

const CARD: [number, number] = [320, 220]
const physicalFront = new URLSearchParams(location.search).get('front') === 'physical'
const back = createSurface('back')
const front = createSurface('front')

function Card({ surface, canvasId, inScene, slot, title }: { surface: SurfaceHandle; canvasId: string; inScene: boolean; slot: string; title: string }) {
  return (
    <div className={`slot ${slot}`}>
      <Surface.Root surface={surface} canvasId={canvasId} inScene={inScene}>
        <Surface.HTML size={CARD}>
          <div className="card">
            <strong>{title}</strong>
            <p>Retained HTML that crosses into the scene with the other card.</p>
          </div>
        </Surface.HTML>
      </Surface.Root>
    </div>
  )
}

function PhysicalFront() {
  const surface = useSurfaceNodes()
  const material = useMemo(() => {
    const physical = new MeshPhysicalNodeMaterial({ transparent: true, depthWrite: false, metalness: 0, roughness: 0.2, clearcoat: 1, transmission: 1, thickness: 0.4 })
    physical.premultipliedAlpha = true
    const sample = applyCornerMask(surface.map.sample(uv()), surface.radiusMask())
    physical.colorNode = sample.rgb
    physical.opacityNode = sample.a
    return physical
  }, [surface])
  useEffect(() => () => material.dispose(), [material])
  return <primitive object={material} attach="material" />
}

function App() {
  const [inScene, setInScene] = useState(false)
  Object.assign(window, { __rootFixture: { lift: setInScene } })
  const canvasId = 'lift-cover-root'
  return (
    <main>
      <SurfaceCanvas id={canvasId} style={{ position: 'absolute', inset: 0, zIndex: 10 }}>
        <Surface.Scene surface={back}>
          <Surface.Mesh surface={back} placement="match-dom" renderOrder={0} />
        </Surface.Scene>
        <Surface.Scene surface={front}>
          <Surface.Mesh surface={front} placement="match-dom" renderOrder={1} material={physicalFront ? <PhysicalFront /> : undefined} />
        </Surface.Scene>
      </SurfaceCanvas>
      <div className="stack">
        <Card surface={back} canvasId={canvasId} inScene={inScene} slot="back" title="Back Card" />
        <Card surface={front} canvasId={canvasId} inScene={inScene} slot="front" title="Front Card" />
      </div>
    </main>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('lift-cover root fixture: #root is missing')
createRoot(container).render(<App />)
