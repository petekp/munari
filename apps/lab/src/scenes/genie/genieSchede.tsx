// Genie's windows — the four schede, in dock order, each with the mark its
// dock tile draws.

import type { WinId } from './GenieGestures'

export interface Scheda {
  id: WinId
  title: string
  /** The bay's drawing: a pane that fills when occupied, then the mark
   *  stroked over it, so the drawing itself never goes anywhere. */
  mark: React.ReactNode
  /** The body moves on its own, and on HTML-in-canvas the flight shows it
   *  moving. The film window does not ask: its frames reach the scene
   *  through a FrameSurface, not through the capture. */
  live?: boolean
}

// Dock order, left to right. The three figures, then the window that
// works — the same row the scene has always drawn.
export const SCHEDE: readonly Scheda[] = [
  {
    id: 'quadrato',
    title: 'quadrato',
    live: true,
    mark: (
      <>
        <rect className="gen-icon-base" x="1.4" y="1.4" width="17.2" height="17.2" rx="0.8" />
        <rect className="gen-pane" x="1.4" y="1.4" width="17.2" height="17.2" rx="0.8" />
        <rect className="gen-icon-line" x="1.4" y="1.4" width="17.2" height="17.2" rx="0.8" />
      </>
    ),
  },
  {
    id: 'cerchio',
    title: 'cerchio',
    live: true,
    mark: (
      <>
        <circle className="gen-icon-base" cx="10" cy="10" r="8.8" />
        <circle className="gen-pane" cx="10" cy="10" r="8.8" />
        <circle className="gen-icon-line" cx="10" cy="10" r="8.8" />
      </>
    ),
  },
  {
    id: 'triangolo',
    title: 'triangolo',
    mark: (
      <>
        <path className="gen-icon-base" d="M10 0.9 L19.2 18.6 L0.8 18.6 Z" />
        <path className="gen-pane" d="M10 0.9 L19.2 18.6 L0.8 18.6 Z" />
        <path
          className="gen-icon-line"
          d="M10 0.9 L19.2 18.6 L0.8 18.6 Z"
          // The apex of a triangle is a spike, and a mitred spike at
          // this angle runs several units past the point it is drawn
          // at — far enough to clip against the viewBox and come back
          // flattened. Rounding the join keeps the tip inside the box
          // and inside the bay, at a radius too small to read as a
          // soft corner next to the square and the circle.
          strokeLinejoin="round"
        />
      </>
    ),
  },
  {
    id: 'scheda',
    title: 'scheda',
    live: true,
    mark: (
      <>
        <rect className="gen-icon-base" x="0.9" y="2.2" width="18.2" height="15.6" rx="0.9" />
        <rect className="gen-pane" x="0.9" y="2.2" width="18.2" height="15.6" rx="0.9" />
        <rect className="gen-icon-line" x="0.9" y="2.2" width="18.2" height="15.6" rx="0.9" />
        <path className="gen-icon-detail" d="M0.9 6.6 L19.1 6.6" />
      </>
    ),
  },
]

/** Dock order, and the order the desk mounts its windows in. Both of
 *  Genie.tsx's loops walk it, so a window and its bay can never fall out
 *  of step. */
export const WIN_IDS: WinId[] = SCHEDE.map((s) => s.id)

/** Kept as a set of plain strings so the question below can be ASKED of
 *  one — a dataset attribute and a mesh's userData both hand back strings
 *  the desk may no longer recognise. */
const WIN_ID_SET: ReadonlySet<string> = new Set(WIN_IDS)

/** Does this name still belong to a window on the desk? */
export function isWinId(value: string | undefined | null): value is WinId {
  return value !== undefined && value !== null && WIN_ID_SET.has(value)
}
