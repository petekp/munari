// Three.js page reveal — the `<Loading>` boundary a Three.js page renders
// inside, holding its reveal while the page's code loads.
//
// The law: this module imports nothing a page does not need, so its chunk is
// small and the reveal mounts before the page's code and Three.js arrive.
//
// The fault: it lived in ThreeRoomStage.tsx, whose chunk also carries the
// room's drei Environment, OrbitControls and ContactShadows. On m2
// (2026-12-13, Chrome 159, headless, 100 KB/s with 300 ms latency) the reveal
// of a page outside the room mounted at 10.9 s, after that chunk's 31 files,
// about 520 KB, had arrived; such a page never runs the 25 KB ThreeRoomStage
// chunk itself.
//
// Ownership: App.tsx lazy-loads this module to keep `@petepetrash/munari` out
// of its static closure (tests/boundary.test.ts) and starts the page's code
// beside it (lib/lazyPage.ts).
import { Suspense, type ReactNode } from 'react'
import { LoadingPending } from '@petepetrash/munari'
import { SceneLoading } from './SceneLoading'

export function ThreePageLoading({ children }: { readonly children: ReactNode }) {
  return (
    <SceneLoading>
      <Suspense fallback={<LoadingPending label="scene code" holdLate />}>{children}</Suspense>
    </SceneLoading>
  )
}
