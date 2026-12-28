// Three.js page for one finish on the card stage.

import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, createSurfaceLight } from '@petepetrash/munari'
import { cardFinish } from './parityCard'
import { PARITY_CSS, PARITY_KEY_PARAMS } from './parityData'
import { BACKDROP, CAMERA_FOV, CARD, STAGE_CSS, StageBackdropDom, hasBackdrop, readPreset, rig, useStageReady } from './cardStage'

const preset = readPreset()
const { softboxSize, ...keyParams } = PARITY_KEY_PARAMS
const key = createSurfaceLight({ ...keyParams, size: rig === 'softbox' ? softboxSize : undefined })
const cameraDistance = window.innerHeight / 2 / Math.tan((CAMERA_FOV * Math.PI) / 360)

function ThreeCardPage() {
  const mark = useStageReady(hasBackdrop(preset) ? 2 : 1)
  return (
    <>
      <style>{PARITY_CSS + STAGE_CSS}</style>
      <SurfaceCanvas
        id="stage"
        pointerMode="surfaces"
        frameloop="demand"
        softwareRendering="allow"
        dpr={2}
        camera={{ fov: CAMERA_FOV, position: [0, 0, cameraDistance], near: 0.1, far: 4000 }}
        gl={{ alpha: true, antialias: false, depth: false }}
        lighting={{ key }}
        onCreated={({ gl }) => gl.setClearAlpha(0)}
        style={{ position: 'fixed', inset: 0, zIndex: 10 }}
      />
      {hasBackdrop(preset) && (
        <div className="stage-slot" style={BACKDROP}>
          <Surface.Root canvasId="stage" inScene onPresentationChange={(shown) => mark('backdrop', shown)}>
            <Surface.HTML size={[BACKDROP.width, BACKDROP.height]}>
              <StageBackdropDom />
            </Surface.HTML>
            <Surface.Scene>
              <Surface.Mesh placement="match-dom" renderOrder={0} />
            </Surface.Scene>
          </Surface.Root>
        </div>
      )}
      <div className="stage-slot" style={CARD}>
        <Surface.Root canvasId="stage" inScene finish={cardFinish(preset)} onPresentationChange={(shown) => mark('card', shown)}>
          <Surface.HTML size={[CARD.width, CARD.height]}>
            <div className="stage-card" />
          </Surface.HTML>
          <Surface.Scene>
            <Surface.Mesh placement="match-dom" renderOrder={1} />
          </Surface.Scene>
        </Surface.Root>
      </div>
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing stage root')
createRoot(root).render(<ThreeCardPage />)
