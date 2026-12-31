// The film window's own pixels in a flight — which picture of the film the
// flight waits for, and when the film stops.
//
// The film's sheet is drawn from the film's canvas, not from the window's
// capture. So the film plays on under a press, and stops when the flight takes off.

import type { GenieFilmController } from './genieFilm'
import { probeFilm } from './genieFilmProbe'
import type { GenieFlight } from './genieFlight'
import type { Dir } from './GenieGestures'

/** Adds the film to a measured flight, or returns null while there is no film to draw. */
export function attachFilm(
  controller: GenieFilmController,
  measured: GenieFlight,
  innerEl: HTMLElement | null | undefined,
  token: number,
): GenieFlight | null {
  const { source } = controller
  if (!source || !innerEl) return null

  const required = source.currentFrame()
  const style = getComputedStyle(innerEl)
  const radius = Math.max(
    0,
    (Number.parseFloat(style.borderBottomLeftRadius) || 0) -
      (Number.parseFloat(style.borderLeftWidth) || 0),
  )
  // One flight draws the film once, so its token names the presentation too.
  const presentation = { transferId: token, frame: required, presentationRevision: token }
  measured.film = { source, required, token, presentation, radius }
  return measured
}

/** Stops the film until the flight lands. Before the decoder's first picture
 *  this holds the black canvas the page shows (genieFilm.ts). */
export function holdFilm(controller: GenieFilmController, { film }: GenieFlight, direction: Dir): boolean {
  if (!film) return true
  const required = controller.freeze()
  if (!required) return false
  film.required = required
  film.presentation = { ...film.presentation, frame: required }
  probeFilm({
    type: 'require',
    token: film.token,
    direction,
    frame: required,
    presentationRevision: film.presentation.presentationRevision,
    source: film.source,
    canvas: controller.canvas,
    video: controller.video,
  })
  return true
}
