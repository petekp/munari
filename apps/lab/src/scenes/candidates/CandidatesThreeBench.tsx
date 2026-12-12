// Three.js candidates bench — hosts the legacy R3F/TSL candidates (ripple,
// billow, unroll, dissolve, analyze, delete) lazily so `/gpu` copy keeps zero
// Three.js imports.

import { SurfaceCanvas } from '@petepetrash/munari'
import { CANDIDATES_CANVAS_ID, FOV, PixelPerfect } from './candidateStage'
import { CandidateAnalyze } from './CandidateAnalyze'
import { CandidateBillow } from './CandidateBillow'
import { CandidateDelete } from './CandidateDelete'
import { CandidateDissolve } from './CandidateDissolve'
import { CandidateRipple } from './CandidateRipple'
import { CandidateUnroll } from './CandidateUnroll'

export type LegacyCandidateId = 'ripple' | 'billow' | 'unroll' | 'dissolve' | 'analyze' | 'delete'

const LEGACY_BODIES = {
  ripple: CandidateRipple,
  billow: CandidateBillow,
  unroll: CandidateUnroll,
  dissolve: CandidateDissolve,
  analyze: CandidateAnalyze,
  delete: CandidateDelete,
} as const

export function CandidatesThreeBench({ id }: { readonly id: LegacyCandidateId }) {
  const Body = LEGACY_BODIES[id]
  return (
    <>
      <Body key={id} />
      <SurfaceCanvas
        id={CANDIDATES_CANVAS_ID}
        // The candidates step their effects in useFrame without requesting
        // frames, so they draw on every display refresh.
        frameloop="always"
        softwareRendering="allow"
        pointerMode="surfaces"
        style={{ position: 'fixed', inset: 0, zIndex: 40 }}
        gl={{ alpha: true, antialias: true }}
        camera={{ fov: FOV, position: [0, 0, 1000] }}
        onCreated={(state) => {
          state.gl.setClearAlpha(0)
          window.__r3f = state
        }}
      >
        <PixelPerfect />
      </SurfaceCanvas>
    </>
  )
}
