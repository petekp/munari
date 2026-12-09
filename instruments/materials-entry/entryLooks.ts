// Entry looks — how many looks a card shows from a tab switch until it settles.
//
// The law: a card that appears on a switch shows at most two looks after the
// press, the page's and the scene's, and the last one it shows is the settled
// frame. A third look is a frame of neither, such as a finish drawn lit over
// the page's flat body: gpu-studio's Lacquer, Velvet and Glass Frosted cards
// each showed one for 2 page frames, 30,000 px off their settled look, before
// the lifting copy took the scene's body (2026-12-09).
//
// The recorder owns the pixels; this module judges the per-frame counts.

/** One card across a recording: per image, its pixels that changed from the image before, and from the settled image. */
export interface CardTrace {
  readonly name: string
  readonly changed: readonly number[]
  readonly fromSettled: readonly number[]
}

export interface CardEntry {
  readonly name: string
  /** Looks shown after the press: changes of look, the page's look included. */
  readonly looks: number
  /** Image index of the card's first change after the press, or null when it never changed. */
  readonly firstChange: number | null
  /** Image index from which the card equals its settled image to the end, or null. */
  readonly settledAt: number | null
  /** Whether the first new look is already the settled one. */
  readonly settledOnFirstChange: boolean
  readonly fault: string | null
}

const MAX_LOOKS = 2

/** `press` is the index of the last image recorded before the press reached the page. */
export function judgeCardEntry(trace: CardTrace, press: number): CardEntry {
  const { changed, fromSettled } = trace
  if (changed.length !== fromSettled.length) throw new Error(`${trace.name}: ${changed.length} change counts for ${fromSettled.length} settled counts`)
  let looks = 0
  let firstChange: number | null = null
  for (let i = press + 1; i < changed.length; i++) {
    if ((changed[i] ?? 0) === 0) continue
    looks++
    firstChange ??= i
  }
  let settledAt: number | null = null
  for (let i = fromSettled.length - 1; i > press && (fromSettled[i] ?? 1) === 0; i--) settledAt = i
  const settledOnFirstChange = firstChange !== null && firstChange === settledAt
  let fault: string | null = null
  if (settledAt === null) fault = 'never equals its settled image after the press'
  else if (looks > MAX_LOOKS) fault = `shows ${looks} looks after the press; the page's and the scene's are the only two allowed`
  return { name: trace.name, looks, firstChange, settledAt, settledOnFirstChange, fault }
}
