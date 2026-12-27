// The cards on the three.js entry.

import { useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame, useThree } from '@react-three/fiber'
import type { Mesh } from 'three'
import { Surface, SurfaceCanvas, createSurfaceLight, deformSurfaceGeometry } from '@petepetrash/munari'
import { CARDS, KEY, STAGE, bend, expose, keyAt, pageRoot, setInScene, type Card } from './cards'

const key = createSurfaceLight(KEY)
const lighting = { key }
const FOV = 42
const camera = { fov: FOV, position: [0, 0, STAGE.height / 2 / Math.tan((FOV * Math.PI) / 360)] as const, near: 0.1, far: 4000 }

function DrawOnRequest() {
  const invalidate = useThree((state) => state.invalidate)
  expose((turn) => {
    key.set(keyAt(turn))
    invalidate()
  })
  return null
}

function Sheet({ card }: { readonly card: Card }) {
  const mesh = useRef<Mesh>(null)
  useFrame(() => {
    if (mesh.current && card.curl) deformSurfaceGeometry(mesh.current.geometry, [card.width, card.height], (x, y) => bend(card, x, y))
  })
  return (
    <Surface.Mesh
      ref={mesh}
      placement="manual"
      position={[card.left + card.width / 2 - STAGE.width / 2, STAGE.height / 2 - card.top - card.height / 2, 0]}
      geometry={<planeGeometry args={[card.width, card.height, ...card.segments]} />}
    />
  )
}

createRoot(pageRoot()).render(
  <>
    {CARDS.map((card) => (
      <div key={card.id} style={{ position: 'absolute', left: card.left, top: card.top }}>
        <Surface.Root canvasId="finish-cost" inScene finish={card.finish} onPresentationChange={(presentation) => setInScene(card.id, presentation === 'scene')}>
          <Surface.HTML size={[card.width, card.height]}>
            <div className="card" style={{ width: card.width, height: card.height }}>{card.id}</div>
          </Surface.HTML>
          <Surface.Scene><Sheet card={card} /></Surface.Scene>
        </Surface.Root>
      </div>
    ))}
    <SurfaceCanvas id="finish-cost" pointerMode="surfaces" frameloop="demand" camera={camera} gl={{ alpha: true }} lighting={lighting}
      onCreated={({ gl }) => gl.setClearAlpha(0)} style={{ position: 'absolute', left: 0, top: 0, ...STAGE }}>
      <DrawOnRequest />
    </SurfaceCanvas>
  </>,
)
