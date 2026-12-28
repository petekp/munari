// WebGPU (`@petepetrash/munari/gpu`) page for one finish on the card stage.

import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, createSurfaceLight, type GpuRenderer } from '@petepetrash/munari/gpu'
import { cardFinish } from './parityCard'
import { PARITY_CSS, PARITY_KEY_PARAMS } from './parityData'
import { BACKDROP, CAMERA_FOV, CARD, STAGE_CSS, StageBackdropDom, hasBackdrop, readPreset, rig, useStageReady } from './cardStage'

const preset = readPreset()
const { softboxSize, ...keyParams } = PARITY_KEY_PARAMS
const key = createSurfaceLight({ ...keyParams, size: rig === 'softbox' ? softboxSize : undefined })
let renderer: GpuRenderer | null = null
const readErrors = () => [...(renderer?.validationErrors ?? [])]

function GpuCardPage() {
  const mark = useStageReady(hasBackdrop(preset) ? 2 : 1, readErrors)
  return (
    <>
      <style>{PARITY_CSS + STAGE_CSS}</style>
      <SurfaceCanvas
        id="stage"
        pointerMode="surfaces"
        frameloop="demand"
        softwareRendering="allow"
        fov={CAMERA_FOV}
        lighting={{ key }}
        onReady={(ready) => {
          renderer = ready
        }}
        style={{ position: 'fixed', inset: 0, zIndex: 10 }}
      />
      {hasBackdrop(preset) && (
        <div className="stage-slot" style={BACKDROP}>
          <Surface canvasId="stage" inScene size={[BACKDROP.width, BACKDROP.height]} onPresentationChange={(shown) => mark('backdrop', shown)}>
            <StageBackdropDom />
          </Surface>
        </div>
      )}
      <div className="stage-slot" style={CARD}>
        <Surface canvasId="stage" inScene size={[CARD.width, CARD.height]} finish={cardFinish(preset)} onPresentationChange={(shown) => mark('card', shown)}>
          <div className="stage-card" />
        </Surface>
      </div>
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing stage root')
createRoot(root).render(<GpuCardPage />)
