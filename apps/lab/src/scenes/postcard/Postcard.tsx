// Postcard — a live HTML form that lifts off the page as bending paper.
// The lamp lights the page and the card, so the card casts its shadow in both
// presentations; the form keeps its React state through every handoff.
import { useEffect, useMemo, useRef } from 'react'
import { Loading, LoadingPending, useCaptureSupport } from '@petepetrash/munari'
import { LightLamp } from '../light/LightLamp'
import { useLightOpening } from '../light/lightOpening'
import { useLightReducedMotion } from '../light/lightMotion'
import { createLightFlyerStore } from '../light/lightFlyer'
import { PostcardStage } from './PostcardStage'
import { DemoHost, useDemoViewport } from '../../components/DemoHost'
import '../../components/lit.css'
import '../light/light.css'
import './postcard.css'

export function PostcardApp() {
  return <DemoHost className="light-theme"><PostcardPage /></DemoHost>
}

// The postmark a stamp adds is the page's only Archivo Narrow text. Unloaded,
// its face starts loading on the first stamp, and under font-display: block the
// postmark draws no text until it arrives. It loads after the ready mark so it
// never delays the opening, and not at all under Save-Data, where the first
// stamp loads it.
const POSTMARK_FONT = '700 11px "Archivo Narrow"'

// The Network Information API, which TypeScript's DOM types do not declare.
interface SaveDataNavigator extends Navigator {
  readonly connection?: { readonly saveData?: boolean }
}

function saveDataRequested(): boolean {
  const { connection }: SaveDataNavigator = navigator
  return connection?.saveData === true
}

function usePostmarkFace(ready: boolean) {
  useEffect(() => {
    if (ready && !saveDataRequested()) void document.fonts.load(POSTMARK_FONT, 'par avion')
  }, [ready])
}

function PostcardPage() {
  const supported = useCaptureSupport()
  const reduced = useLightReducedMotion()
  const viewportRef = useDemoViewport()
  const pageRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLElement>(null)
  const opening = useLightOpening()
  const flyer = useMemo(createLightFlyerStore, [])
  usePostmarkFace(opening.ready)
  return (
    <Loading late={opening.late}>
    {!opening.settled && <LoadingPending label="light" />}
    <div ref={pageRef} data-page-ready={opening.ready || undefined} className="light-page absolute inset-0 overflow-y-auto overscroll-contain">
      <main ref={innerRef} className="light-inner mx-auto max-w-[1260px]">
        <LightLamp flyer={flyer} pageRef={pageRef} innerRef={innerRef} effectsEnabled={opening.effectsEnabled} onReady={opening.onReady}>
          {({ mastheadRef }) => (
            <section ref={mastheadRef} className="postcard-page" aria-label="A live postcard">
              <PostcardStage flyer={flyer} viewportRef={viewportRef} supported={supported && !opening.native} reduced={reduced} effectsEnabled={opening.effectsEnabled} />
            </section>
          )}
        </LightLamp>
      </main>
    </div>
    </Loading>
  )
}
