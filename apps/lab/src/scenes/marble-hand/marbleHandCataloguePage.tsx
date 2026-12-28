// The marble-hand catalogue page — the native HTML the hand points at.
//
// The law: the page is ordinary DOM with ordinary input. Everything the
// sheet paints behind its type, the paper colour included, lives in
// `.mh-atmosphere`. The reflection's copy of the sheet leaves that layer out
// and draws the field itself (marbleHandPageCapture.tsx), so a fill on the
// sheet would hide the field in every reflection.
//
// Ownership: MarbleHandApp owns the selected theme, the colour motion and
// the pointer flag; this module only renders them.

import { EMBEDDED } from '../../bareMode'
import { MarbleHandBackground } from './marbleHandBackground'
import { MARBLE_HAND_THEMES, type MarbleHandThemeId } from './marbleHandThemes'
import type { MarbleHandTuning } from './marbleHandTuning'

export function CataloguePage({
  sheetRef,
  width,
  height,
  selected,
  pointer,
  colorMotion,
  tuning,
  onSelect,
}: {
  sheetRef: React.Ref<HTMLElement>
  width: number
  height: number
  selected: MarbleHandThemeId
  pointer: boolean
  colorMotion: boolean
  tuning: MarbleHandTuning
  onSelect: (id: MarbleHandThemeId) => void
}) {
  return (
    <main ref={sheetRef} className="mh-sheet" data-theme={selected} data-motion={colorMotion ? 'running' : 'paused'} data-marble-hand-pointer={pointer || undefined} data-embedded={EMBEDDED || undefined} style={{ width, height }}>
      <div className="mh-atmosphere" aria-hidden="true">
        {/* No key: remounting would drop the field's renderer on every theme. */}
        <MarbleHandBackground theme={selected} motion={colorMotion} tuning={tuning} />
      </div>
      <section className="mh-themes" aria-label="Background themes">
        {MARBLE_HAND_THEMES.map((theme) => (
          <button
            key={theme.id}
            type="button"
            className="mh-theme-button"
            data-theme-option={theme.id}
            data-selected={selected === theme.id || undefined}
            aria-pressed={selected === theme.id}
            onClick={() => onSelect(theme.id)}
          >
            <span className="mh-theme-preview" data-preview={theme.id} style={{ backgroundColor: theme.color }} aria-hidden="true" />
            <span className="mh-theme-copy">
              <strong>{theme.name}</strong>
              <small>{theme.note}</small>
            </span>
          </button>
        ))}
      </section>

      <section className="mh-intro">
        <h1>Point<br />of view.</h1>
      </section>

    </main>
  )
}
