// Test surfaces — the same HTML supplies the page and the refracted image.
// Separate short sections avoid a texture as tall as the entire scroll range.
import { memo, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Surface, type SurfaceFrameContext } from '@petepetrash/munari/gpu'
import { clamp, specimenLayout, type Layout } from './glassLabMotion'

export const fields = ['Cities', 'Reading', 'Grid'] as const
export type Field = (typeof fields)[number]
export type Tone = 'Night' | 'Day' | 'Blue'
const locations = [
  ['Los Angeles', 'America/Los_Angeles'],
  ['Mexico City', 'America/Mexico_City'],
  ['New York', 'America/New_York'],
  ['São Paulo', 'America/Sao_Paulo'],
  ['Reykjavík', 'Atlantic/Reykjavik'],
  ['London', 'Europe/London'],
  ['Stockholm', 'Europe/Stockholm'],
  ['Istanbul', 'Europe/Istanbul'],
  ['Dubai', 'Asia/Dubai'],
  ['Mumbai', 'Asia/Kolkata'],
  ['Singapore', 'Asia/Singapore'],
  ['Kyoto', 'Asia/Tokyo'],
  ['Melbourne', 'Australia/Melbourne'],
  ['Auckland', 'Pacific/Auckland'],
]
const pages = [
  [
    'Refraction',
    'A spoon left in a glass of water appears to break in two at the waterline. Look down from above and the bowl seems closer to the surface than it is. Move your head sideways and the handle slips away from it again.',
  ],
  [
    'The rim',
    'Hold an empty tumbler up to a window. The straight edge of the frame bows near the side of the glass. A little farther on, a second image appears, narrow and bright.',
  ],
  [
    'Focal length',
    'On a page of small type, a single drop of water makes a fine reading lens. Each letter swells into view and then folds under the rim as the drop moves.',
  ],
  [
    'A reflection',
    'Turn a polished stone slowly in your hand. A pale streak travels across it. You can follow the shape of the window in that streak even after the stone goes dark.',
  ],
  [
    'Diffusion',
    'A wet pane of glass can make a distant streetlight fill most of a window. Wipe away the mist and it shrinks back to a point.',
  ],
  [
    'At the edge',
    'Set a glass on a white sheet of paper. Look for a fine arc of light just inside the shadow. Turn the paper. The arc stays with the glass.',
  ],
]
function Clock({ zone, now }: { zone: string; now: Date }) {
  const clock = useMemo(
    () => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    [zone],
  )
  const time = clock.format(now)
  const [hour, minute] = time.split(':').map(Number)
  return (
    <div className="gl-clock">
      <time>{time}</time>
      <svg viewBox="0 0 64 64" className="gl-face" data-night={hour < 7 || hour >= 19} aria-hidden>
        <circle cx="32" cy="32" r="31" className="gl-dial" />
        <g strokeLinecap="round" className="gl-hands">
          <path d="M32 32 V16" transform={'rotate(' + (hour * 30 + minute * 0.5) + ' 32 32)'} strokeWidth="4" />
          <path d="M32 32 V8" transform={'rotate(' + minute * 6 + ' 32 32)'} strokeWidth="3.2" />
        </g>
        <circle cx="32" cy="32" r="2.3" fill="#ff7841" />
      </svg>
    </div>
  )
}
export function heightFor(field: Field, { w, h }: Layout) {
  const { room, row } = specimenLayout({ w, h })
  if (field === 'Cities') return row
  if (field === 'Reading') return Math.round(clamp(room * 0.9, 435, 815))
  return Math.ceil(Math.max(h, 550) / 32) * 32
}
const gridCells = Array.from({ length: 11 }, (_, i) => i)
function Grid({ width, height, order }: { width: number; height: number; order: number }) {
  const pitch = 32
  return (
    <svg className="gl-ruling" width={width} height={height} viewBox={'0 0 ' + width + ' ' + height}>
      <defs>
        <pattern id={'squares' + order} width={pitch} height={pitch} patternUnits="userSpaceOnUse">
          <path d={'M0 ' + pitch + 'V0H' + pitch} stroke="currentColor" fill="none" strokeWidth="2" opacity=".42" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={'url(#squares' + order + ')'} />
      <g stroke="currentColor" fill="none">
        <path d={'M0 ' + pitch * 4 + 'h' + width + 'M' + pitch * 8 + ' 0v' + height} strokeWidth="2" />
        {gridCells.map((i) => (
          <circle key={i} cx={pitch * 17} cy={pitch * 8} r={(i + 1) * pitch * 0.394} strokeWidth={i === 5 ? 3 : 1.2} />
        ))}
        {gridCells.map((i) => (
          <path key={i} d={'M' + (pitch * 3 + 6 * i) + ' ' + pitch * 6 + 'v' + pitch * 3} strokeWidth={1.5} />
        ))}
      </g>
    </svg>
  )
}
export const Specimen = memo(function Specimen({
  bounds,
  field,
  tone,
  move,
}: {
  bounds: Layout
  field: Field
  tone: Tone
  move: (ctx: SurfaceFrameContext) => void
}) {
  const { w } = bounds
  const [now, tick] = useState(() => new Date())
  useEffect(() => {
    if (field !== 'Cities') return
    let timer: number
    const refresh = () => {
      const current = new Date()
      tick(current)
      timer = window.setTimeout(refresh, 60000 - (current.getTime() % 60000))
    }
    refresh()
    return () => clearTimeout(timer)
  }, [field])
  const row = heightFor(field, bounds)
  const count = field === 'Cities' ? locations.length : field === 'Reading' ? pages.length : 3
  const each = field === 'Cities' ? 4 : field === 'Reading' ? 2 : 1
  const type = Math.floor(Math.min(w * (w < 620 ? 0.12 : 0.112), row * 0.78))
  const inset = Math.floor(w * (w < 620 ? 0.049 : 0.058))
  const { top, bottom } = specimenLayout(bounds)
  return (
    <div className="gl-stack" style={{ paddingTop: top, paddingBottom: bottom }}>
      {Array.from({ length: Math.ceil(count / each) }, (_, i) => {
        const start = i * each
        const height = Math.min(count - start, each) * row
        const style: CSSProperties = { width: w, height }
        return (
          <div className="gl-slice" key={i} style={style}>
            <Surface inScene size={[w, height]} pointerEvents="none" onFrame={move}>
              <div className="gl-ink" data-tone={tone} style={style}>
                {field === 'Cities' ? (
                  locations.slice(start, start + each).map(([name, zone]) => (
                    <div key={zone} className="gl-place" style={{ height: row, marginInline: inset, fontSize: type }}>
                      <span>{name}</span>
                      <Clock zone={zone} now={now} />
                    </div>
                  ))
                ) : field === 'Reading' ? (
                  pages.slice(start, start + each).map(([name, body]) => (
                    <article key={name} className="gl-text" style={{ height: row, paddingInline: inset }}>
                      <h2>{name}</h2>
                      <p>{body}</p>
                    </article>
                  ))
                ) : (
                  <Grid width={w} height={height} order={i} />
                )}
              </div>
            </Surface>
          </div>
        )
      })}
    </div>
  )
})
