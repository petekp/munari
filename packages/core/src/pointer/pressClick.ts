// Press click — says whether the browser's click belongs to a press that a pointer
// gate took for the scene. The relay has already sent that press to the content,
// so its click must not reach the page as well.
//
// The law: a click belongs to the press that made it, however late it comes. The
// gate therefore notes every press and release, its own and the page's. Clicks
// follow the releases and not the presses, so a finger still down keeps its press
// whatever else is clicked. A click that no press made is the page's: a key or an
// assistive technology sends it with a detail of 0.
//
// The fault: both gates held back any click within 8 px of a press for one second.
// A press held for 1.3 s and a tap on a page that was busy for 1.3 s each clicked
// the content and the page under it, 60 times in 60 on three scenes, Slider and
// Fisheye among them (Chrome 159, 2026-12-27).
//
// The click is matched by its pointer first. Safari before 18.2 sends a click with
// no pointerId (MDN's browser data), and the second click of a double tap on iOS
// carries pointerId 1 (tapClick.ts), so a click no press owns goes to the newest
// release whose press or end was beside it. A touch that slid counts too: Safari
// 26.2 clicks after a slide of 45 px (iPhone Simulator, 2026-12-27).
//
// Ownership: each pointer gate keeps one of these, and stops the click itself.

interface Place {
  readonly x: number
  readonly y: number
}

interface NotedPress {
  readonly down: PointerEvent
  readonly isForScene: boolean
}

interface ReleasedPress extends NotedPress {
  readonly pointerId: number
  readonly to: Place
}

// One for each finger. The browser may send no click for a release, and says nothing when it does not.
const RELEASES_KEPT = 10

// How far from its press or its end a click without a pointer may land. Both gates
// used 8 px, and an iPhone's double tap passed with it (Safari 26.2, 2026-12-27).
const CLICK_WITHIN_PX = 8

export interface PressClicks {
  /** Notes a press that landed on the scene or on the page. */
  press(event: PointerEvent, isForScene: boolean): void
  /** Notes the `pointerup` that a click may follow, or the `pointercancel` that none does. */
  end(event: PointerEvent): void
  /** The press the scene took that `click` comes from, or null for a click of the page. Asks once for each click. */
  scenePressOf(click: MouseEvent): PointerEvent | null
}

const placeOf = ({ clientX: x, clientY: y }: MouseEvent): Place => ({ x, y })
const isBeside = (a: Place, b: Place) => Math.hypot(a.x - b.x, a.y - b.y) <= CLICK_WITHIN_PX

export function createPressClicks(): PressClicks {
  const held = new Map<number, NotedPress>()
  /** Newest first. */
  let released: readonly ReleasedPress[] = []

  return {
    press(event, isForScene) {
      released = released.filter((press) => press.pointerId !== event.pointerId)
      held.set(event.pointerId, { down: event, isForScene })
    },
    end(event) {
      const { pointerId } = event
      const press = held.get(pointerId)
      held.delete(pointerId)
      if (!press || event.type === 'pointercancel') return
      released = [{ ...press, pointerId, to: placeOf(event) }, ...released].slice(0, RELEASES_KEPT)
    },
    scenePressOf(click) {
      if (click.detail === 0) return null
      const pointerId = click instanceof PointerEvent ? click.pointerId : null
      const place = placeOf(click)
      const clicked = released.find((press) => press.pointerId === pointerId)
        ?? released.find(({ down, to }) => isBeside(placeOf(down), place) || isBeside(to, place))
      released = released.filter((press) => press !== clicked)
      return clicked?.isForScene ? clicked.down : null
    },
  }
}
