// The crossing's tweak panel — a DOM overlay outside the canvas.
//
// Sliders write into the live bag in refractionTuning.ts. The material and
// the field pass both re-read that bag every frame, so a slider takes
// effect with no remount — including `field texel px`, which resizes the
// render target in place. The copy button puts the bag on the clipboard as
// JSON, ready to paste back over the committed defaults.
//
// Scrub while dragging: relief is zero at both ends of the crossing, so a
// slider moved with the scrub parked at 0 or 1 appears to do nothing at all.

import { useCallback } from 'react'
import { BagSlider, TuningGroup, TuningPanel, copyKnobValues } from '@/components/TuningPanel'
import {
  REFRACTION_GROUPS,
  refractionTuning,
} from './refractionTuning'

export function RefractionTweaks({ onChange }: { readonly onChange?: () => void }) {
  const dump = useCallback(() => {
    copyKnobValues(JSON.stringify({ refraction: refractionTuning }, null, 2))
  }, [])

  return (
    <TuningPanel title="refraction tweaks" side="right" zIndex={200} onCopy={dump}>
      {REFRACTION_GROUPS.map((g) => (
        <TuningGroup key={g.title} title={g.title} initialState={g.title === 'drop' ? 'open' : 'closed'}>
          {g.knobs.map((k) => (
            <BagSlider key={k.key} bag={refractionTuning} knob={k} onChange={onChange} />
          ))}
        </TuningGroup>
      ))}
    </TuningPanel>
  )
}
