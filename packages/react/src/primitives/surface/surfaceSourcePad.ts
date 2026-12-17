// The source pad — the room the root binding's store keeps around a Surface
// root for its outer chrome, and the paint each move of it waits for.
//
// The law: a pad that grows waits for a paint captured at it, and the
// texture keeps its previous paint and storage until then (decisions.md #97).
// A pad that shrinks holds no paint: each paint uploads at the larger pad,
// which holds all of either chrome's ink. The store moves once the renderer
// has uploaded a paint read after the chrome shrank, since a paint read
// before it may still show the larger chrome.
//
// The fault, 2026-12-13 (m2, probe:gpu-pad-transitions reverse-root-live):
// a shrink that held the paint like a growth left a live card's reversed
// slide standing at 14.2 px for 3 frames at its end, instead of reaching
// 8 px. On 2026-12-15 and 2026-12-17 (hosted runner, reverse-root-live on
// snapDOM) a shrink moved the store under a paint read before the reversed
// slide ended: its shadow showed at 9 px beside a 20 px bar for 3 frames,
// until the cut's own capture landed.
//
// Ownership: `surfaceSourceRuntime.ts` uploads and asks this module, before
// each upload, whether the texture keeps its paint; this module owns the
// chrome, the pad and when the store moves.

import { EMPTY_CHROME, chromeEquals, measureSurfaceChrome, type DomTextureSource, type SurfaceChrome } from '@munari/core'

export interface SourcePadOptions {
  readonly chromeElement?: () => HTMLElement
  readonly drawsPad?: (chrome: SurfaceChrome) => boolean
  readonly onChrome?: (chrome: SurfaceChrome) => void
  /** Whether the texture holds a paint the store could still replace. */
  readonly uploaded: () => boolean
  /** The `read` of the paint the renderer last uploaded. */
  readonly uploadedRead: () => number
}

export interface SourcePad {
  /** Whether the texture keeps its paint and storage until a paint captured at a grown pad lands. */
  holding(): boolean
  /** Reads the chrome again and moves the pad for it. */
  refresh(): void
  /** Reads the chrome, and moves the pad when the chrome changed. */
  measure(): void
  /** Moves the store for a shrink once the renderer has uploaded a paint read after it. */
  landShrink(): void
  /**
   * What a grown pad's paint still waits for: its read, then on a source
   * whose draw trails its paint, the frames that commit it (decisions.md
   * #60). Null once it can upload; the hold then ends.
   */
  wait(): 'read' | 'commit' | null
}

export function createSourcePad(source: DomTextureSource, options: SourcePadOptions): SourcePad {
  const { chromeElement, drawsPad, onChrome, uploaded, uploadedRead } = options
  let chrome: SurfaceChrome = EMPTY_CHROME
  let storePad = 0
  let shrinkTo: { readonly pad: number; readonly read: number } | null = null
  let capture: { readonly read: number; frames: number } | null = null

  const read = () => measureSurfaceChrome(chromeElement?.() ?? source.element, chrome)
  const padFor = (measured: SurfaceChrome) => (drawsPad?.(measured) ? measured.outset : 0)
  const cut = (pad: number) => {
    shrinkTo = null
    if (!source.setPad(pad)) return false
    storePad = pad
    return true
  }
  const move = (pad: number) => {
    if (pad < storePad && uploaded()) {
      shrinkTo = { pad, read: source.nextRead() }
      source.repaint()
      return
    }
    const previous = capture
    // Set before the move, whose re-cut reaches the runtime's storage at once.
    if (uploaded() && pad > storePad) capture = { read: source.nextRead(), frames: source.drawTrailsPaint ? 1 : 0 }
    if (!cut(pad)) capture = previous
    else if (capture !== previous) source.repaint({ immediate: true })
  }

  return {
    holding: () => capture !== null,
    refresh: () => move(padFor(read())),
    measure() {
      const next = read()
      if (chromeEquals(chrome, next)) return
      chrome = next
      move(padFor(next))
      onChrome?.(next)
    },
    landShrink() {
      if (shrinkTo && !capture && uploadedRead() >= shrinkTo.read) cut(shrinkTo.pad)
    },
    wait() {
      if (!capture) return null
      const paint = source.currentPaint()
      if (!paint || paint.read < capture.read) return 'read'
      if (capture.frames > 0) {
        capture.frames -= 1
        return 'commit'
      }
      capture = null
      return null
    },
  }
}
