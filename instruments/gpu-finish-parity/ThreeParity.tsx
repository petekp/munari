// Three.js reference harness for the side-by-side finish parity probe. With
// `?pose=page` or `?pose=scene` it adds a row of finishes and draws every card
// matched to the page, or as a mesh the scene places over the same spot.

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Surface,
  SurfaceCanvas,
  createSurfaceLight,
} from '@petepetrash/munari'
import {
  GLASS_PRESETS,
  MATTE_PRESETS,
  OPAQUE_PRESETS,
  PARITY_CSS,
  PARITY_KEY_PARAMS,
  POSE_PRESETS,
} from './parityData'
import type { FinishPreset } from '../../registry/finishes/finishes'
import {
  ParityBackdropDom,
  ParityCardDom,
  TOTAL_SURFACES,
  cardFinish,
  readParityBoxes,
  readRig,
} from './parityCard'

const CAMERA_FOV = 42
const pose = new URLSearchParams(window.location.search).get('pose')
const surfaceCount = pose === null ? TOTAL_SURFACES : TOTAL_SURFACES + POSE_PRESETS.length
/** Where a camera of `CAMERA_FOV` draws one CSS px of the page as one unit. */
const cameraDistance = window.innerHeight / 2 / Math.tan((CAMERA_FOV * Math.PI) / 360)

interface ParityCardProps {
  readonly canvasId: string
  readonly preset: FinishPreset
  readonly renderOrder?: number
  readonly onPresentation: (id: string, presentation: string | null) => void
}

function ParityCard({ canvasId, preset, renderOrder, onPresentation }: ParityCardProps) {
  const slot = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<DOMRect | null>(null)
  useLayoutEffect(() => setBox(slot.current?.getBoundingClientRect() ?? null), [])
  const placed = pose === 'scene' && box !== null
  return (
    <div ref={slot} className="parity-slot" data-parity-card={preset}>
      <Surface.Root
        canvasId={canvasId}
        inScene
        finish={cardFinish(preset)}
        onPresentationChange={(p) => onPresentation(preset, p)}
      >
        <Surface.HTML>
          <ParityCardDom preset={preset} />
        </Surface.HTML>
        <Surface.Scene>
          {placed ? (
            <Surface.Mesh
              placement="manual"
              renderOrder={renderOrder}
              position={[box.left + box.width / 2 - window.innerWidth / 2, window.innerHeight / 2 - box.top - box.height / 2, 0]}
              geometry={<planeGeometry args={[box.width, box.height]} />}
            />
          ) : (
            <Surface.Mesh placement="match-dom" renderOrder={renderOrder} />
          )}
        </Surface.Scene>
      </Surface.Root>
    </div>
  )
}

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
    setAllScene(sceneSetRef.current.size >= surfaceCount)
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
        camera={{ fov: CAMERA_FOV, position: [0, 0, cameraDistance], near: 0.1, far: 4000 }}
        gl={{ alpha: true, antialias: false, depth: false }}
        lighting={{ key: keyLight }}
        onCreated={({ gl }) => gl.setClearAlpha(0)}
        style={{ position: 'fixed', inset: 0, zIndex: 10 }}
      />

      <div className="parity-row">
        {OPAQUE_PRESETS.map((preset) => (
          <ParityCard key={preset} canvasId={canvasId} preset={preset} onPresentation={markPresentation} />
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
          <ParityCard key={preset} canvasId={canvasId} preset={preset} renderOrder={1} onPresentation={markPresentation} />
        ))}
      </div>

      <div className="parity-row">
        {MATTE_PRESETS.map((preset) => (
          <ParityCard key={preset} canvasId={canvasId} preset={preset} onPresentation={markPresentation} />
        ))}
      </div>

      {pose !== null && (
        <div className="parity-row">
          {POSE_PRESETS.map((preset) => (
            <ParityCard key={preset} canvasId={canvasId} preset={preset} onPresentation={markPresentation} />
          ))}
        </div>
      )}
    </div>
  )
}

const rootEl = document.getElementById('root')
if (rootEl) createRoot(rootEl).render(<ThreeParityApp />)
