// The genie scene's tweak panel — a DOM overlay, deliberately OUTSIDE
// the windows and their flights, for the same reason GlassTweaks.tsx
// states in full: a tuning surface has to be the one thing in the frame
// you can trust, so measurement infrastructure stays out of the
// excursion. Sliders write into genieTuning and apply live; React state
// here is only the panel's own chrome.

import { useCallback } from 'react'
import { BagSlider, TuningGroup, TuningPanel, copyKnobValues } from '@/components/TuningPanel'
import {
  GENIE_KNOB_GROUPS,
  applyGenieKnobs,
  dumpGenieKnobs,
  genieTuning,
} from './genieTuning'

export function GenieTweakPanel() {
  // A tuning session is worth nothing if it cannot leave the browser:
  // paste-ready knob values.
  const dump = useCallback(() => {
    copyKnobValues(dumpGenieKnobs())
  }, [])

  return (
    <TuningPanel title="genie tweaks" side="right" zIndex={200} onCopy={dump}>
      {GENIE_KNOB_GROUPS.map((g) => (
        <TuningGroup key={g.title} title={g.title} initialState="open">
          {g.knobs.map((k) => (
            <BagSlider key={k.key} bag={genieTuning} knob={k} onChange={() => applyGenieKnobs()} />
          ))}
        </TuningGroup>
      ))}
    </TuningPanel>
  )
}
