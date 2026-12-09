// Pixel judge — whether each pixel of a frame recorded after a handoff
// matches the handoff's reference, differs, or is excepted by a named rule.
//
// The law: any differing pixel counts, at any channel delta. On the snapDOM
// selection highlight (decisions.md #91) a lift may show the page without the
// selection where the reference shows it, and a landing may show the page with
// the selection over a reference copy that matches the page without it. Any
// other difference there counts, such as text that moved in the copy. A delta
// of one is excepted only on a rounded edge's antialiasing ramp (#92) or on
// content painted after a focused field (#93) or on an image a case names
// that draws at a size other than its natural size (#100), a delta up to edgeLevels
// only on a selected line's first and last device column (#98), a delta up to
// the levels `transformed` holds on rotated or scaled content a case names (#104),
// and a delta up to the levels `motion` holds on content a linear translation
// moves (#101). Interior
// pixels, the failing pixels on none of these, are counted directly, because
// the masks can overlap.
//
// compareFrames.mjs decodes the frames and builds the masks; run.mjs reports
// the tally. judgeFrame runs in the page: it is serialized and reads no module
// scope.

/** One recorded frame's pixels and the masks that apply to it, RGBA and one byte per pixel over the same area. */
export interface FrameInput {
  readonly base: ArrayLike<number>
  readonly pixels: ArrayLike<number>
  /** The page with and without the selection, on snapDOM selection steps only. */
  readonly selected: ArrayLike<number> | null
  readonly unselected: ArrayLike<number> | null
  readonly landing: boolean
  readonly skip: Uint8Array
  readonly ramp: Uint8Array
  readonly caret: Uint8Array
  readonly edge: Uint8Array
  readonly scaled: Uint8Array
  /** The most levels per channel accepted on each pixel of text a case names that draws rotated or scaled, 0 elsewhere. */
  readonly transformed: Uint8Array
  /** The most levels per channel accepted on each pixel of moving content, 0 elsewhere. */
  readonly motion: Uint8Array
  /** The most levels per channel accepted on `edge`. */
  readonly edgeLevels: number
}

export interface FrameTally {
  readonly pixels: number
  readonly maxDelta: number
  readonly excepted: number
  readonly rampExcepted: number
  readonly caretExcepted: number
  readonly edgeExcepted: number
  readonly scaledExcepted: number
  readonly transformedExcepted: number
  readonly motionExcepted: number
  /** Failing pixels on a corner ramp. */
  readonly onRamp: number
  /** Failing pixels on content painted after a focused field. */
  readonly afterField: number
  /** Failing pixels on a selected line's edge column. */
  readonly onEdge: number
  /** Failing pixels on a scaled image. */
  readonly onScaled: number
  /** Failing pixels on rotated or scaled content. */
  readonly onTransformed: number
  /** Failing pixels on moving content. */
  readonly onMotion: number
  /** Failing pixels on none of these. */
  readonly interior: number
  /** One byte per pixel: 1 where the pixel fails. */
  readonly failing: Uint8Array
}

export function judgeFrame(input: FrameInput): FrameTally {
  const { base, pixels, selected, unselected, landing, skip, ramp, caret, edge, scaled, transformed, motion, edgeLevels } = input
  const same = (a: ArrayLike<number>, b: ArrayLike<number>, i: number) =>
    a[i * 4] === b[i * 4] && a[i * 4 + 1] === b[i * 4 + 1] && a[i * 4 + 2] === b[i * 4 + 2]
  const deltaOf = (a: ArrayLike<number>, b: ArrayLike<number>, i: number) => {
    const o = i * 4
    const channel = (k: number) => Math.abs((a[o + k] ?? 0) - (b[o + k] ?? 0))
    return Math.max(channel(0), channel(1), channel(2))
  }
  const EXCEPTED = -1
  const highlightDelta = (i: number): number => {
    if (!selected || !unselected || same(selected, unselected, i)) return deltaOf(base, pixels, i)
    if (landing) {
      if (!same(pixels, selected, i)) return deltaOf(selected, pixels, i)
      if (same(base, pixels, i)) return 0
      return same(base, unselected, i) ? EXCEPTED : deltaOf(base, pixels, i)
    }
    return same(base, selected, i) && same(pixels, unselected, i) ? EXCEPTED : deltaOf(base, pixels, i)
  }
  const exceptionOf = (delta: number, i: number): 'excepted' | 'rampExcepted' | 'caretExcepted' | 'scaledExcepted' | 'edgeExcepted' | 'transformedExcepted' | 'motionExcepted' | null => {
    if (delta === EXCEPTED) return 'excepted'
    if (delta === 1 && ramp[i]) return 'rampExcepted'
    if (delta === 1 && caret[i]) return 'caretExcepted'
    if (delta === 1 && scaled[i]) return 'scaledExcepted'
    if (delta > 0 && delta <= edgeLevels && edge[i]) return 'edgeExcepted'
    if (delta > 0 && delta <= (transformed[i] ?? 0)) return 'transformedExcepted'
    return delta > 0 && delta <= (motion[i] ?? 0) ? 'motionExcepted' : null
  }
  const tally = { pixels: 0, maxDelta: 0, excepted: 0, rampExcepted: 0, caretExcepted: 0, edgeExcepted: 0, scaledExcepted: 0, transformedExcepted: 0, motionExcepted: 0, onRamp: 0, afterField: 0, onEdge: 0, onScaled: 0, onTransformed: 0, onMotion: 0, interior: 0, failing: new Uint8Array(skip.length) }
  for (let i = 0; i < skip.length; i++) {
    if (skip[i]) continue
    const delta = highlightDelta(i)
    const exception = exceptionOf(delta, i)
    if (exception) tally[exception]++
    else if (delta > 0) {
      tally.pixels++
      tally.maxDelta = Math.max(tally.maxDelta, delta)
      tally.failing[i] = 1
      if (ramp[i]) tally.onRamp++
      if (caret[i]) tally.afterField++
      if (edge[i]) tally.onEdge++
      if (scaled[i]) tally.onScaled++
      if (transformed[i]) tally.onTransformed++
      if (motion[i]) tally.onMotion++
      if (!ramp[i] && !caret[i] && !edge[i] && !scaled[i] && !transformed[i] && !motion[i]) tally.interior++
    }
  }
  return tally
}
