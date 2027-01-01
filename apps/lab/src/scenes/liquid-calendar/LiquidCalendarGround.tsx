// The ground — the paper garden after the sun has gone, with the plan's hours.
//
// The law: the meetings are the lightest and calmest places of the page. The ground
// keeps to one family of tones, its shapes are much larger than a letter, and it
// has an edge within reach of every side of a meeting, because glass shows only
// by what it bends. Hours are marked between the rooms, where no word stands.
//
// The names of the rooms are not part of it. They stand in RoomNames, above the
// glass, so that a plan that scrolls still says whose column is whose.
import { memo } from 'react'
import { hoursOfDay, rooms } from './liquidCalendarMeetings'
import { plantOf } from './liquidCalendarPlants'
import type { PlanView } from './liquidCalendarView'

// Each plant keeps a trace of its color.
const papers: readonly (readonly [light: string, shade: string, flower?: string])[] = [
  ['#402f2e', '#33282a'], ['#40402a', '#313322'], ['#144540', '#103a39'], ['#483049', '#37283b'],
  ['#214764', '#1b3850'], ['#17504a', '#123f3c', '#57342f'], ['#40402a', '#313322'], ['#17504a', '#123f3c'],
]
const MARK = '#6f9c96'

export const Ground = memo(function Ground({ view }: { readonly view: PlanView }) {
  const { w, h, left, top, column, hour, count, isWide } = view
  const marks = hoursOfDay.flatMap((_, i) => Array.from({ length: count + 1 }, (__, room) => `M${left + room * column} ${top + i * hour}h0`)).join('')
  return (
    <div className="lc-ground" data-wide={isWide} style={{ width: w, height: h }}>
      <svg width={w} height={h} viewBox={[0, 0, w, h].join(' ')} aria-hidden>
        {papers.slice(0, count).map(([light, shade, flower], i) => {
          const plant = plantOf(i, { x: left + (i + 0.5) * column, top, bottom: h, column: column * 1.3, hour: hour * 1.75 })
          return (
            <g key={i}>
              <path d={plant.stem} fill="none" stroke={shade} strokeWidth={isWide ? 5 : 3} strokeLinecap="round" />
              <path d={plant.shade} fill={shade} />
              <path d={plant.light} fill={light} />
              {flower && <path d={plant.flower} fill={flower} />}
            </g>
          )
        })}
        <path d={marks} fill="none" stroke={MARK} strokeWidth={isWide ? 4 : 3} strokeLinecap="round" />
      </svg>
      {hoursOfDay.map((value, i) => <b key={value} className="lc-hour" style={{ top: top + i * hour, width: left }}>{value}</b>)}
    </div>
  )
})

/** The rooms over their columns. They stay at the top of the window while the plan scrolls under them. */
export function RoomNames({ view: { w, left, top, column, count, isWide } }: { readonly view: PlanView }) {
  return (
    <div className="lc-rooms" data-wide={isWide} style={{ width: w, height: top, marginBottom: -top }}>
      {rooms.slice(0, count).map((room, i) => <b key={room} className="lc-room" style={{ left: left + i * column, width: column }}>{room}</b>)}
    </div>
  )
}
