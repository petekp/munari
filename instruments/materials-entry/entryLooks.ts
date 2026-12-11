// Entry looks — what a card shows from a tab switch until it settles, judged by how the section enters.
//
// The law, by entry:
//   page      a card's first look after the press is its page look, and it
//             shows at most two looks, the page's and the scene's, and ends on
//             its settled image. The page look is recorded in a page where the
//             card never lifts. A third look is a frame of neither, such as a
//             finish drawn lit over the page's flat body: gpu-studio's Lacquer,
//             Velvet and Glass Frosted cards each showed one for 2 page frames,
//             30,000 px off their settled look, before the lifting copy took the
//             scene's body (2026-12-09). Counting looks alone passed a frame of
//             neither in place of the page look, such as an empty card.
//   together  after the press a card shows the previous tab, an empty
//             background and its settled look, in that order, nothing else.
//   previous  after the press a card shows the previous tab until it shows
//             its settled look.
// With together and previous, every card settles on the same image.
// A switch back before the new tab appears must end on the image shown
// before the press, and with previous show nothing else.
//
// The recorder owns the pixels; this module judges the per-image counts.

export type TabEntry = 'together' | 'page' | 'previous'

/** One region across a recording: per image, its pixels that differ from the image before, the settled image, the last image before the press, and the background color. */
export interface CardTrace {
  readonly name: string
  readonly changed: readonly number[]
  readonly fromSettled: readonly number[]
  readonly fromBefore: readonly number[]
  readonly offBackground: readonly number[]
  /** Per image, its pixels that differ from the card's page look; the page entry needs it. */
  readonly fromPage?: readonly number[]
}

export type Look = 'before' | 'page' | 'empty' | 'settled' | 'other'

export interface CardEntry {
  readonly name: string
  /** Looks shown after the press: changes of look, the page's look included. */
  readonly looks: number
  /** Image index of the card's first change after the press, or null when it never changed. */
  readonly firstChange: number | null
  /** Image index from which the card equals its settled image to the end, or null. */
  readonly settledAt: number | null
  /** The kinds of look shown after the press, in order, repeats merged. */
  readonly sequence: readonly Look[]
  readonly fault: string | null
}

const MAX_PAGE_LOOKS = 2
function allowedLooks(entry: Exclude<TabEntry, 'page'>): readonly Look[] {
  return entry === 'together' ? ['before', 'empty', 'settled'] : ['before', 'settled']
}

export function lookAt(trace: CardTrace, i: number): Look {
  if ((trace.fromSettled[i] ?? 1) === 0) return 'settled'
  if ((trace.fromPage?.[i] ?? 1) === 0) return 'page'
  if ((trace.fromBefore[i] ?? 1) === 0) return 'before'
  if ((trace.offBackground[i] ?? 1) === 0) return 'empty'
  return 'other'
}

/** `press` is the index of the last image recorded before the press reached the page. */
export function judgeCardEntry(trace: CardTrace, press: number, entry: TabEntry): CardEntry {
  const { changed, fromSettled, fromPage } = trace
  if (entry === 'page' && !fromPage) throw new Error(`${trace.name}: the page entry needs the card's page look`)
  const series = [trace.fromBefore, trace.offBackground, fromSettled]
  if (fromPage) series.push(fromPage)
  for (const counts of series) {
    if (counts.length !== changed.length) throw new Error(`${trace.name}: ${changed.length} change counts for ${counts.length} other counts`)
  }
  let looks = 0
  let firstChange: number | null = null
  const sequence: Look[] = []
  for (let i = press + 1; i < changed.length; i++) {
    const look = lookAt(trace, i)
    if (sequence.at(-1) !== look) sequence.push(look)
    if ((changed[i] ?? 0) === 0) continue
    looks++
    firstChange ??= i
  }
  let settledAt: number | null = null
  for (let i = fromSettled.length - 1; i > press && (fromSettled[i] ?? 1) === 0; i--) settledAt = i
  const entered = { looks, firstChange, settledAt, sequence }
  return { name: trace.name, ...entered, fault: entryFault(entered, entry, fromPage) }
}

function entryFault(
  { looks, firstChange, settledAt, sequence }: Omit<CardEntry, 'name' | 'fault'>,
  entry: TabEntry,
  fromPage: readonly number[] | undefined,
): string | null {
  if (settledAt === null) return 'never equals its settled image after the press'
  if (entry === 'page') {
    if (looks > MAX_PAGE_LOOKS) return `shows ${looks} looks after the press; the page's and the scene's are the only two allowed`
    if (firstChange === null) return 'never changes after the press, so it never shows its page look'
    const offPage = fromPage?.[firstChange] ?? 1
    return offPage === 0 ? null : `its first look after the press, image ${firstChange}, is ${offPage} px off its page look`
  }
  const allowed = allowedLooks(entry)
  let at = 0
  const inOrder = sequence.every(look => {
    const i = allowed.indexOf(look, at)
    if (i !== -1) at = i
    return i !== -1
  })
  return inOrder ? null : `shows ${sequence.join(' > ')} after the press; ${entry} allows ${allowed.join(' > ')}`
}

/** With together and previous every card settles on one image; null when they do, else the reason. */
export function judgeTogether(entries: readonly CardEntry[], entry: TabEntry): string | null {
  if (entry === 'page') return null
  const settled = new Set(entries.map(e => e.settledAt))
  return settled.size > 1 ? `cards settle on images ${[...settled].join(', ')}; ${entry} reveals them on one` : null
}

/** A switch away and straight back: null when the region ends on the image shown before the press, and with previous shows only that image; else the reason. */
export function judgeBounce(trace: CardTrace, press: number, entry: TabEntry): string | null {
  const last = trace.fromBefore.length - 1
  if (last <= press) throw new Error(`${trace.name}: no image after the press`)
  if ((trace.fromBefore[last] ?? 1) !== 0) return `ends ${trace.fromBefore[last]} px off the image before the press`
  if (entry !== 'previous') return null
  for (let i = press + 1; i <= last; i++) {
    if ((trace.fromBefore[i] ?? 1) !== 0) return `image ${i} is ${trace.fromBefore[i]} px off the previous tab, which previous keeps on screen`
  }
  return null
}
