// Genie sheet material — the node material a flying window's sheet wears,
// and the meshes that build every flight pipeline while the desk is still.
// genieNodes.ts owns the shader; Genie.tsx owns the flights that wear it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { MeshBasicNodeMaterial } from 'three/webgpu'
import { Surface, useSurfaceNodes, useSurfaceTexture } from '@petepetrash/munari'
import { createGenieMaterial, createGenieShade } from './genieNodes'
import { FilmCompositeMaterial, SHADE_FADE } from './GenieFilmMaterial'

// ── the sheet's material ────────────────────────────────────────────────

export function GenieMaterial({ shade }: { shade: [number, number] }) {
  const surface = useSurfaceNodes()
  const [values] = useState(() => createGenieShade(SHADE_FADE))
  const [fadeStart, fadeEnd] = shade
  useLayoutEffect(() => {
    values.edge.value.set(fadeStart, fadeEnd)
  }, [values, fadeStart, fadeEnd])
  // Surface creates every DOM texture premultiplied (decisions.md #5).
  // This material only owns the matching blend rule (genieNodes.ts).
  const material = useMemo(() => createGenieMaterial(surface, values), [surface, values])
  useLayoutEffect(() => () => material.dispose(), [material])
  return <primitive object={material} attach="material" />
}

// ── pipelines built at load ─────────────────────────────────────────────
//
// A flight's presenters wait for their pipelines before they draw, and
// with shaders no cache holds that wait is the length of a shader compile.
// These meshes wear every material a flight draws with, on a sheet with
// the flight's attributes, so the pipelines are built while the desk is
// still: the sheet, the film placeholder, and the film composite.
// `?prewarm=off` leaves the wait at the flight, for the first-flight probe.

export const PREWARM_OFF = new URLSearchParams(window.location.search).get('prewarm') === 'off'

function FilmPrewarmMaterial() {
  const chromeTexture = useSurfaceTexture()
  const material = useRef<MeshBasicNodeMaterial | null>(null)
  return (
    <FilmCompositeMaterial
      ref={material}
      chromeTexture={chromeTexture}
      filmRadius={0}
      uv={null}
      shade={[1, 1]}
      width={1}
      height={1}
    />
  )
}

export function GeniePrewarm({ onReady }: { onReady: () => void }) {
  const [sheet] = useState(() => {
    const geometry = new THREE.PlaneGeometry(1, 1)
    geometry.setAttribute('squeeze', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count), 1))
    return geometry
  })
  useEffect(() => () => sheet.dispose(), [sheet])
  return (
    <Surface.Prewarm onReady={onReady}>
      <mesh geometry={sheet}>
        <GenieMaterial shade={[1, 1]} />
      </mesh>
      <mesh geometry={sheet}>
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <mesh geometry={sheet}>
        <FilmPrewarmMaterial />
      </mesh>
    </Surface.Prewarm>
  )
}
