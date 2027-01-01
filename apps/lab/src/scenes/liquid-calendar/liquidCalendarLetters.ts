// The letters — how a meeting's name and time stand on its glass.
//
// The law: words never break by width and never change their form while a piece
// moves. A piece too narrow for its name shrinks it as a whole. Each word is laid
// out once, and a stretch only moves it, so no step of a stretch costs a layout.
import type { PlanView } from './liquidCalendarView'

// A name fits an untouched meeting at this size, in a room 84 px wide and in one 160 px wide.
const SIZES = {
  phone: { name: 16.5, time: 12.5, side: 9, top: 9 },
  wide: { name: 22, time: 15.5, side: 15, top: 13 },
}
/** Letters smaller than this can't be read, so they go. */
const SMALLEST = 8.5

/** What the page has to show: 'all', the 'name' alone, or 'nothing'. */
export type Shown = 'all' | 'name' | 'nothing'

/** Places the words of each piece. It knows every word's own width, and asks to be run again when a font changes one. */
export class Letters {
  private readonly widths = new WeakMap<Element, number>()
  private readonly observer: ResizeObserver
  constructor(changed: () => void) {
    this.observer = new ResizeObserver((entries) => {
      for (const { target, borderBoxSize } of entries) this.widths.set(target, borderBoxSize[0]?.inlineSize ?? 0)
      changed()
    })
  }
  private widthOf(word: HTMLElement): number {
    const known = this.widths.get(word)
    if (known !== undefined) return known
    const width = word.offsetWidth
    this.widths.set(word, width)
    this.observer.observe(word)
    return width
  }

  /** Lays the two words over a piece `w` by `h` px. */
  lay(name: HTMLElement, time: HTMLElement, { isWide }: PlanView, w: number, h: number): Shown {
    const size = isWide ? SIZES.wide : SIZES.phone
    const room = Math.max(1, w - 2 * size.side)
    const fit = (word: HTMLElement) => Math.min(1, room / Math.max(1, this.widthOf(word)))
    const scale = fit(name)
    const letter = scale * size.name
    const top = Math.min(size.top, (h - letter) / 2)
    const under = top + size.name * 1.06 + size.time * 0.3
    name.style.transform = `translate(${size.side}px,${top}px) scale(${scale})`
    time.style.transform = `translate(${size.side}px,${under}px) scale(${fit(time)})`
    if (letter < SMALLEST || h < letter + 2) return 'nothing'
    return under + size.time + size.top * 0.6 <= h ? 'all' : 'name'
  }
}
