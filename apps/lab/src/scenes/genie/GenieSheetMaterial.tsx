// Genie sheet material — what a flying window's sheet wears, and the meshes
// that build every sheet while the desk is still. genieSheets.ts makes the
// materials, genieNodes.ts owns their shaders, and Genie.tsx owns the flights.
import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import * as THREE from 'three'
import { Surface, useSurfaceNodes, useSurfaceTexture } from '@petepetrash/munari'
import { WIN_IDS } from './genieSchede'
import { FILM_WIN } from './GenieWindowBody'
import type { WinId } from './GenieGestures'
import type { GenieSheet, GenieSheets } from './genieSheets'

// ── the sheet's material ────────────────────────────────────────────────

/** Points a window's sheet at the presenter it is mounted on. */
export function GenieMaterial({ sheet, shade }: { sheet: GenieSheet; shade: [number, number] }) {
  const texture = useSurfaceTexture()
  const { radii, size } = useSurfaceNodes()
  const [fadeStart, fadeEnd] = shade
  useLayoutEffect(() => {
    sheet.map.value = texture
    // The presenter's own vectors, which it writes in place.
    sheet.radii.value = radii.value
    sheet.size.value = size.value
    sheet.shade.edge.value.set(fadeStart, fadeEnd)
  }, [sheet, texture, radii, size, fadeStart, fadeEnd])
  return <primitive object={sheet.material} attach="material" />
}

// ── sheets built at load ────────────────────────────────────────────────
//
// A flight's presenters wait for their pipelines before they draw, and
// with shaders no cache holds that wait is the length of a shader compile.
// These meshes wear the very materials the flights wear, on a sheet with
// the flight's attributes, and stay mounted, so each flight finds its
// shader text and its pipelines in three's cache (genieSheets.ts).
//
// The front window goes first, with the film window's two materials: every
// pipeline a flight draws with. When the film is in front, another window's
// sheet stands in. The other windows share those pipelines and need only
// their own shader text, so they wait until the first group is built and
// nothing is flying. A press right after load then waits for no
// more than it did when the windows shared one build, and a flight shares the
// main thread with no build it does not need.
//
// `?prewarm=off` leaves the wait at the flight, for the first-flight probe.

// The film window always flies in its own two materials, never a plain sheet.
const PLAIN_WINS = WIN_IDS.filter((win) => win !== FILM_WIN)

export const PREWARM_OFF = new URLSearchParams(window.location.search).get('prewarm') === 'off'

export function GeniePrewarm({ sheets, front, flying, onReady }: {
  sheets: GenieSheets
  /** The window most likely to fly first, or null when every one is docked. Read once. */
  front: WinId | null
  flying: boolean
  /** Every sheet a flight can wear is built. */
  onReady: () => void
}) {
  const [first] = useState(front !== null && front !== FILM_WIN ? front : PLAIN_WINS[0])
  const [firstBuilt, setFirstBuilt] = useState(false)
  const [othersDue, setOthersDue] = useState(false)
  const markFirstBuilt = useCallback(() => setFirstBuilt(true), [])
  useEffect(() => {
    if (firstBuilt && !flying) setOthersDue(true)
  }, [firstBuilt, flying])
  const [geometry] = useState(() => {
    const plane = new THREE.PlaneGeometry(1, 1)
    plane.setAttribute('squeeze', new THREE.BufferAttribute(new Float32Array(plane.attributes.position.count), 1))
    return plane
  })
  useEffect(() => () => geometry.dispose(), [geometry])
  const { windows, film } = sheets
  const sheetsOf = (wins: readonly WinId[]) => wins.map((win) => windows[win].material)
  const others = sheetsOf(PLAIN_WINS.filter((win) => win !== first))
  const wearing = (materials: readonly THREE.Material[]) => materials.map((material) => (
    <mesh key={material.uuid} geometry={geometry}>
      <primitive object={material} attach="material" />
    </mesh>
  ))
  return (
    <>
      <Surface.Prewarm onReady={markFirstBuilt}>{wearing([...sheetsOf(first ? [first] : []), film.outer, film.material])}</Surface.Prewarm>
      {othersDue && <Surface.Prewarm onReady={onReady}>{wearing(others)}</Surface.Prewarm>}
    </>
  )
}
