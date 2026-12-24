// The three.js page of the select-picker probe.
import { useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame } from '@react-three/fiber'
import type { PlaneGeometry } from 'three'
import { Surface, SurfaceCanvas, deformSurfaceGeometry } from '@petepetrash/munari'
import { CARD, CardContent, CardSlot, VIEW, bend, bent, cards, notePresentation, type CardPlace } from './selectCard'

const CANVAS_ID = 'select-picker'

function CardMesh({ place }: { place: CardPlace }) {
  const geometry = useRef<PlaneGeometry>(null)
  useFrame(() => {
    if (bent && geometry.current) deformSurfaceGeometry(geometry.current, [CARD.width, CARD.height], bend)
  })
  const x = place.left + CARD.width / 2 - VIEW.width / 2
  const y = VIEW.height / 2 - place.top - CARD.height / 2
  return (
    <group position={[x, y, place.name === 'front' ? 40 : 0]}>
      <Surface.Mesh placement="manual" geometry={<planeGeometry ref={geometry} args={[CARD.width, CARD.height, 1, 24]} />} />
    </group>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('select-picker: the page has no #root')
createRoot(root).render(
  <main style={{ position: 'relative', ...VIEW }}>
    {cards.map(place => (
      <CardSlot key={place.name} place={place}>
        <Surface.Root canvasId={CANVAS_ID} inScene onPresentationChange={presentation => notePresentation(place.name, presentation)}>
          <Surface.HTML size={[CARD.width, CARD.height]}>
            <CardContent name={place.name} />
          </Surface.HTML>
          <Surface.Scene>
            <CardMesh place={place} />
          </Surface.Scene>
        </Surface.Root>
      </CardSlot>
    ))}
    <SurfaceCanvas
      id={CANVAS_ID}
      orthographic
      softwareRendering="allow"
      camera={{ position: [0, 0, 1000], zoom: 1, near: 0.1, far: 2000 }}
      frameloop="always"
      pointerMode="surfaces"
      style={{ position: 'absolute', inset: 0 }}
    />
  </main>,
)
