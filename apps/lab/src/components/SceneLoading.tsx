// Scene loading — when the site reveals a scene and the demo frame that
// holds it.
//
// The law: a scene is revealed once everything in it has loaded, or at the
// late notice on its page presentation, and lifts to the scene when that is
// ready (docs/loading/decisions.md D3).
//
// Ownership: <Loading> reports; siteOpening.ts reveals.

import { type ReactNode } from 'react'
import { Loading } from '@petepetrash/munari'
import { revealScene } from './siteOpening'
export { DemoFrame } from './DemoFrame'

// A scene that is still loading this long is revealed on its page
// presentation, and lifts to the scene when that is ready (docs/loading/
// decisions.md D3). The same limit as Light's graphics (decision #57).
const REVEAL_LATE_MS = 4000
const revealLoaded = () => revealScene('loaded')
const revealLate = () => revealScene('late')

/** Reveal the scene once everything in it has loaded, or at the late notice. */
export function SceneLoading({ children }: { readonly children: ReactNode }) {
  return (
    <Loading onLoaded={revealLoaded} late={{ afterMs: REVEAL_LATE_MS, onLate: revealLate }}>
      {children}
    </Loading>
  )
}
