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

import { useCallback, useState } from 'react'
import { TuningGroup, TuningPanel, TuningSlider } from '@/components/TuningPanel'
import {
  REFRACTION_GROUPS,
  refractionTuning,
  type RefractionKnobDef,
} from './refractionTuning'

function Row({
  knob,
  onChange,
}: {
  knob: RefractionKnobDef<typeof refractionTuning>
  onChange?: () => void
}) {
  // Seeded from the live bag, so the panel shows the truth even when the
  // console has been poking the same values.
  const [value, setValue] = useState<number>(() => refractionTuning[knob.key])

  const onInput = useCallback(
    (nextValue: number) => {
      setValue(nextValue)
      const writable: Record<string, number> = refractionTuning
      writable[knob.key] = nextValue
      onChange?.()
    },
    [knob, onChange],
  )

  return (
    <TuningSlider
      label={knob.label}
      min={knob.min}
      max={knob.max}
      step={knob.step}
      value={value}
      onValueChange={onInput}
    />
  )
}

export function RefractionTweaks({ onChange }: { readonly onChange?: () => void }) {
  const dump = useCallback(() => {
    const out = JSON.stringify({ refraction: refractionTuning }, null, 2)
    // eslint-disable-next-line no-console
    console.log(out)
    void navigator.clipboard?.writeText(out).catch(() => {})
  }, [])

  return (
    <TuningPanel title="refraction tweaks" side="right" zIndex={200} onCopy={dump}>
      {REFRACTION_GROUPS.map((g) => (
        <TuningGroup key={g.title} title={g.title} initialState={g.title === 'drop' ? 'open' : 'closed'}>
          {g.knobs.map((k) => (
            <Row key={k.key} knob={k} onChange={onChange} />
          ))}
        </TuningGroup>
      ))}
    </TuningPanel>
  )
}
