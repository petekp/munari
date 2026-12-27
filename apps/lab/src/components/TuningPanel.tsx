// Lab tuning panel — shared DOM chrome around scene-owned live knobs.
//
// The panel stays outside the canvas so it remains a trustworthy instrument
// while a scene moves. Scenes still own their tuned values and every side
// effect; this module owns the shell, disclosure, and slider markup, the
// slider that reads and writes a plain bag of numbers, and the copy to the
// clipboard. It draws with the system's panel and slider (components/system).
// Position lives in tuningPanel.css, which docks the open panel as a bottom
// sheet on phones.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, CHEVRON, Panel, Slider, TextButton } from './system'
import './tuningPanel.css'

type TuningPanelSide = 'left' | 'right'
type TuningPanelLayer = 50 | 200

interface TuningPanelProps {
  title: string
  side: TuningPanelSide
  zIndex: TuningPanelLayer
  /** The system ground (tokens.css): paper by default, ink over a dark scene. */
  ground?: 'paper' | 'ink'
  onCopy: () => void
  children: ReactNode
}

/** Scenes write knob names in lower case; the system writes sentence case. */
function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function TuningPanel({ title, side, zIndex, ground = 'paper', onCopy, children }: TuningPanelProps) {
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const hide = useRef<HTMLButtonElement>(null)
  // Tweaks and the panel replace each other, so the button just pressed
  // unmounts and focus would fall to the page body. It moves to the button
  // that took its place.
  const focusSwitched = useRef(false)
  useEffect(() => {
    if (!focusSwitched.current) return
    focusSwitched.current = false
    ;(open ? hide : toggle).current?.focus()
  }, [open])
  const switchTo = (next: boolean) => {
    focusSwitched.current = true
    setOpen(next)
  }

  if (!open) {
    return (
      <span className="tuning-opener" data-side={side} data-ground={ground} style={{ zIndex }}>
        <Button ref={toggle} variant="outline" compact onClick={() => switchTo(true)}>Tweaks</Button>
      </span>
    )
  }

  return (
    <Panel
      className="tuning-panel"
      data-side={side}
      data-ground={ground}
      style={{ zIndex }}
      title={sentenceCase(title)}
      action={<TextButton ref={hide} className="m-touch-target" onClick={() => switchTo(false)}>Hide</TextButton>}
      foot={<Button variant="outline" compact onClick={onCopy}>Copy values</Button>}
    >
      {children}
    </Panel>
  )
}

interface TuningGroupProps {
  title: string
  initialState: 'open' | 'closed'
  children: ReactNode
}

export function TuningGroup({ title, initialState, children }: TuningGroupProps) {
  const [open, setOpen] = useState(initialState === 'open')

  return (
    <div className="m-panel-section">
      <button type="button" className="m-panel-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        {sentenceCase(title)}
        {CHEVRON}
      </button>
      {open && <div className="m-panel-group">{children}</div>}
    </div>
  )
}

interface TuningSliderProps {
  label: string
  min: number
  max: number
  step: number
  value: number
  onValueChange: (value: number) => void
}

export function TuningSlider({ label, min, max, step, value, onValueChange }: TuningSliderProps) {
  return <Slider label={sentenceCase(label)} min={min} max={max} step={step} value={value} onChange={onValueChange} />
}

interface BagSliderProps<K extends string> {
  bag: Record<K, number>
  knob: { key: K; label: string; min: number; max: number; step: number }
  /** Runs after the bag holds the new value. */
  onChange?: () => void
}

export function BagSlider<K extends string>({ bag, knob, onChange }: BagSliderProps<K>) {
  // Seeded from the live bag, so the panel shows the truth even when the
  // console has been poking the same values.
  const [value, setValue] = useState<number>(() => bag[knob.key])

  return (
    <TuningSlider
      label={knob.label}
      min={knob.min}
      max={knob.max}
      step={knob.step}
      value={value}
      onValueChange={(next) => {
        setValue(next)
        bag[knob.key] = next
        onChange?.()
      }}
    />
  )
}

/** Copies a scene's tuned values, and logs them for a page the clipboard refuses. */
export function copyKnobValues(text: string) {
  console.log(text)
  void navigator.clipboard?.writeText(text).catch(() => {})
}
