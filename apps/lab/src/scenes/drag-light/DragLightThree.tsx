// The drag light's panel on the three.js entry, with no light.

import { useState } from 'react'
import { Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari'
import { DragLightPanel } from './DragLightPanel'

const CANVAS_ID = 'drag-light-three'

export function DragLightThree({ onPresentationChange }: { onPresentationChange: (presentation: SurfacePresentation) => void }) {
  const [level, setLevel] = useState(60)
  const [color, setColor] = useState('#ff9a3d')
  return (
    <>
      <Surface canvasId={CANVAS_ID} inScene onPresentationChange={onPresentationChange}>
        <DragLightPanel level={level} color={color} onLevel={setLevel} onColor={setColor} />
      </Surface>
      <SurfaceCanvas id={CANVAS_ID} style={{ position: 'fixed', inset: 0 }} />
    </>
  )
}
