// Gesture transport — keep both re-press frames independently selectable at their shared timestamp.
import { Icon } from './ReviewIcon'
import { entry, films } from './recordings'
import type { useReview } from './useReview'
export function Playback({ state }: { state: ReturnType<typeof useReview> }) {
  const {
    film,
    live,
    trackStyle,
    mode,
    scores,
    pos,
    peak,
    release,
    last,
    ms,
    seek,
    phase,
    f,
    directions,
    trial,
    pick,
    kind,
    start,
    playing,
    method,
    rate,
    speed,
    hidden,
    interrupted,
    select,
    previous,
  } = state
  function renderPlayback() {
    return (
      <div className="deck" inert={live} style={{ visibility: live ? 'hidden' : 'visible' }}>
        <div className="rail" style={trackStyle}>
          {mode === 2 && (
            <svg className="spark" viewBox="0 0 1000 23" preserveAspectRatio="none" aria-hidden="true">
              <polyline
                points={scores
                  .map((x, i) =>
                    [10 * pos(entry(film.time, i)), 22 - (21 * x) / Math.max(1, scores[peak] ?? 1)].join(','),
                  )
                  .join(' ')}
                fill="none"
                stroke="#e9ae79"
                strokeWidth="1.2"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
          <div className="rule" />
          {['start', 'release']
            .filter((k) => k === 'start' || release <= entry(film.time, last))
            .map((s) => (
              <i key={s} style={{ left: 'var(--' + s + ')' }} />
            ))}
          <div className="pin" />
          <input
            type="range"
            min={0}
            max={10000}
            step={1}
            value={Math.round(100 * pos(ms))}
            onChange={(e) => {
              const a = e.currentTarget.valueAsNumber / 10000
              const t = entry(film.time, 0) + a * (entry(film.time, last) - entry(film.time, 0))
              seek(
                film.time.reduce(
                  (i, s, j) => (Math.abs(s - t) < Math.abs(entry(film.time, i) - t) ? j : i),
                  0,
                ),
              )
            }}
            aria-label="Frame"
            aria-valuetext={phase + ' ' + Math.round(ms) + ' milliseconds'}
          />
        </div>
        <div className="actions">
          <div className="left">
            <span className="count">
              {String(f + 1).padStart(3, '0')} <span>/ {last + 1}</span>
            </span>
            {directions.length > 1 && (
              <select
                className="dir"
                aria-label="Gesture"
                value={trial}
                onChange={(e) => {
                  pick(kind, e.target.value)
                  e.currentTarget.blur()
                }}
              >
                {directions.map((n) => (
                  <option key={n} value={n}>
                    {films[n]?.[kind]?.title}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="playback">
            <button onClick={() => seek(f - 1)} aria-label="Previous frame" disabled={f === 0}>
              <Icon name="prev" />
            </button>
            <button className="start" onClick={start} aria-label={playing ? 'Pause' : 'Play'}>
              <Icon name={playing ? 'pause' : f === last ? 'replay' : 'play'} size={21} />
            </button>
            <button onClick={() => seek(f + 1)} aria-label="Next frame" disabled={f === last}>
              <Icon name="next" />
            </button>
          </div>
          <div className="speeds">
            <select
              className="scope"
              value={method}
              aria-label="Comparison"
              onChange={(e) => {
                const next = e.target.value
                if (next !== 'grab' && next !== 'press') return
                pick(next === 'press' ? 'segments' : kind, '', next)
                e.target.blur()
              }}
            >
              <option value="grab">Re-press</option>
              <option value="press">Foreground</option>
            </select>
            {[0.125, 0.5, 1].map((r) => (
              <button key={r} aria-pressed={r === rate} onClick={() => speed(r)}>
                {r === 0.125 ? '⅛' : r === 0.5 ? '½' : 1}×
              </button>
            ))}
          </div>
        </div>
      </div>
    )
  }
  function renderTimings() {
    return (
      <section
        className="timing"
        data-full={false}
        aria-label="Timing marks"
        style={{ visibility: live || hidden ? 'hidden' : 'visible' }}
        inert={live || hidden}
      >
        <select aria-label="Comparison marker" className="metric" disabled>
          <option>{interrupted ? 'Re-grab' : 'Darkest point'}</option>
        </select>
        <div className="events">
          {film.timing.map(([name, i], slot) => (
            <button
              key={name}
              title={'Jump to ' + name}
              aria-pressed={i === f}
              onClick={() => {
                seek(i)
                if (!interrupted && [1, 4].includes(slot)) select(0)
                if (!interrupted && [2, 5].includes(slot)) {
                  previous(false)
                  select(1)
                }
              }}
            >
              <span>{name}</span>
              <strong>
                {Math.round(entry(film.time, i) * 10) / 10}
                <small> ms</small>
              </strong>
            </button>
          ))}
        </div>
      </section>
    )
  }
  return (
    <>
      {renderPlayback()}
      {renderTimings()}
    </>
  )
}
