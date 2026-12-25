// Three.js reference harness for the side-by-side finish parity probe.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Surface,
  SurfaceCanvas,
  createSurfaceLight,
} from '@petepetrash/munari'
import {
  GLASS_PRESETS,
  OPAQUE_PRESETS,
  PARITY_CSS,
  PARITY_KEY_PARAMS,
} from './parityData'
import {
  ParityBackdropDom,
  ParityCardDom,
  TOTAL_SURFACES,
  cardFinish,
  readParityBoxes,
  readRig,
} from './parityCard'

function ThreeParityApp() {
  const canvasId = useId()
  const rig = useMemo(readRig, [])
  const sceneSetRef = useRef(new Set<string>())
  const [allScene, setAllScene] = useState(false)

  const keyLight = useMemo(
    () =>
      createSurfaceLight({
        x: PARITY_KEY_PARAMS.x,
        y: PARITY_KEY_PARAMS.y,
        z: PARITY_KEY_PARAMS.z,
        brightness: PARITY_KEY_PARAMS.brightness,
        size: rig === 'softbox' ? PARITY_KEY_PARAMS.softboxSize : undefined,
      }),
    [rig],
  )

  const markPresentation = useCallback((id: string, pres: string | null) => {
    if (pres === 'scene') sceneSetRef.current.add(id)
    else sceneSetRef.current.delete(id)
    setAllScene(sceneSetRef.current.size >= TOTAL_SURFACES)
  }, [])

  useEffect(() => {
    window.__parityBoxes = readParityBoxes
  }, [])

  useEffect(() => {
    if (!allScene) {
      window.__parityReady = false
      return
    }
    let alive = true
    void (document.fonts?.ready ?? Promise.resolve()).then(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (alive) window.__parityReady = true
        })
      })
    })
    return () => {
      alive = false
    }
  }, [allScene])

  return (
    <div className="parity-page">
      <style>{PARITY_CSS}</style>
      <SurfaceCanvas
        id={canvasId}
        pointerMode="surfaces"
        frameloop="demand"
        softwareRendering="allow"
        dpr={2}
        camera={{ fov: 42 }}
        gl={{ alpha: true, antialias: false, depth: false }}
        lighting={{ key: keyLight }}
        onCreated={({ gl }) => gl.setClearAlpha(0)}
        style={{ position: 'fixed', inset: 0, zIndex: 10 }}
      />

      <div className="parity-row">
        {OPAQUE_PRESETS.map((preset) => (
          <div key={preset} className="parity-slot" data-parity-card={preset}>
            <Surface.Root
              canvasId={canvasId}
              inScene
              finish={cardFinish(preset)}
              onPresentationChange={(p) => markPresentation(preset, p)}
            >
              <Surface.HTML>
                <ParityCardDom preset={preset} />
              </Surface.HTML>
              <Surface.Scene>
                <Surface.Mesh placement="match-dom" />
              </Surface.Scene>
            </Surface.Root>
          </div>
        ))}
      </div>

      <div className="parity-glass-row">
        <div className="parity-backdrop-slot">
          <Surface.Root
            canvasId={canvasId}
            inScene
            onPresentationChange={(p) => markPresentation('backdrop', p)}
          >
            <Surface.HTML>
              <ParityBackdropDom />
            </Surface.HTML>
            <Surface.Scene>
              <Surface.Mesh placement="match-dom" renderOrder={0} />
            </Surface.Scene>
          </Surface.Root>
        </div>

        {GLASS_PRESETS.map((preset) => (
          <div key={preset} className="parity-slot" data-parity-card={preset}>
            <Surface.Root
              canvasId={canvasId}
              inScene
              finish={cardFinish(preset)}
              onPresentationChange={(p) => markPresentation(preset, p)}
            >
              <Surface.HTML>
                <ParityCardDom preset={preset} />
              </Surface.HTML>
              <Surface.Scene>
                <Surface.Mesh placement="match-dom" renderOrder={1} />
              </Surface.Scene>
            </Surface.Root>
          </div>
        ))}
      </div>
    </div>
  )
}

const rootEl = document.getElementById('root')
if (rootEl) createRoot(rootEl).render(<ThreeParityApp />)
