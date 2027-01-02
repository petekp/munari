// Optical controls — each profile keeps its adjustments. Resetting a profile
// leaves the specimen, its scroll position and the lens placement alone.
import { maximumAspect, maximumSize, type Optics } from './glassLabMotion'

const icons = {
  play: 'M7 4 20 12 7 20 Z',
  pause: 'M6 4H10V20H6Z M14 4H18V20H14Z',
  reset: 'M4 11a8 8 0 1 1 2 6M4 4v7h7',
  light:
    'M12 3V1M12 23v-2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z',
  hide: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  show: 'M9 4v5H4M15 4v5h5M20 15h-5v5M4 15h5v5',
  tune: 'M3 6.5h3m5 0h10M11 6.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM3 17h10m5 0h3M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
  close: 'M6 6l12 12M6 18 18 6',
}
export function Icon({ name }: { name: keyof typeof icons }) {
  const filled = name === 'play' || name === 'pause'
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      aria-hidden
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 1 : 1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  )
}
export function Action({
  name,
  title,
  onClick,
  active,
}: {
  name: keyof typeof icons
  title: string
  onClick: () => void
  active?: boolean
}) {
  return (
    <button type="button" className="gl-action" onClick={onClick} title={title} aria-label={title} aria-pressed={active}>
      <Icon name={name} />
    </button>
  )
}

const adjustments: [keyof Optics, string, number, number, number, string][] = [
  ['size', 'Size', 55, maximumSize, 1, '%'],
  ['ratio', 'Aspect', 1.2, maximumAspect, 0.05, '×'],
  ['edgeScale', 'Edge width', 15, 130, 1, '%'],
  ['depthScale', 'Thickness', 0, 160, 1, '%'],
  ['zoom', 'Magnification', 0, 38, 1, '%'],
  ['diffuse', 'Diffusion', 0, 100, 1, '%'],
  ['frost', 'Frost', 0, 13, 0.01, 'px'],
  ['dispersion', 'Dispersion', 0, 5, 0.01, '%'],
  ['sheen', 'Reflection', 0, 135, 1, '%'],
  ['fill', 'Fill light', 0, 140, 1, '%'],
  ['spread', 'Light spread', 18, 90, 1, '°'],
  ['light', 'Light angle', 0, 360, 1, '°'],
  ['caustic', 'Caustic', 0, 100, 1, '%'],
  ['shadow', 'Shadow', 0, 120, 1, '%'],
  ['elasticity', 'Spring', 0, 100, 1, '%'],
]
export function Inspector({
  values,
  update,
  restore,
  close,
}: {
  values: Optics
  update: (settings: Optics) => void
  restore: () => void
  close: () => void
}) {
  return (
    <section className="gl-inspector" aria-label="Adjust glass">
      <div className="gl-inspector-head">
        <h2>Adjust glass</h2>
        <button type="button" onClick={restore}>
          Reset
        </button>
        <Action name="close" onClick={close} title="Close adjustments" />
      </div>
      <div className="gl-adjustments">
        {adjustments.map(([key, label, min, max, step, unit]) => {
          const value = values[key]
          return (
            <label className="gl-setting" key={key}>
              <span>{label}</span>
              <input
                type="range"
                aria-label={label}
                min={min}
                max={max}
                step={step}
                value={value}
                style={{ backgroundSize: ((value - min) / (max - min)) * 100 + '% 100%' }}
                onChange={(e) => update({ ...values, [key]: e.currentTarget.valueAsNumber })}
              />
              <output>
                {value}
                {unit}
              </output>
            </label>
          )
        })}
      </div>
    </section>
  )
}
