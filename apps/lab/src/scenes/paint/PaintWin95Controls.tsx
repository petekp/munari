// Paint Win95 controls — accessible physical slider and checkbox primitives.
//
// The law: native `<input type="range">` (16 px thumb per `docs/decisions/slider.md`)
// and `<input type="checkbox">` remain the sole focus and pointer targets.
// Decorative Win95 tracks, raised thumbs, and recessed checkbox wells sit
// underneath with `aria-hidden` and `pointer-events: none`, tagged with
// `data-mp-depth` so `PaintChromePanel` carves real 3D point-lit bevels.

export interface PaintWin95SliderProps {
  readonly label: string
  readonly min: number
  readonly max: number
  readonly step?: number
  readonly value: number
  readonly display: string
  readonly onChange: (value: number) => void
}

export function PaintWin95Slider({
  label,
  min,
  max,
  step = 1,
  value,
  display,
  onChange,
}: PaintWin95SliderProps) {
  const span = Math.max(1e-6, max - min)
  const frac = Math.max(0, Math.min(1, (value - min) / span))
  const pct = (frac * 100).toFixed(2)

  return (
    <label className="mp-slider-row">
      <span>{label}</span>
      <span className="mp-w95-slider">
        <span className="mp-w95-slider-track" aria-hidden="true" data-mp-depth="sunken" />
        <span
          className="mp-w95-slider-thumb"
          aria-hidden="true"
          data-mp-depth="raised"
          data-mp-val={String(value)}
          style={{ left: `calc((100% - 16px) * ${frac.toFixed(4)})` }}
        />
        <input
          type="range"
          className="mp-w95-slider-input"
          min={min}
          max={max}
          step={step}
          value={value}
          data-slider-pct={pct}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </span>
      <span className="mp-num">{display}</span>
    </label>
  )
}

export interface PaintWin95CheckboxProps {
  readonly label: string
  readonly checked: boolean
  readonly onChange: (checked: boolean) => void
}

export function PaintWin95Checkbox({
  label,
  checked,
  onChange,
}: PaintWin95CheckboxProps) {
  return (
    <label className="mp-w95-check">
      <span className="mp-w95-check-box">
        <span className="mp-w95-check-well" aria-hidden="true" data-mp-depth="sunken">
          {checked && (
            <svg viewBox="0 0 11 11" width="9" height="9" aria-hidden="true">
              <path d="M2 5.5L4.5 8L9 2.5" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="square" />
            </svg>
          )}
        </span>
        <input
          type="checkbox"
          className="mp-w95-check-input"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
      </span>
      <span>{label}</span>
    </label>
  )
}
