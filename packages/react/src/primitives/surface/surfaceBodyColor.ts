// Surface body color — the root binding's writer of the body properties
// (surfaceBody.ts) on the page copy and the capture root.
//
// The law: content that styles its background with `var(--munari-body, …)`
// shows the finish's color on the page and the lit body in the scene, and a
// finish's `pageLook` stands in for its lighting on the page while the scene
// prepares. The capture root holds `transparent`, except while the page still holds
// and the capture root stands in the page copy's place, as it does for a
// focused field ahead of a crossing: then it is on screen as the page and
// holds the color, and the crossing switches it and owes a paint. Measured
// on m2 (2026-11-26, native path): with `transparent` there, a lift with a
// focused field showed the page behind the card for 4 frames.
//
// Ownership: surfaceBody.ts owns the values. Surface.HTML calls the hook and
// says when the capture root is shown as the page; the finish is the Root's
// (surfaceFinish.ts), and the source runtime repaints the capture.

import { use, useCallback, useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react'
import { SurfaceFinishContext } from './surfaceFinish'
import { pageBodyStyle, writeBodyProperties, type CustomProperties, type SurfaceBody } from './surfaceBody'
import type { SurfaceSourceRuntime } from './surfaceSourceRuntime'

type PageStyle = Omit<CSSProperties, 'visibility' | 'pointerEvents' | 'display' | 'willChange' | 'translate'> & CustomProperties

// The page paints the slot's text with grayscale antialiasing, as the canvas
// copy does; without a layer, Chrome on Linux paints it with LCD
// subpixel antialiasing, and every handoff switched the text's antialiasing
// (decisions.md #89).
const PAGE_TEXT_LAYER = { willChange: 'transform' } as const

function writeCaptureBody(captureRoot: HTMLElement, body: SurfaceBody, shownAsPage: boolean, runtime: SurfaceSourceRuntime | null): void {
  if (writeBodyProperties(captureRoot, body, shownAsPage)) runtime?.source.repaint()
}

export interface BodyColor {
  /** The page element's style, with the finish's color and its text layer. It renders on the server. */
  readonly style: PageStyle & { readonly willChange: 'transform' }
  /** Say whether the capture root stands in the page copy's place. */
  readonly asPage: (shown: boolean) => void
}

/**
 * The content inherits `--munari-body` from whichever element holds it, so
 * the value follows the live node through every handoff.
 */
export function useBodyColor(pageStyle: PageStyle | undefined, captureRoot: HTMLElement | null, runtime: SurfaceSourceRuntime | null): BodyColor {
  const finish = use(SurfaceFinishContext)
  const color = finish?.color ?? null
  const look = finish?.pageLook ?? null
  const body = useMemo<SurfaceBody>(() => ({ color, look }), [color, look])
  const shownAsPage = useRef(false)
  useLayoutEffect(() => {
    if (captureRoot) writeCaptureBody(captureRoot, body, shownAsPage.current, runtime)
  }, [captureRoot, body, runtime])
  const asPage = useCallback(
    (shown: boolean) => {
      shownAsPage.current = shown
      if (captureRoot) writeCaptureBody(captureRoot, body, shown, runtime)
    },
    [captureRoot, body, runtime],
  )
  const style = useMemo(() => ({ ...pageStyle, ...pageBodyStyle(body), ...PAGE_TEXT_LAYER }), [pageStyle, body])
  return { style, asPage }
}
