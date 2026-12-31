// Genie window body — the markup of one desk window, the same for the page's
// copy and for the capture a flight draws.
//
// Ownership: genieSchede.tsx says what the windows are, GenieWindowContent.tsx
// draws the studies and the play layer, and Genie.tsx owns the window's state.

import type * as React from 'react'
import { closestFrom } from '../../lib/dom'
import { GENIE_FILM_HEIGHT, GENIE_FILM_WIDTH } from './genieFilm'
import { REORDER_PROBE, filmPageSheet } from './genieFilmProbe'
import type { WinId } from './GenieGestures'
import type { Scheda } from './genieSchede'
import { PlayLayer, StudyPattern, type StudyId } from './GenieWindowContent'

// The window whose content is DECODED VIDEO. Everything else on this
// desk is markup the replay was always going to catch; a video frame is
// the one kind of content you would expect it to miss, because frames
// do not live in the display list the capture replays — they arrive on
// their own compositor layer. They come through anyway (Chrome 150,
// measured 2026-08-09), and that makes this window the scene's hardest
// claim: what flies is the running page, down to the frame the decoder
// handed over this vsync.
/** The one window whose content is decoded video rather than markup. The
 *  page knows this statically, which is what lets the sheet's readiness
 *  gate exist from the moment of takeoff rather than being discovered
 *  from inside the capture root a frame or two late. */
export const FILM_WIN: WinId = 'triangolo'

function FilmLayer({ attach }: { attach?: React.RefCallback<HTMLCanvasElement> }) {
  return (
    <canvas
      ref={attach}
      className="gen-film"
      data-munari-anchor="film"
      // The sheet draws the film from this canvas. In a snapDOM capture it would cost a PNG of each frame it holds.
      data-capture="exclude"
      width={GENIE_FILM_WIDTH}
      height={GENIE_FILM_HEIGHT}
      aria-hidden
    />
  )
}

interface WindowBodyProps {
  scheda: Scheda
  /** Frontmost on the desk. Carried as an attribute on the CAPTURE ROOT
   *  so the captured window dims and undims with the page's — a focus
   *  ring that only one of them showed would be a visible change at the
   *  swap frame. */
  front: boolean
  note: string
  setNote: (v: string) => void
  checked: boolean
  setChecked: (v: boolean) => void
  onMinimize: (slow: boolean) => void
  /** Only the page copy gets the persistent film canvas. */
  attachFilmCanvas?: React.RefCallback<HTMLCanvasElement>
}

// The capture root is `.gen-sheet`, not `.gen-window`, and the extra box
// is the shadow's. A box-shadow lies OUTSIDE the border box, which is
// outside the texture — it would sit on the desk at rest and vanish the
// instant the window took flight. Flight builds a mesh shadow twin for
// exactly this reason; the genie does not need one, because a hard offset
// shadow can simply be painted INSIDE the root, and paint survives the
// handoff untouched. It pours into the dock along with everything else,
// which on a desk made of paper is the honest thing for it to do.
const noFocus = (e: React.MouseEvent) => e.preventDefault()

export function WindowBody({
  scheda,
  front,
  note,
  setNote,
  checked,
  setChecked,
  onMinimize,
  attachFilmCanvas,
}: WindowBodyProps) {
  const study: StudyId | null =
    scheda.id === 'quadrato' || scheda.id === 'cerchio' ? scheda.id : null
  return (
    <div
      ref={REORDER_PROBE && scheda.id === FILM_WIN ? filmPageSheet : undefined}
      className="gen-sheet"
      data-win={scheda.id}
      data-front={front ? 'true' : undefined}
    >
      <div className="gen-window">
        <div
          className="gen-titlebar"
          // Mac OS 9 put windowshade on this double-click and macOS keeps
          // the seat warm with "double-click a title bar to minimize" —
          // so on a desk whose whole subject is the minimize, this is
          // where a hand will try it. The lamps answer their own clicks,
          // and takeOff refuses a second flight of a window already in
          // the air, so a double-tap on one is not a third gesture.
          onDoubleClick={(e) => {
            if (closestFrom(e.target, '.gen-lamp')) return
            onMinimize(e.shiftKey)
          }}
        >
          {/* Chrome focuses a <button> on mousedown; macOS has never
              moved the keyboard for a click on a window widget. Without
              this, clicking the minimize lamp of a window you are NOT
              typing in pulls the caret out of the one you are — the
              press alone does it, before any handler runs. Cancelling
              the mousedown default suppresses only that focus: the
              click still fires, Tab still reaches the lamp, and the
              press still arms a drag, which rides on pointer events. */}
          <button type="button" className="gen-lamp" aria-hidden tabIndex={-1} onMouseDown={noFocus} />
          <button
            type="button"
            className="gen-lamp"
            data-role="minimize"
            aria-label={`minimize ${scheda.title}`}
            onMouseDown={noFocus}
            onClick={(e) => onMinimize(e.shiftKey)}
          />
          <button type="button" className="gen-lamp" aria-hidden tabIndex={-1} onMouseDown={noFocus} />
          <span className="gen-title">{scheda.title}</span>
        </div>
        {scheda.id === FILM_WIN ? (
          // Borderless: the body's own padding would frame the film, and
          // a film with a mat around it is a picture of a film.
          <div className="gen-body" data-fill="film">
            <FilmLayer attach={attachFilmCanvas} />
          </div>
        ) : study ? (
          <div className="gen-body" data-study={study}>
            <div className="gen-figure" aria-hidden>
              <StudyPattern kind={study} />
            </div>
          </div>
        ) : (
          <div className="gen-body">
            <PlayLayer />
            <h2>The genie effect</h2>
            <p>
              Recreate the classic effect from Mac OSX but with real DOM. Try dragging a titlebar down and up to manually scrub through the effect. The form is fully interactive at every point in the animation.
            </p>
            <input
              className="gen-field"
              placeholder="Type, even mid-flight"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <label className="gen-check">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => setChecked(e.target.checked)}
              />
              Still a checkbox
            </label>
          </div>
        )}
      </div>
    </div>
  )
}
