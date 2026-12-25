// The crystal's tweak panel — a DOM overlay outside the canvas.
//
// Sliders write into the live bag in crystalTuning.ts, which the frame loop
// re-reads every frame, so a knob takes effect with no remount. The same bag
// is what the pointer correction reads, so a knob moves the picture and the
// click together and they cannot be tuned apart.
//
// Parking is the exception: it is React state on the scene, not a tuned
// number, because it changes what the scene LISTENS to rather than what it
// draws. `p` is the control and this box reports it — see Crystal.tsx.

import { useCallback } from 'react'
import { BagSlider, TuningGroup, TuningPanel, copyKnobValues } from '@/components/TuningPanel'
import { CRYSTAL_GROUPS, crystalTuning } from './crystalTuning'

export function CrystalTweaks({
  parked,
  onParked,
}: {
  parked: boolean
  onParked: (next: boolean) => void
}) {
  const dump = useCallback(() => {
    copyKnobValues(JSON.stringify({ crystal: crystalTuning }, null, 2))
  }, [])

  return (
    <TuningPanel title="crystal tweaks" side="right" zIndex={200} onCopy={dump}>
      <label className="crystal-park">
        <input
          type="checkbox"
          checked={parked}
          onChange={(e) => onParked(e.target.checked)}
        />
        <span>park the crystal</span>
        <kbd>P</kbd>
      </label>
      {CRYSTAL_GROUPS.map((g) => (
        <TuningGroup key={g.title} title={g.title} initialState={g.title === 'optics' ? 'open' : 'closed'}>
          {g.knobs.map((k) => (
            <BagSlider key={k.key} bag={crystalTuning} knob={k} />
          ))}
        </TuningGroup>
      ))}
    </TuningPanel>
  )
}
