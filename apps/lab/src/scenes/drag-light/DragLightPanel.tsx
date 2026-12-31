// The drag light's panel — plain HTML that works with no canvas behind it.
//
// The browser moves the thumb. React moves the fill and the number, so one drag
// changes the panel's picture in the two ways a page can.

import { useId, type CSSProperties, type Ref } from 'react'

export interface DragLightPanelProps {
  readonly ref?: Ref<HTMLDivElement>
  readonly level: number
  readonly color: string
  readonly onLevel: (level: number) => void
  readonly onColor: (color: string) => void
}

export function DragLightPanel({ ref, level, color, onLevel, onColor }: DragLightPanelProps) {
  const id = useId()
  const style: CSSProperties & { '--level': number; '--light': string } = { '--level': level / 100, '--light': color }
  return (
    <div ref={ref} className="drag-light-panel" style={style}>
      <div className="drag-light-heading">
        <label htmlFor={id}>Dimmer</label>
        <output htmlFor={id}>{Math.round(level)}%</output>
      </div>
      <input
        id={id}
        className="drag-light-slider"
        type="range"
        min="0"
        max="100"
        step="0.1"
        value={level}
        aria-valuetext={`${Math.round(level)}%`}
        onChange={(event) => onLevel(event.currentTarget.valueAsNumber)}
      />
      <div className="drag-light-row">
        <button type="button" onClick={() => onLevel(20)}>Low</button>
        <button type="button" onClick={() => onLevel(100)}>Full</button>
        <label>
          Color
          <input type="color" value={color} onChange={(event) => onColor(event.currentTarget.value)} />
        </label>
      </div>
    </div>
  )
}
