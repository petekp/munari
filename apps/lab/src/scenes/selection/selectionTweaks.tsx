// The bead's tweak panel — a DOM overlay outside the canvas.
//
// Sliders write into the live bag in selectionTuning.ts; the material picks
// the values up on its next frame, with no remount. The copy button puts the
// bag on the clipboard as JSON, ready to paste back over the committed
// defaults.

import { useCallback } from 'react'
import { BagSlider, TuningGroup, TuningPanel, copyKnobValues } from '@/components/TuningPanel'
import {
  SELECTION_GROUPS,
  selectionTuning,
} from './selectionTuning'

export function SelectionTweaks({ onChange }: { readonly onChange?: () => void } = {}) {
  const dump = useCallback(() => {
    copyKnobValues(JSON.stringify({ selection: selectionTuning }, null, 2))
  }, [])

  return (
    <TuningPanel title="selection tweaks" side="right" zIndex={200} onCopy={dump}>
      {SELECTION_GROUPS.map((g) => (
        <TuningGroup key={g.title} title={g.title} initialState="open">
          {g.knobs.map((k) => (
            <BagSlider key={k.key} bag={selectionTuning} knob={k} onChange={onChange} />
          ))}
        </TuningGroup>
      ))}
    </TuningPanel>
  )
}
