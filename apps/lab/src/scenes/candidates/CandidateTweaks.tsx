// The candidates' tweak panel — a DOM overlay outside the canvas, showing
// only the active candidate's knobs. Sliders write into the live bags in
// candidateTuning.ts; materials pick the values up on their next frame, and
// durations on the next run. The copy button puts the active bag on the
// clipboard as JSON, ready to paste back over the committed defaults.

import { useCallback } from 'react'
import { BagSlider, TuningGroup, TuningPanel, copyKnobValues } from '@/components/TuningPanel'
import {
  ANALYZE_GROUPS,
  COPY_GROUPS,
  DELETE_GROUPS,
  DISSOLVE_GROUPS,
  RIPPLE_GROUPS,
  UNROLL_GROUPS,
  analyzeTuning,
  copyTuning,
  deleteTuning,
  dissolveTuning,
  rippleTuning,
  unrollTuning,
  type CandidateKnobGroup,
} from './candidateTuning'

function BagGroups<B extends Record<string, number>>({
  bag,
  groups,
}: {
  bag: B
  groups: CandidateKnobGroup<B>[]
}) {
  return (
    <>
      {groups.map((g) => (
        <TuningGroup key={g.title} title={g.title} initialState="open">
          {g.knobs.map((k) => (
            <BagSlider key={k.key} bag={bag} knob={k} />
          ))}
        </TuningGroup>
      ))}
    </>
  )
}

function panelFor<B extends Record<string, number>>(bag: B, groups: CandidateKnobGroup<B>[]) {
  return { bag, body: <BagGroups bag={bag} groups={groups} /> }
}

const PANELS = {
  ripple: panelFor(rippleTuning, RIPPLE_GROUPS),
  // Billow is the ripple mechanism on a lone button — one bag, one set of
  // knobs, tuned once for both.
  billow: panelFor(rippleTuning, RIPPLE_GROUPS),
  unroll: panelFor(unrollTuning, UNROLL_GROUPS),
  dissolve: panelFor(dissolveTuning, DISSOLVE_GROUPS),
  analyze: panelFor(analyzeTuning, ANALYZE_GROUPS),
  copy: panelFor(copyTuning, COPY_GROUPS),
  delete: panelFor(deleteTuning, DELETE_GROUPS),
} as const

export type TweakableCandidateId = keyof typeof PANELS

export function CandidateTweaks({ id }: { id: TweakableCandidateId }) {
  const panel = PANELS[id]

  const dump = useCallback(() => {
    copyKnobValues(JSON.stringify({ [id]: panel.bag }, null, 2))
  }, [id, panel])

  // Keyed on the candidate so every slider re-seeds from the right bag when
  // the rail switches.
  return (
    <TuningPanel key={id} title={`${id} tweaks`} side="right" zIndex={200} onCopy={dump}>
      {panel.body}
    </TuningPanel>
  )
}
