// Edge light — four cards whose rounded outlines catch the pointer's light
// (?scene=edge-light). Each card wears the finish's `edgeLight` with its
// default look; the light and its corners are the library's.
//
// Two controls try the cases the light has to hold through: a CSS
// `border-radius` that differs on every corner, and one card or all four
// crossing between the page and the scene.

import { useState } from 'react'
import { Surface, SurfaceCanvas, createSurfaceLight, type SurfaceFinish, type SurfaceLighting } from '@petepetrash/munari'
import { Button } from '../../components/system'
import './edgeLight.css'

const key = createSurfaceLight({ follow: 'pointer' })
const LIGHTING: SurfaceLighting = { key }
// A matte body, so what shows at the outline is the edge light. The gain brings
// the lit face near the page copy's color, so lifting a card barely changes it.
const FINISH: SurfaceFinish = { color: '#1b1b1d', roughness: 1, specularIntensity: 0, lightGain: 5.5, edgeLight: {} }

const CARDS = [
  { id: 'deployments', title: 'Deployments', value: '128', note: 'this week, 3 rolled back' },
  { id: 'revenue', title: 'Revenue', value: '$48,210', note: 'up 12% on last month' },
  { id: 'project', title: 'Project', value: 'Atlas', note: 'due in 9 days' },
  { id: 'controls', title: 'Controls', value: '4 of 6', note: 'switched on' },
] as const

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
      <main className="edge-light-grid" data-mixed={mixed || undefined}>
        {CARDS.map((card) => (
          <Surface key={card.id} canvasId="edge-light" inScene={inScene && (card.id !== 'deployments' || firstInScene)} finish={FINISH}>
            <article className="edge-light-card" data-card={card.id}>
              <h2>{card.title}</h2>
              <p className="edge-light-value">{card.value}</p>
              <p>{card.note}</p>
            </article>
          </Surface>
        ))}
      </main>
      <SurfaceCanvas id="edge-light" lighting={LIGHTING} style={{ position: 'fixed', inset: 0 }} />
    </div>
  )
}
