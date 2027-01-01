// The Plume mirror — the plain DOM copy of the field's text, one span per timed word.

import { Fragment } from 'react'
import { type TimedUnit, type UnitPhase } from './plumeLaw'

export type PlumeStyle = React.CSSProperties & { [key: `--plume-${string}`]: string | number }

interface PlumeCopyProps {
  readonly value: string
  readonly units: readonly TimedUnit[]
  readonly scrollTop: number
  readonly capture: boolean
  /** Shown on the page only; the capture keeps every unit's ink. */
  readonly phaseOf?: (unit: TimedUnit) => UnitPhase
  readonly typeStyle: PlumeStyle
}

export function PlumeCopy({ value, units, scrollTop, capture, phaseOf, typeStyle }: PlumeCopyProps) {
  const pieces: React.ReactNode[] = []
  let cursor = 0
  for (const unit of units) {
    if (unit.start > cursor) {
      pieces.push(
        <Fragment key={`space-${cursor}`}>
          {value.slice(cursor, unit.start)}
        </Fragment>,
      )
    }
    pieces.push(
      <span
        key={unit.id}
        className="plume-word"
        data-munari-anchor={capture ? unit.id : undefined}
        data-plume-unit={capture ? undefined : unit.id}
        data-phase={phaseOf?.(unit)}
      >
        {unit.text}
      </span>,
    )
    cursor = unit.end
  }
  if (cursor < value.length) {
    pieces.push(<Fragment key={`space-${cursor}`}>{value.slice(cursor)}</Fragment>)
  }

  return (
    <div className={capture ? 'plume-capture plume-copy' : 'plume-mirror plume-copy'} style={typeStyle} aria-hidden>
      <div className="plume-copy__flow" style={{ transform: `translateY(${-scrollTop}px)` }}>
        {pieces}
      </div>
    </div>
  )
}
