// Genie dock tiles — the row of tiles a window docks into and restores from.
// Only a docked window's tile restores; an empty one is unavailable to
// Tab and to a screen reader. Genie.tsx owns which windows are docked and
// the tiles' refs, which every flight measures its mouth from.

import type { RefObject } from 'react'
import type { WinId } from './GenieGestures'
import { SCHEDE } from './genieSchede'

interface GenieDockTilesProps {
  docked: readonly WinId[]
  slotRefs: RefObject<Partial<Record<WinId, HTMLButtonElement | null>>>
  /** `slow` is the Shift-held restore. */
  onRestore: (win: WinId, slow: boolean) => void
}

export function GenieDockTiles({ docked, slotRefs, onRestore }: GenieDockTilesProps) {
  // Four bays holding drafting marks — Munari's quadrato, cerchio,
  // triangolo, and one small window wireframe. One shared hairline weight,
  // so the marks read as one drawing.
  return (
    <div className="gen-dock">
      {SCHEDE.map((s) => {
        const full = docked.includes(s.id)
        return (
          <button
            type="button"
            key={s.id}
            ref={(el) => {
              slotRefs.current[s.id] = el
            }}
            className="gen-tile"
            data-role="window"
            data-win={s.id}
            data-filled={full}
            aria-label={full ? `restore ${s.title}` : `${s.title} — on the desk`}
            // An empty tile restores nothing, so Tab skips it and a screen
            // reader names it unavailable. It still takes the focus a
            // keyboard minimize hands it at takeoff (handKeyboardOver).
            tabIndex={full ? undefined : -1}
            aria-disabled={full ? undefined : true}
            // GenieGestures also fires clickRestore for an unclaimed
            // armed-tile press — the two paths answer the same click, and
            // clickRestore is guarded, so a double call is harmless.
            onClick={(e) => onRestore(s.id, e.shiftKey)}
          >
            {/* The pane is drawn first and filled by CSS on the state
                flip: a container that holds something reads as
                occupied, not just as bigger. The outline strokes over
                it, so the mark itself never goes anywhere. */}
            {/* The button is only the hit target. The 54px solid mark
                is the visible dock and sits above the airborne sheet, so
                its centre masks the law's narrow final neck. */}
            <svg viewBox="0 0 20 20" width="54" height="54" aria-hidden>
              {s.mark}
            </svg>
          </button>
        )
      })}
    </div>
  )
}
