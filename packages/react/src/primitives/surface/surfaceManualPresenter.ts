// The manual presenter seam — a scene's own draw, counted in a Surface's
// readiness ledger.
//
// The law: a Surface releases the page only when every REGISTERED presenter
// has written color. `<Surface.Mesh>` registers itself and reports its own
// passes; a scene that draws a Surface's pixels some other way — a
// composite of a frozen film over the live capture, a caller-owned frame —
// has the same obligation and no component to discharge it.
//
// This is the whole of that seam, and deliberately not more. The lifetime
// and epoch a receipt has to carry are read here, at the moment of the
// report, rather than handed out: a caller holding them can report a draw
// under stamps it did not earn, which is a page released over pixels that
// were never on screen. `acquire`, `tick`, and `setCallbacks`
// are not here at all — those are `<Surface>`'s, and a second writer for
// any of them is two callers arguing over one protocol.
//
// Ownership: this module owns nothing. It is a typed view of the store
// behind a handle, valid for as long as the handle is.

import type { SurfacePartId, SurfacePresenterKey } from '@munari/core'
import { DEFAULT_PART } from './surfaceContext'
import { surfaceStoreOf, type SurfaceHandle } from './surfaceHandle'


/**
 * Lets your own drawing code, in place of `Surface.Mesh`, tell a Surface when
 * it has drawn the content.
 */
export interface SurfaceManualPresenter {
  /**
   * Announces your presenter. The page copy stays until `present()`. Call the
   * returned function on unmount. `part` names the part you draw; omit it for a
   * Surface with one. When a part in the scene loses its last presenter, the
   * page shows the Surface again at once. To replace one, register the new
   * presenter in the same synchronous code as the release.
   */
  register(part?: SurfacePartId): () => void
  /**
   * Call once you have drawn the uploaded pixels, even without writing color.
   * The move to the scene waits for it.
   */
  prove(): void
  /** Call when you have drawn the content where the reader will see it. */
  present(): void
  /** Whether your pixels may be seen this frame. */
  canvasPresents(): boolean
  /**
   * Whether your mesh may take pointer input this frame. Return no hits from
   * its `raycast` while this is false, or clicks reach content the reader
   * cannot see (decisions.md #33).
   */
  hearsPointer(): boolean
  /** Whether the page copy is still the one on screen. */
  holdsPage(): boolean
}

/**
 * The manual presenter for a Surface handle. It is a plain function, not a
 * hook: memoize it in a component. Give each presenter its own `key`, the same
 * for its whole life. Two that share a key count as one, and the page copy goes
 * when the first of them draws.
 */
export function surfaceManualPresenter(
  handle: SurfaceHandle,
  key: SurfacePresenterKey,
): SurfaceManualPresenter {
  const store = surfaceStoreOf(handle)
  return {
    register: (part = DEFAULT_PART) => {
      const releasePresentation = store.declarePresentation('canvas')
      const releaseManual = store.registerManualPresenter(part)
      const releasePresenter = store.registerPresenter(key)
      const releasePart = store.registerPartPresenter(part)
      return () => {
        releasePresentation()
        releaseManual()
        releasePresenter()
        releasePart()
      }
    },
    prove: () => store.prove(key, store.readinessLifetime(), store.epoch()),
    present: () => store.present(key, store.epoch()),
    canvasPresents: () => store.canvasPresents(),
    hearsPointer: () => store.canvasHearsPointer(),
    holdsPage: () => store.holdsPage(),
  }
}
