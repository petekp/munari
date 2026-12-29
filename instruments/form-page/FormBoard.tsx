// Form board — one HTML form that holds every kind of native control the checks
// drive: text fields, a select, a slider, a checkbox, radios, buttons and a color.
//
// The form is a fixed 760 by 540 CSS px box, so a check can create a capture of it
// without measuring it. The project field is the one marked for capture alone
// (`data-munari-capture-region`). Each control is an anchor.
import { useCallback, useId, useState } from 'react'
import { record } from './formPageRecord'

interface FormValues {
  project: string
  material: string
  weight: number
  alerts: boolean
  mode: 'quiet' | 'exact' | 'playful'
  accent: string
  note: string
  saves: number
}

const BOARD_SIZE = { width: 760, height: 540 }
const INITIAL_VALUES: FormValues = {
  project: 'Direct projections',
  material: 'Paper',
  weight: 620,
  alerts: true,
  mode: 'exact',
  accent: '#2148bd',
  note: 'The state stays HTML while the form is in 3D.',
  saves: 0,
}

export function FormBoard() {
  const [values, setValues] = useState<FormValues>(INITIAL_VALUES)
  const id = useId()
  const change = useCallback(
    (next: Partial<FormValues>) => setValues((current) => ({ ...current, ...next })),
    [setValues],
  )

  return (
    <form
      className="form-board"
      style={{ width: BOARD_SIZE.width, height: BOARD_SIZE.height }}
      onSubmit={(event) => {
        event.preventDefault()
        record.actions.push({ t: performance.now(), trusted: event.nativeEvent.isTrusted, saves: values.saves + 1 })
        change({ saves: values.saves + 1 })
      }}
    >
      <header className="form-board__head">
        <div>
          <span className="form-kicker">HTML form</span>
          <h2>Every native control.</h2>
        </div>
        <div className="form-board__readout" aria-live="polite">
          <span>saves</span>
          <strong>{String(values.saves).padStart(2, '0')}</strong>
        </div>
      </header>

      <div className="form-board__grid">
        <section className="form-column" aria-labelledby={`form-content-${id}`}>
          <div className="form-section-head">
            <span id={`form-content-${id}`}>Content</span>
            <i>native fields</i>
          </div>

          <label className="form-field">
            <span>Project</span>
            <input
              data-munari-anchor="field:project"
              data-munari-capture-region=""
              value={values.project}
              onChange={(event) => change({ project: event.target.value })}
            />
          </label>

          <label className="form-field">
            <span>Surface</span>
            <span className="form-select" data-munari-anchor="select:material">
              <select
                value={values.material}
                onChange={(event) => change({ material: event.target.value })}
              >
                <option>Paper</option>
                <option>Glass</option>
                <option>Metal</option>
                <option>Wood</option>
              </select>
              <i aria-hidden>⌄</i>
            </span>
          </label>

          <label className="form-field form-field--range">
            <span>
              Weight <b className="form-range-value">{values.weight}</b>
            </span>
            <input
              data-munari-anchor="range:weight"
              type="range"
              min="300"
              max="900"
              value={values.weight}
              onChange={(event) => change({ weight: Number(event.target.value) })}
            />
          </label>

          <label className="form-field form-field--note">
            <span>Inscription</span>
            <textarea
              data-munari-anchor="field:note"
              value={values.note}
              onChange={(event) => change({ note: event.target.value })}
            />
          </label>
        </section>

        <section className="form-column" aria-labelledby={`form-behavior-${id}`}>
          <div className="form-section-head">
            <span id={`form-behavior-${id}`}>Behavior</span>
            <i>one state</i>
          </div>

          <label className="form-check-row">
            <input
              data-munari-anchor="toggle:alerts"
              type="checkbox"
              checked={values.alerts}
              onChange={(event) => change({ alerts: event.target.checked })}
            />
            <span>
              <strong>Signal on completion</strong>
              <small>A styled native checkbox.</small>
            </span>
          </label>

          <fieldset className="form-radios">
            <legend>Response</legend>
            {(['quiet', 'exact', 'playful'] as const).map((mode) => (
              <label key={mode}>
                <input
                  data-munari-anchor={`radio:${mode}`}
                  type="radio"
                  name={`form-response-${id}`}
                  value={mode}
                  checked={values.mode === mode}
                  onChange={() => change({ mode })}
                />
                <span>{mode}</span>
              </label>
            ))}
          </fieldset>

          <div className="form-field">
            <span>Cadence</span>
            <div className="form-segments" role="group" aria-label="Cadence">
              {(['quiet', 'exact', 'playful'] as const).map((mode) => (
                <button
                  key={mode}
                  data-munari-anchor={`segment:${mode}`}
                  type="button"
                  data-on={values.mode === mode || undefined}
                  aria-pressed={values.mode === mode}
                  onClick={() => change({ mode })}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <label className="form-color-row">
            <span>
              <strong>Signal color</strong>
              <small>{values.accent.toUpperCase()}</small>
            </span>
            <input
              data-munari-anchor="color:accent"
              type="color"
              value={values.accent}
              onChange={(event) => change({ accent: event.target.value })}
            />
          </label>
        </section>
      </div>

      <footer className="form-board__foot">
        <p>
          <i style={{ background: values.accent }} />
          {values.alerts ? `${values.material} · ${values.mode}` : 'Signal muted'}
        </p>
        <div>
          <button
            data-munari-anchor="button:reset"
            type="button"
            className="form-button form-button--quiet"
            onClick={() => setValues(INITIAL_VALUES)}
          >
            Reset
          </button>
          <button
            data-munari-anchor="button:save"
            type="submit"
            className="form-button form-button--primary"
          >
            Save form
          </button>
        </div>
      </footer>
    </form>
  )
}
