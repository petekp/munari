// Card stage — one finish drawn alone, where the key light reflects in it.
//
// The grid pages share one key among all their cards, so its reflection falls
// on one of them and the others are compared without a highlight. Here each
// finish gets the page to itself and the card sits under the reflection. The
// two renderers' pages share the layout, the light and the readiness rule, so
// that only the renderer differs.

import { useCallback, useEffect, useRef, useState } from 'react'
import { finishes, type FinishPreset } from '../../registry/finishes/finishes'
import { PARITY_KEY_PARAMS } from './parityData'
import { readRig } from './parityCard'

export const CAMERA_FOV = 42
export const CARD = { left: 390, top: 200, width: 280, height: 200 } as const
export const BACKDROP = { left: 360, top: 170, width: 340, height: 260 } as const
/** CSS px around the key's reflection on a flat card: the softbox's image, or the point's highlight with its falloff. */
const REFLECTION_REACH = { softbox: { x: 115, y: 45 }, point: { x: 50, y: 50 } } as const

export const rig = readRig()

export const STAGE_CSS = /* css */ `
.stage-slot { position: absolute; }
.stage-card {
  width: ${CARD.width}px;
  height: ${CARD.height}px;
  padding: 18px 20px;
  box-sizing: border-box;
  border-radius: 18px;
  background: var(--munari-body, transparent);
}
.stage-backdrop {
  width: ${BACKDROP.width}px;
  height: ${BACKDROP.height}px;
  background: linear-gradient(90deg, #ffffff 0 45%, #e85d04 45% 63%, #00b4d8 63% 81%, #1e293b 81%);
}
`

function isPreset(name: string | null): name is FinishPreset {
  return name !== null && Object.hasOwn(finishes, name)
}

export function readPreset(): FinishPreset {
  const name = new URLSearchParams(window.location.search).get('preset')
  if (!isPreset(name)) throw new Error(`No finish is named ${name}`)
  return name
}

/** Glass needs something behind it; every other finish hides what is there. */
export function hasBackdrop(preset: FinishPreset): boolean {
  return finishes[preset].transmission != null
}

export function StageBackdropDom() {
  return <div className="stage-backdrop" />
}

/** Where a flat card in the page's plane mirrors the key into the camera. */
function reflectionPoint() {
  const eye = { x: window.innerWidth / 2, y: window.innerHeight / 2, z: window.innerHeight / 2 / Math.tan((CAMERA_FOV * Math.PI) / 360) }
  const { x, y, z } = PARITY_KEY_PARAMS
  const share = eye.z / (eye.z + z)
  return { x: eye.x + (x - eye.x) * share, y: eye.y + (y - eye.y) * share }
}

export function readStageBoxes() {
  const at = reflectionPoint()
  const reach = REFLECTION_REACH[rig]
  const card = document.querySelector('.stage-card')?.getBoundingClientRect()
  if (card?.width !== CARD.width || card.height !== CARD.height) throw new Error(`The card is ${card?.width} by ${card?.height} px`)
  return [
    { id: 'card', ...CARD },
    { id: 'highlight', left: at.x - reach.x, top: at.y - reach.y, width: 2 * reach.x, height: 2 * reach.y },
  ]
}

/** Marks the page ready once every surface draws in the scene; `readErrors` runs at that moment. */
export function useStageReady(surfaces: number, readErrors: () => readonly string[] = () => []) {
  const drawn = useRef(new Set<string>())
  const [ready, setReady] = useState(false)
  const mark = useCallback(
    (id: string, presentation: string | null) => {
      if (presentation === 'scene') drawn.current.add(id)
      else drawn.current.delete(id)
      setReady(drawn.current.size >= surfaces)
    },
    [surfaces],
  )
  useEffect(() => {
    window.__parityBoxes = readStageBoxes
    window.__parityReady = false
    if (!ready) return
    let alive = true
    void document.fonts.ready.then(() =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (!alive) return
          window.__parityErrors = readErrors()
          window.__parityReady = true
        }),
      ),
    )
    return () => {
      alive = false
    }
  }, [ready, readErrors])
  return mark
}
