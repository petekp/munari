// Edge light — four cards whose rounded outlines catch the pointer's light
// (?scene=edge-light). Each card has `edgeLight` with its default look;
// the light and its corners are the library's.
//
// Two controls try the cases the light has to hold through: a CSS
// `border-radius` that differs on every corner, and one card or all four
// crossing between the page and the scene.

import { useEffect, useState } from 'react'
import { Surface, SurfaceCanvas, createSurfaceLight, useSurfaceRefresh, type SurfaceEdgeLight, type SurfaceLighting } from '@petepetrash/munari'
import { Button } from '../../components/system'
import './edgeLight.css'

const key = createSurfaceLight({ follow: 'pointer' })
const LIGHTING: SurfaceLighting = { key }
const EDGE_LIGHT: SurfaceEdgeLight = {}

const CARDS = [
  { id: 'deployments', title: 'Deployments', value: '128', note: 'this week, 3 rolled back' },
  { id: 'revenue', title: 'Revenue', value: '$48,210', note: 'up 12% on last month' },
  { id: 'project', title: 'Project', value: 'Atlas', note: 'due in 9 days' },
  { id: 'controls', title: 'Controls', value: '4 of 6', note: 'switched on' },
] as const

function Card({ card, mixed }: { card: (typeof CARDS)[number]; mixed: boolean }) {
  const refresh = useSurfaceRefresh()
  // A press outside the card changes its corners, which the scene shows only after a new capture (docs/capture-engines.md).
  useEffect(() => refresh(), [refresh, mixed])
  return (
    <article className="edge-light-card" data-mixed={mixed || undefined}>
      <h2>{card.title}</h2>
      <p className="edge-light-value">{card.value}</p>
      <p>{card.note}</p>
    </article>
  )
}

export function EdgeLightApp() {
  const [inScene, setInScene] = useState(true)
  const [firstInScene, setFirstInScene] = useState(true)
  const [mixed, setMixed] = useState(false)
  return (
    <div className="edge-light">
      <nav className="edge-light-controls">
        <Button compact variant="outline" onClick={() => setInScene((on) => !on)}>{inScene ? 'Put the cards on the page' : 'Lift the cards'}</Button>
        <Button compact variant="outline" onClick={() => setFirstInScene((on) => !on)}>{firstInScene ? 'Put Deployments on the page' : 'Lift Deployments'}</Button>
        <Button compact variant="outline" onClick={() => setMixed((on) => !on)}>{mixed ? 'Same radius on every corner' : 'Different radius on each corner'}</Button>
      </nav>
      <main className="edge-light-grid">
        {CARDS.map((card) => (
          <Surface key={card.id} canvasId="edge-light" inScene={inScene && (card.id !== 'deployments' || firstInScene)} edgeLight={EDGE_LIGHT}>
            <Card card={card} mixed={mixed && card.id === 'deployments'} />
          </Surface>
        ))}
      </main>
      <SurfaceCanvas id="edge-light" camera={{ fov: 75 }} lighting={LIGHTING} style={{ position: 'fixed', inset: 0 }} />
    </div>
  )
}
