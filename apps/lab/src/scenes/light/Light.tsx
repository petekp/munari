// Light — a selectable headline lit by one draggable lamp.
// The page scrolls inside the demo viewport; the bulb stays in its overlay.
// Native fallback keeps the same headline without the lighting canvases.
import { useRef } from 'react'
import { Loading, LoadingPending } from '@petepetrash/munari'
import { LightLamp } from './LightLamp'
import { LightHeadline } from './LightHeadline'
import { useLightOpening } from './lightOpening'
import { DemoHost } from '../../components/DemoHost'
import './light.css'

export function LightApp() {
  return <DemoHost className="light-theme"><LightPage /></DemoHost>
}

function LightPage() {
  const pageRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLElement>(null)
  const opening = useLightOpening()
  return (
    <Loading late={opening.late}>
      {!opening.settled && <LoadingPending label="light" />}
      <div ref={pageRef} data-page-ready={opening.ready || undefined} className="light-page absolute inset-0 overflow-y-auto overscroll-contain">
        <main ref={innerRef} className="light-inner mx-auto max-w-[1260px]">
          <LightLamp pageRef={pageRef} innerRef={innerRef} effectsEnabled={opening.effectsEnabled} onReady={opening.onReady}>
            {content => <LightHeadline {...content} />}
          </LightLamp>
        </main>
      </div>
    </Loading>
  )
}
