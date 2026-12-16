// The panel's resize grip — a separator on the lower-left corner that a
// pointer drags and a keyboard steps, from PANEL_MIN_W to PANEL_MAX_W. Left
// widens, as the corner moves the way the key points.
//
// Same split as the carry handle: the grip only arms the gesture and
// records where it started, because a forwarded coordinate lives on the
// panel the gesture is about to resize. The scene reads the real screen
// pointer from here on. It must render as a direct child of the panel,
// whose width it reads off its parent.

import { panelCommands, panelResize } from './knobsGestures'
import { PANEL_MAX_W, PANEL_MIN_W } from './knobsResize'

export function KnobsResizeGrip() {
  return (
    <div
      className="knb-resize"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Resize panel"
      aria-valuemin={PANEL_MIN_W}
      aria-valuemax={PANEL_MAX_W}
      aria-valuenow={320}
      data-munari-anchor="panel:resize"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        panelResize.active = true
        panelResize.pointerId = e.pointerId
        // The width the drag starts from is read off the panel, not
        // held in React. Nothing about this gesture goes through a
        // render, which is the point.
        const root = e.currentTarget.parentElement
        panelResize.startW = Math.round(root?.getBoundingClientRect().width ?? 0)
        // Not e.clientX: a forwarded coordinate lives on the panel,
        // and this grip is about to move. The scene seeds the origin
        // from the trusted press on the screen instead.
        panelResize.startX = Number.NaN
      }}
      onKeyDown={(event) => {
        const current = Math.round(
          event.currentTarget.parentElement?.getBoundingClientRect().width ?? 320,
        )
        const step = event.shiftKey ? 32 : 8
        const next =
          event.key === 'Home'
            ? PANEL_MIN_W
            : event.key === 'End'
              ? PANEL_MAX_W
              : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
                ? current + step
                : event.key === 'ArrowRight' || event.key === 'ArrowDown'
                  ? current - step
                  : null
        if (next == null) return
        event.preventDefault()
        panelCommands.resizeTo?.(next)
        panelCommands.revealAnchor?.('panel:resize')
      }}
    >
      <span className="knb-resize-grip" aria-hidden />
    </div>
  )
}
