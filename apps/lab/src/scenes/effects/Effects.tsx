// Effects — one card that draws a page shadow, an edge light and an effect of
// its own from one `effects` list (?scene=effects). `effectsKeyRing.ts` makes
// the third with `defineSurfaceEffect`.
//
// The card rises on a spring and comes back down in the scene. The page takes
// it back only after the scene has drawn it flat, so the landing changes
// nothing on screen. The checkboxes take an effect out of the list and put it back.

import { useState } from 'react'
import { Surface, SurfaceCanvas, createSurfaceLight, edgeLight, pageShadow, requestGpuFrame, type SurfaceFrameContext, type SurfaceLighting } from '@petepetrash/munari/gpu'
import { createSpring, SPRING_GENTLE } from '../../behaviors/spring'
import { Button, Check } from '../../components/system'
import { keyRing } from './effectsKeyRing'
import './effects.css'

const key = createSurfaceLight({ follow: 'pointer' })
const LIGHTING: SurfaceLighting = { key }
const LIFT_PX = 56
const RING_COLOR = [1, 0.72, 0.3] as const

type EffectId = 'shadow' | 'light' | 'ring'
const EFFECTS: readonly { readonly id: EffectId; readonly label: string }[] = [
  { id: 'shadow', label: 'Page shadow' },
  { id: 'light', label: 'Edge light' },
  { id: 'ring', label: 'Key ring' },
]

function Order() {
  const [packed, setPacked] = useState(0)
  const [note, setNote] = useState('')
  return (
    <article className="effects-card">
      <h2>Order 1184</h2>
      <p className="effects-value">{packed} of 6 packed</p>
      <input className="effects-note" aria-label="Note" placeholder="Note" value={note} onChange={(event) => setNote(event.target.value)} />
      <Button compact disabled={packed === 6} onClick={() => setPacked((count) => count + 1)}>Pack one</Button>
    </article>
  )
}

export function EffectsApp() {
  const [isLifted, setIsLifted] = useState(true)
  const [isInScene, setIsInScene] = useState(true)
  const [listed, setListed] = useState<ReadonlySet<EffectId>>(() => new Set(EFFECTS.map(({ id }) => id)))
  const [altitude] = useState(() => createSpring(0, SPRING_GENTLE))

  const toggle = (id: EffectId, isListed: boolean) => setListed((current) => new Set(isListed ? [...current, id] : [...current].filter((other) => other !== id)))
  const lift = () => {
    setIsLifted(!isLifted)
    if (!isLifted) setIsInScene(true)
    // The canvas rests while the card is still, and a new target alone does not wake it.
    requestGpuFrame('effects')
  }
  const rise = ({ basePose, dtMs, presentation, setPose }: SurfaceFrameContext) => {
    if (presentation !== 'scene') {
      altitude.snap(0)
      return false
    }
    const wasFlat = altitude.get().value === 0
    altitude.setTarget(isLifted ? LIFT_PX : 0)
    const isMoving = altitude.step(dtMs)
    const { value } = altitude.get()
    setPose({ ...basePose, z: basePose.z + value })
    if (!isLifted && value === 0 && wasFlat) setIsInScene(false)
    return isMoving || (!isLifted && isInScene)
  }

  return (
    <div className="effects">
      <nav className="effects-controls" data-ground="ink">
        <Button compact variant="outline" onClick={lift}>{isLifted ? 'Put the card on the page' : 'Lift the card'}</Button>
        {EFFECTS.map(({ id, label }) => <Check key={id} label={label} checked={listed.has(id)} onChange={(isListed) => toggle(id, isListed)} />)}
      </nav>
      <Surface
        canvasId="effects"
        inScene={isInScene}
        effects={[
          listed.has('shadow') && pageShadow({ opacity: 0.5, blur: 18 }),
          listed.has('light') && edgeLight(),
          listed.has('ring') && keyRing({ color: RING_COLOR }),
        ]}
        onFrame={rise}
      >
        <Order />
      </Surface>
      <SurfaceCanvas id="effects" lighting={LIGHTING} style={{ position: 'fixed', inset: 0 }} />
    </div>
  )
}
