// surface-overlap-cost fixture — twelve three.js cards that move every drawn
// frame. `?layout=spread` places them side by side, and `?layout=stacked` puts
// all twelve under one point.

import { useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame } from '@react-three/fiber'
import type { Group } from 'three'
import { Surface, SurfaceCanvas } from '@petepetrash/munari'

const CARDS = 12
const VIEW = { width: 800, height: 500 }
const CARD = { width: 160, height: 120 }
const stacked = new URLSearchParams(location.search).get('layout') === 'stacked'

const inScene = new Set<number>()
let drawn = 0

function place(index: number): [number, number, number] {
  if (stacked) return [0, 0, index * 2]
  return [(index % 4) * 190 - 285, 150 - Math.floor(index / 4) * 150, 0]
}

function Card({ index }: { index: number }) {
  const group = useRef<Group>(null)
  const [x, y, z] = place(index)
  useFrame(() => {
    if (index === 0) drawn++
    if (group.current) group.current.position.x = x + 6 * Math.sin(drawn * 0.2 + index)
  })
  return (
    <group ref={group} position={[x, y, z]}>
      <Surface.Mesh placement="manual" scale={[CARD.width, CARD.height, 1]} />
    </group>
  )
}

const cards = Array.from({ length: CARDS }, (_, index) => (
  <div key={index} style={{ position: 'absolute', left: 20 + (index % 4) * 190, top: 20 + Math.floor(index / 4) * 150, ...CARD }}>
    <Surface.Root
      canvasId="surface-overlap-cost"
      inScene
      onPresentationChange={(presentation) => {
        if (presentation === 'scene') inScene.add(index)
        else inScene.delete(index)
      }}
    >
      <Surface.HTML>
        <div style={{ ...CARD, background: '#eee', font: '14px sans-serif' }}>
          <h3>Card {index}</h3>
          <button>Press</button>
        </div>
      </Surface.HTML>
      <Surface.Scene>
        <Card index={index} />
      </Surface.Scene>
    </Surface.Root>
  </div>
))

const fixture = {
  ready: () => inScene.size === CARDS,
  riding: () => Array.from(document.querySelectorAll<HTMLElement>('*')).filter(element => element.style.transform.startsWith('matrix3d')).length,
  drawn: () => drawn,
}
Object.assign(window, { surfaceOverlapCost: fixture })

const root = document.getElementById('root')
if (!root) throw new Error('surface-overlap-cost: the page has no #root')
createRoot(root).render(
  <main style={{ position: 'relative', ...VIEW }}>
    <SurfaceCanvas
      id="surface-overlap-cost"
      orthographic
      camera={{ position: [0, 0, 1000], zoom: 1, near: 0.1, far: 2000 }}
      frameloop="always"
      pointerMode="surfaces"
      style={{ position: 'absolute', inset: 0 }}
    />
    {cards}
  </main>,
)
