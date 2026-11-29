// Light bounce tweak panel — updates the mutable tuning ref and wakes WebGPU.

import { useCallback, useState } from 'react'
import { TuningGroup, TuningPanel, TuningSlider } from '@/components/TuningPanel'
import { BOUNCE_KNOB_GROUPS, type BounceKnob, type MutableBounceTuning } from './frontierBounceTuning'

function Row({
  knob,
  tuningRef,
  onChange,
}: {
  readonly knob: BounceKnob
  readonly tuningRef: { readonly current: MutableBounceTuning }
  readonly onChange: () => void
}) {
  const [value, setValue] = useState(() => tuningRef.current[knob.key])

  const onValueChange = useCallback(
    (next: number) => {
      setValue(next)
      tuningRef.current[knob.key] = next
      onChange()
    },
    [knob, tuningRef, onChange],
  )

  return (
    <TuningSlider
      label={knob.label}
      min={knob.min}
      max={knob.max}
      step={knob.step}
      value={value}
      onValueChange={onValueChange}
    />
  )
}

export function FrontierBounceTweaks({
  tuningRef,
  onChange,
}: {
  readonly tuningRef: { readonly current: MutableBounceTuning }
  readonly onChange: () => void
}) {
  const copy = useCallback(() => {
    const out = JSON.stringify({ bounce: tuningRef.current }, null, 2)
    // eslint-disable-next-line no-console
    console.log(out)
    void navigator.clipboard?.writeText(out).catch(() => {})
  }, [tuningRef])

  return (
    <TuningPanel title="light bounce tweaks" side="right" zIndex={200} onCopy={copy}>
      {BOUNCE_KNOB_GROUPS.map((group, index) => (
        <TuningGroup key={group.title} title={group.title} initialState={index === 0 ? 'open' : 'closed'}>
          {group.knobs.map((knob) => (
            <Row key={knob.key} knob={knob} tuningRef={tuningRef} onChange={onChange} />
          ))}
        </TuningGroup>
      ))}
    </TuningPanel>
  )
}
