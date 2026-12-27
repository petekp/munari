// The cards on the `/gpu` entry.

import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, createSurfaceLight, requestGpuFrame, type SurfaceFrameContext } from '@petepetrash/munari/gpu'
import { CARDS, KEY, STAGE, bend, expose, keyAt, pageRoot, setInScene, type Card } from './cards'

const key = createSurfaceLight(KEY)
const lighting = { key }
const bent = (card: Card) => (frame: SurfaceFrameContext) => frame.deform((x, y) => bend(card, x, y))
expose((turn) => {
  key.set(keyAt(turn))
  requestGpuFrame('finish-cost')
})

createRoot(pageRoot()).render(
  <SurfaceCanvas id="finish-cost" frameloop="demand" fov={42} style={STAGE} lighting={lighting}>
    {CARDS.map((card) => (
      <div key={card.id} style={{ position: 'absolute', left: card.left, top: card.top }}>
        <Surface inScene finish={card.finish} segments={card.segments} onFrame={card.curl ? bent(card) : undefined} onPresentationChange={(presentation) => setInScene(card.id, presentation === 'scene')}>
          <div className="card" style={{ width: card.width, height: card.height }}>{card.id}</div>
        </Surface>
      </div>
    ))}
  </SurfaceCanvas>,
)
