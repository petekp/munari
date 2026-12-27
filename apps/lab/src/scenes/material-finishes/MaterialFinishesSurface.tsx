// Finish card — retained HTML on a WebGPU Surface that wears a compiled
// finish, optionally tilting toward the pointer via analytic springs.
//
// The law: the HTML owns text, focus, form state and input; the finish owns
// shading only, so the pointer maps through the posed quad (`ctx.pose`) and
// turns the compiled finish's normals with the same rotation (`FinishDemoStage`).
// The content root paints `var(--munari-body)`, which Munari sets to the
// finish's color on the page copy and to transparent in the capture.
//
// Ownership: `@petepetrash/munari/gpu` owns the finish pipeline and host; this
// module owns the card's markup.

import { lazy, type CSSProperties, type ReactNode } from 'react'
import { Surface, type SurfaceFinish } from '@petepetrash/munari/gpu'
import { usePointerTilt } from './materialFinishesPointerTilt'
import type { CardRenderer, CardTilt, FinishId } from './materialFinishesTuning'

const ThreeSurface = lazy(() => import('./MaterialFinishesThree').then((module) => ({ default: module.ThreeSurface })))

export interface FinishCardProps {
  readonly canvasId: string
  readonly inScene: boolean
  readonly finish: SurfaceFinish
  readonly finishId?: FinishId
  /** Default `gpu`. `three` does not tilt. */
  readonly renderer?: CardRenderer
  readonly tilt: CardTilt
  readonly className?: string
  readonly style?: CSSProperties
  readonly children: ReactNode
}

export function FinishCard({ canvasId, inScene, finish, finishId, renderer = 'gpu', tilt, className = '', style, children }: FinishCardProps) {
  const place = inScene ? 'mf-card--scene' : 'mf-card--page'
  const onFrame = usePointerTilt(canvasId, tilt === 'pointer')

  const card = (
    <div className={`mf-card ${place} ${className}`.trim()} data-finish={finishId} style={style}>
      {children}
    </div>
  )
  if (renderer === 'three') return <ThreeSurface canvasId={canvasId} inScene={inScene} finish={finish}>{card}</ThreeSurface>
  return <Surface canvasId={canvasId} inScene={inScene} finish={finish} onFrame={onFrame}>{card}</Surface>
}
