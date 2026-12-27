// WebGPU (`@petepetrash/munari/gpu`) harness for the side-by-side finish parity probe.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Surface,
  SurfaceCanvas,
  createSurfaceLight,
  getGpuHostStats,
  requestGpuFrame,
} from '@petepetrash/munari/gpu'
import {
  GLASS_PRESETS,
  MATTE_PRESETS,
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

declare global {
  interface Window {
    __parityErrors?: readonly string[]
    __parityLightSweep?: () => Promise<{ readonly renders: number; readonly idleRenders: number }>
  }
}

function GpuParityApp() {
  const canvasId = useId()
  const rig = useMemo(readRig, [])
  const sceneSetRef = useRef(new Set<string>())
  const rendererRef = useRef<Parameters<NonNullable<Parameters<typeof SurfaceCanvas>[0]['onReady']>>[0] | null>(null)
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
    window.__parityLightSweep = async () => {
      const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const renderCount = () => getGpuHostStats(canvasId).renderCount
      const first = renderCount()
      for (let i = 0; i < 34; i++) {
        keyLight.set({ x: 320 + i * 12, y: 200 + Math.sin(i * 0.4) * 80 })
        requestGpuFrame(canvasId)
        // fixed-wait: one light position a frame is the motion under test
        await frame()
      }
      keyLight.set({ x: PARITY_KEY_PARAMS.x, y: PARITY_KEY_PARAMS.y })
      requestGpuFrame(canvasId)
      // fixed-wait: the last requested frame draws within two frames, and a later one counts as idle
      for (let i = 0; i < 2; i++) await frame()
      const settled = renderCount()
      // fixed-wait: the window in which an idle canvas must draw nothing
      await new Promise((resolve) => setTimeout(resolve, 400))
      window.__parityErrors = [...(rendererRef.current?.validationErrors ?? [])]
      return { renders: settled - first, idleRenders: renderCount() - settled }
    }
  }, [canvasId, keyLight])

  useEffect(() => {
    if (!allScene) {
      window.__parityReady = false
      return
    }
    let alive = true
    void (document.fonts?.ready ?? Promise.resolve()).then(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (alive) {
            window.__parityErrors = [...(rendererRef.current?.validationErrors ?? [])]
            window.__parityReady = true
          }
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
        fov={42}
        lighting={{ key: keyLight }}
        onReady={(r) => {
          rendererRef.current = r
        }}
        style={{ position: 'fixed', inset: 0, zIndex: 10 }}
      />

      <div className="parity-row">
        {OPAQUE_PRESETS.map((preset) => (
          <div key={preset} className="parity-slot" data-parity-card={preset}>
            <Surface
              canvasId={canvasId}
              inScene
              size={[210, 150]}
              finish={cardFinish(preset)}
              onPresentationChange={(p) => markPresentation(preset, p)}
            >
              <ParityCardDom preset={preset} />
            </Surface>
          </div>
        ))}
      </div>

      <div className="parity-glass-row">
        <div className="parity-backdrop-slot">
          <Surface
            canvasId={canvasId}
            inScene
            size={[716, 106]}
            onPresentationChange={(p) => markPresentation('backdrop', p)}
          >
            <ParityBackdropDom />
          </Surface>
        </div>

        {GLASS_PRESETS.map((preset) => (
          <div key={preset} className="parity-slot" data-parity-card={preset}>
            <Surface
              canvasId={canvasId}
              inScene
              size={[210, 150]}
              finish={cardFinish(preset)}
              onPresentationChange={(p) => markPresentation(preset, p)}
            >
              <ParityCardDom preset={preset} />
            </Surface>
          </div>
        ))}
      </div>

      <div className="parity-row">
        {MATTE_PRESETS.map((preset) => (
          <div key={preset} className="parity-slot" data-parity-card={preset}>
            <Surface
              canvasId={canvasId}
              inScene
              size={[210, 150]}
              finish={cardFinish(preset)}
              onPresentationChange={(p) => markPresentation(preset, p)}
            >
              <ParityCardDom preset={preset} />
            </Surface>
          </div>
        ))}
      </div>
    </div>
  )
}

const rootEl = document.getElementById('root')
if (rootEl) createRoot(rootEl).render(<GpuParityApp />)
