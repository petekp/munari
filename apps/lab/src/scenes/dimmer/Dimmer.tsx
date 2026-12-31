// Dimmer — a smart home panel lit by its own brightness slider, in three designs
// to choose from (?scene=dimmer&look=a|b|c).
//
// Ownership: this file holds the room's values and the switch between looks. A
// look's code loads when it is chosen. DimmerLook.tsx draws a look.

import { lazy, Suspense, useState } from 'react'
import { SurfaceCanvas } from '@petepetrash/munari/gpu'
import { CANVAS_ID } from './DimmerLook'
import { useRoom } from './dimmerRoom'
import './dimmer.css'

const LOOKS = [
  { id: 'a', name: 'Gallery', Look: lazy(() => import('./DimmerGallery').then((m) => ({ default: m.DimmerGallery }))) },
  { id: 'b', name: 'Console', Look: lazy(() => import('./DimmerConsole').then((m) => ({ default: m.DimmerConsole }))) },
  { id: 'c', name: 'Pebbles', Look: lazy(() => import('./DimmerPebbles').then((m) => ({ default: m.DimmerPebbles }))) },
] as const

type LookEntry = (typeof LOOKS)[number]

function lookFromAddress(): LookEntry {
  const asked = new URLSearchParams(window.location.search).get('look')
  return LOOKS.find((look) => look.id === asked) ?? LOOKS[0]
}

function keepInAddress(look: LookEntry) {
  const address = new URL(window.location.href)
  address.searchParams.set('look', look.id)
  window.history.replaceState(window.history.state, '', address)
}

export function DimmerApp() {
  const room = useRoom()
  const [look, setLook] = useState(lookFromAddress)
  const { Look } = look
  return (
    <main className="dimmer" data-look={look.id}>
      <SurfaceCanvas id={CANVAS_ID} frameloop="demand" style={{ width: '100%', height: '100%' }}>
        <Suspense fallback={null}>
          <Look key={look.id} room={room} />
        </Suspense>
      </SurfaceCanvas>
      <nav className="dimmer-switch" aria-label="Look">
        {LOOKS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            aria-pressed={entry.id === look.id}
            onClick={() => {
              keepInAddress(entry)
              setLook(entry)
            }}
          >
            {entry.name}
          </button>
        ))}
      </nav>
    </main>
  )
}
