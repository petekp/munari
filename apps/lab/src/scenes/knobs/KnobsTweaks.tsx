// The knobs scene's tweak panel — a DOM overlay, deliberately OUTSIDE
// the Canvas and the captured Surface, for the reason GlassTweaks.tsx
// carries in full: a tuning surface has to be the one thing in the
// frame you can trust, so measurement infrastructure stays out of the
// excursion. Sliders write into knobsTuning and apply live;
// React state here is only the panel's own chrome.
//
// It anchors top-LEFT where Genie's anchors right: the slab owns the
// right rail, and a tuning surface must not stand on the pixels it is
// tuning.

import { useCallback } from 'react'
import { BagSlider, TuningGroup, TuningPanel, copyKnobValues } from '@/components/TuningPanel'
import {
  KNOBS_TUNING_GROUPS,
  applyKnobsTuning,
  bumpTuningRev,
  dumpKnobsTuning,
  knobsTuning,
} from './knobsTuning'

export function KnobsTweakPanel() {
  // A tuning session is worth nothing if it cannot leave the browser:
  // paste-ready values for baking back into the constants and the
  // var() defaults they mirror.
  const dump = useCallback(() => {
    copyKnobValues(dumpKnobsTuning())
  }, [])

  return (
    <TuningPanel title="knobs tweaks" side="left" zIndex={200} ground="ink" onCopy={dump}>
      {KNOBS_TUNING_GROUPS.map((g) => (
        <TuningGroup key={g.title} title={g.title} initialState="open">
          {g.knobs.map((k) => (
            <BagSlider
              key={k.key}
              bag={knobsTuning}
              knob={k}
              onChange={() => {
                applyKnobsTuning()
                // Geometry knobs can't be dripped — vertex counts change — so
                // they announce a re-machine.
                if (k.rebuild) bumpTuningRev()
              }}
            />
          ))}
        </TuningGroup>
      ))}
    </TuningPanel>
  )
}
