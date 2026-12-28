// @vitest-environment happy-dom — happy-dom is a root devDependency (package.json)
//
// Pointer forwarding, departure, and input arbitration.
// Layout is stubbed because happy-dom has no layout engine. Assertions cover
// DOM events and retained input state; browser hit geometry is checked separately.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearPointerState,
  deepestElementAt,
  forwardPointer,
  HELD_HIT_ATTRIBUTE,
} from '@munari/core'
import {
  ROOT,
  box,
  uvOf,
  root,
  trigger,
  sibling,
  log,
  TRIGGER_BOX,
  SIBLING_BOX,
  typesAt,
  first,
  settle,
  installForwardFixture,
} from './forwardFixture'

installForwardFixture()

describe('leaving the surface entirely', () => {
  // The bug Pete reported: a tooltip opened in a Surface never dismisses.
  //
  // Radix Tooltip closes in two ordered steps (react-tooltip 1.6.7):
  //   1. a native, non-bubbling `pointerleave` on the trigger builds a grace
  //      polygon from the exit point and the content rect, and only then is
  //      the document listener registered at all;
  //   2. a `pointermove` reaching `document` outside that polygon closes it.
  // Dispatching `pointerout` alone — which is all the forwarder used to do —
  // means step 1 never happens, so there is no step 2 to reach.

  it('fires pointerleave at the last known position, not the exit position', () => {
    // The grace polygon is anchored at the pointerleave coordinates. Reporting
    // the away point here would build a hull stretching out to it — and the
    // pointermove that follows would land inside its own grace area and never
    // close anything.
    const on = uvOf(...TRIGGER_BOX)
    forwardPointer(root, on.u, on.v, 'move')
    log.length = 0

    clearPointerState(root)

    const leave = log.find((l) => l.type === 'pointerleave' && l.at === 'trigger')
    expect(leave).toBeDefined()
    // Round-tripping through texture coordinates costs a few ULPs.
    expect(leave!.x).toBeCloseTo(on.x, 6)
    expect(leave!.y).toBeCloseTo(on.y, 6)
  })

  it('then moves the pointer somewhere provably outside the surface', async () => {
    // Radix pads its exit points *inward* (padding 5, always toward the
    // element), so the grace hull never escapes the trigger ∪ content
    // bounding box — which is inside the root. Any point outside the root's
    // rect is therefore outside the hull, for any tooltip, at any position.
    const on = uvOf(...TRIGGER_BOX)
    forwardPointer(root, on.u, on.v, 'move')
    log.length = 0

    clearPointerState(root)
    await settle()

    const move = log.find((l) => l.type === 'pointermove' && l.at === 'document')
    expect(move).toBeDefined()
    const outside =
      move!.x < ROOT.left || move!.x > ROOT.right || move!.y < ROOT.top || move!.y > ROOT.bottom
    expect(outside).toBe(true)
  })

  it('keeps moving for a few frames after the leave', async () => {
    // The single most expensive thing learned here: one synchronous move is
    // too early for anyone who arms a tracker in response to the leave.
    // Radix sets React state on `pointerleave` and only attaches its
    // document listener in the effect after that commits, so the move has to
    // arrive on a later frame — measured in Chrome 150 on 2026-07-31.
    const on = uvOf(...TRIGGER_BOX)
    forwardPointer(root, on.u, on.v, 'move')
    log.length = 0

    clearPointerState(root)
    expect(log.filter((l) => l.type === 'pointermove' && l.at === 'document')).toHaveLength(0)

    await settle()
    expect(
      log.filter((l) => l.type === 'pointermove' && l.at === 'document').length,
    ).toBeGreaterThan(1)
  })

  it('calls off the departure if the pointer comes back', async () => {
    // Otherwise re-entering a surface mid-departure announces that the
    // pointer is gone while it is demonstrably here, and the tooltip you just
    // re-hovered dismisses itself.
    const on = uvOf(...TRIGGER_BOX)
    forwardPointer(root, on.u, on.v, 'move')
    clearPointerState(root)
    forwardPointer(root, on.u, on.v, 'move')
    log.length = 0

    await settle()

    const away = log.filter(
      (l) => l.type === 'pointermove' && (l.x < ROOT.left || l.y < ROOT.top),
    )
    expect(away).toHaveLength(0)
  })

  it('deepestElementAt temporarily opens pointer-events on HELD_HIT_ATTRIBUTE and restores style', () => {
    const slot = document.createElement('div')
    slot.style.pointerEvents = 'none'
    const heldRoot = document.createElement('div')
    heldRoot.setAttribute(HELD_HIT_ATTRIBUTE, '')
    heldRoot.setAttribute('style', 'color: red')
    const video = document.createElement('video')
    heldRoot.append(video)
    slot.append(heldRoot)
    document.body.append(slot)
    box(heldRoot, 0, 0, 100, 80)
    box(video, 0, 0, 100, 80)

    let seenPointerEvents = ''
    const hadOwn = Object.hasOwn(document, 'elementsFromPoint')
    const orig = document.elementsFromPoint
    document.elementsFromPoint = () => {
      seenPointerEvents = heldRoot.style.pointerEvents
      return [video]
    }
    try {
      expect(deepestElementAt(heldRoot, 50, 40)).toBe(video)
      expect(seenPointerEvents).toBe('auto')
      expect(heldRoot.getAttribute('style')).toBe('color: red')
    } finally {
      if (hadOwn) document.elementsFromPoint = orig
      else Reflect.deleteProperty(document, 'elementsFromPoint')
      slot.remove()
    }
  })

  it('leaves before it moves away', async () => {
    // Order is load-bearing: the document listener that closes the tooltip is
    // only mounted once the grace area exists.
    const on = uvOf(...TRIGGER_BOX)
    forwardPointer(root, on.u, on.v, 'move')
    log.length = 0

    clearPointerState(root)
    await settle()

    expect(first('pointerleave', 'trigger')).toBeGreaterThanOrEqual(0)
    expect(first('pointerleave', 'trigger')).toBeLessThan(first('pointermove', 'document'))
  })

})

describe('pointer-transparent regions', () => {
  // The second half of Pete's tooltip bug. A floating layer is a full-size
  // slab standing in front of its panel, and it is transparent everywhere the
  // popover does not cover — so the moment a tooltip opened, the slab caught
  // every ray, the panel behind it heard `pointerOut`, and the departure below
  // dismissed the tooltip that had just opened.
  //
  // On a 2D page a portal container solves this with `pointer-events: none`
  // and `auto` on its content. That declaration is the answer here too: the
  // forwarded hit test honours it, so a ray through clear glass hits nothing.

  let layer: HTMLElement
  let content: HTMLElement
  const CONTENT_BOX = [200, 200, 300, 260] as const
  /** Inside the slab, outside everything the slab holds. */
  const CLEAR = { x: 250, y: 400, u: 250 / 360, v: 1 - 400 / 460 }

  beforeEach(() => {
    layer = document.createElement('div')
    content = document.createElement('div')
    layer.append(content)
    root.append(layer)
    box(layer, ROOT.left, ROOT.top, ROOT.right, ROOT.bottom)
    box(content, ...CONTENT_BOX)

    // Exactly how a portal container is authored on a normal page. In Chrome
    // `layer` would inherit `none` from the root and only `content` needs the
    // `auto`; happy-dom does not model inheritance, so the transparency is
    // stated on both. What is under test either way is the rule that decides a
    // single element: explicit `none` is not a landing place.
    root.style.pointerEvents = 'none'
    layer.style.pointerEvents = 'none'
    content.style.pointerEvents = 'auto'
  })

  it('resolves nothing where the layer is clear', () => {
    expect(deepestElementAt(root, CLEAR.x, CLEAR.y)).toBeNull()
  })

  it('descends through a transparent ancestor to reach its content', () => {
    // `pointer-events: none` on a parent is not a wall: a child may set
    // `auto` and be hittable inside it. That is the portal-container idiom,
    // and the walk has to descend through the clear part to find the popover.
    expect(layer.style.pointerEvents).toBe('none')
    const on = uvOf(...CONTENT_BOX)
    expect(deepestElementAt(root, on.x, on.y)).toBe(content)
  })

  it('delivers a press to the part of a control beyond a narrow transparent parent', () => {
    box(layer, 200, 200, 220, 260)
    const on = uvOf(...CONTENT_BOX)
    const clicks: (EventTarget | null)[] = []
    content.addEventListener('click', event => clicks.push(event.target))
    forwardPointer(root, on.u, on.v, 'down')
    forwardPointer(root, on.u, on.v, 'up')
    expect(clicks).toEqual([content])
  })

  it('crosses a boxless wrapper but respects a clip on the axis the point misses', () => {
    const wrapper = document.createElement('div')
    wrapper.style.display = 'contents'
    layer.append(wrapper)
    wrapper.append(content)
    box(layer, 200, 200, 220, 260)
    const on = uvOf(...CONTENT_BOX)
    layer.style.overflowY = 'clip'
    expect(deepestElementAt(root, on.x, on.y)).toBe(content)
    layer.style.overflowX = 'clip'
    expect(deepestElementAt(root, on.x, on.y)).toBeNull()
  })

  it('respects the containing block of an overflowing positioned child', () => {
    box(layer, 200, 200, 220, 260)
    layer.style.overflow = 'hidden'
    content.style.position = 'absolute'
    const on = uvOf(...CONTENT_BOX)
    Object.defineProperty(content, 'offsetParent', { get: () => root })
    expect(deepestElementAt(root, on.x, on.y)).toBe(content)
    layer.setAttribute('inert', '')
    expect(deepestElementAt(root, on.x, on.y)).toBeNull()
  })

  it('clips at the scaled inner edge of a bordered parent', () => {
    layer.style.overflow = 'hidden'
    box(layer, 200, 200, 320, 260)
    Object.defineProperties(layer, {
      offsetWidth: { value: 60 },
      clientWidth: { value: 45 },
    })
    expect(deepestElementAt(root, 280, 230)).toBe(content)
    expect(deepestElementAt(root, 295, 230)).toBeNull()
  })

  it.each(['hidden', 'clip', 'auto', 'scroll'])('preserves the hit behind overflow: %s', overflow => {
    box(layer, 200, 200, 300, 220)
    layer.style.overflow = overflow
    const on = uvOf(...CONTENT_BOX)
    box(trigger, ...CONTENT_BOX)
    trigger.style.pointerEvents = 'auto'
    expect(deepestElementAt(root, on.x, on.y)).toBe(trigger)
    expect(deepestElementAt(root, on.x, 210)).toBe(content)
  })

  it('forwards nothing at all through a clear region', () => {
    log.length = 0

    expect(forwardPointer(root, CLEAR.u, CLEAR.v, 'move')).toBeNull()
    expect(log).toHaveLength(0)
  })
})

describe('leaving one surface for another', () => {
  // Radix builds a grace polygon spanning trigger ∪ content precisely so the
  // pointer may cross from one to the other without dismissing. Our surfaces
  // are separate meshes, so that crossing IS an exit — and reporting it as a
  // departure to nowhere closes the tooltip you were reaching for.
  //
  // Every parked source is fixed at page (0,0), so the other surface's
  // forwarded point is already a page point in the same document Radix
  // measured its hull in. No conversion, and no guessing.

  let other: HTMLElement
  let otherChild: HTMLElement
  const OTHER_BOX = [200, 200, 300, 260] as const

  beforeEach(() => {
    other = document.createElement('div')
    otherChild = document.createElement('div')
    other.append(otherChild)
    document.body.append(other)
    box(other, ROOT.left, ROOT.top, ROOT.right, ROOT.bottom)
    box(otherChild, ...OTHER_BOX)
  })

  // The burst is dispatched on the departing root itself. Reading it there
  // rather than at `document` keeps the other surface's own forwarded moves —
  // which also bubble to document — out of the measurement.
  const awayMoves = () => log.filter((l) => l.type === 'pointermove' && l.at === 'root')

  it('reports the destination when the pointer arrived there first', async () => {
    // The real order: the front mesh is delivered before the one behind it
    // notices it lost the ray.
    const on = uvOf(...TRIGGER_BOX)
    forwardPointer(root, on.u, on.v, 'move')
    const to = uvOf(...OTHER_BOX)
    forwardPointer(other, to.u, to.v, 'move')
    log.length = 0

    clearPointerState(root)
    await settle()

    const moves = awayMoves()
    expect(moves.length).toBeGreaterThan(0)
    for (const m of moves) {
      expect(m.x).toBeCloseTo(to.x, 6)
      expect(m.y).toBeCloseTo(to.y, 6)
    }
  })

  it('reports the destination even when it is forwarded after the exit', async () => {
    // The other order, which r3f also produces: a mesh hears `pointerOut`
    // before the new one is delivered. The burst is deferred to a later frame
    // anyway, so by the time it speaks the destination is known.
    const on = uvOf(...TRIGGER_BOX)
    forwardPointer(root, on.u, on.v, 'move')
    log.length = 0

    clearPointerState(root)
    const to = uvOf(...OTHER_BOX)
    forwardPointer(other, to.u, to.v, 'move')
    await settle()

    const moves = awayMoves()
    expect(moves.length).toBeGreaterThan(0)
    expect(moves[0]!.x).toBeCloseTo(to.x, 6)
  })

})

describe('moving between elements inside the surface', () => {
  it('fires pointerleave on the element being left', () => {
    // Same defect, second path: hovering a tooltip trigger and then moving to
    // a sibling never told the trigger it had been left either.
    const on = uvOf(...TRIGGER_BOX)
    forwardPointer(root, on.u, on.v, 'move')
    log.length = 0

    const next = uvOf(...SIBLING_BOX)
    forwardPointer(root, next.u, next.v, 'move')

    expect(typesAt('trigger')).toContain('pointerleave')
  })

  it('fires pointerenter on the element being entered', () => {
    const on = uvOf(...TRIGGER_BOX)
    forwardPointer(root, on.u, on.v, 'move')
    log.length = 0

    const next = uvOf(...SIBLING_BOX)
    forwardPointer(root, next.u, next.v, 'move')

    expect(typesAt('sibling')).toContain('pointerenter')
  })

  it('does not leave or re-enter the common ancestor', () => {
    // The pointer never left the root, so the root must hear neither. This is
    // what makes leave/enter different from out/over, and getting it wrong
    // would make every ancestor think it was exited on every internal move.
    const on = uvOf(...TRIGGER_BOX)
    forwardPointer(root, on.u, on.v, 'move')
    log.length = 0

    const next = uvOf(...SIBLING_BOX)
    forwardPointer(root, next.u, next.v, 'move')

    expect(typesAt('root')).not.toContain('pointerleave')
    expect(typesAt('root')).not.toContain('pointerenter')
  })

  it('still bubbles pointerout and pointerover to the root', () => {
    const on = uvOf(...TRIGGER_BOX)
    forwardPointer(root, on.u, on.v, 'move')
    log.length = 0

    const next = uvOf(...SIBLING_BOX)
    forwardPointer(root, next.u, next.v, 'move')

    expect(typesAt('root')).toContain('pointerout')
    expect(typesAt('root')).toContain('pointerover')
  })

  it('mirrors the mouse compatibility twins on every boundary crossing', () => {
    // The browser-caught defect: recharts is mouse-native —
    // React synthesizes its onMouseLeave from native `mouseout` — so a chart
    // tooltip appeared on forwarded moves and then never hid: the departure
    // was speaking pointer events only. A real browser fires the mouse twins
    // for every pointer boundary crossing; so must the forwarder.
    const mouseLog: { type: string; at: string }[] = []
    for (const [el, name] of [
      [trigger, 'trigger'],
      [sibling, 'sibling'],
    ] as const) {
      for (const type of ['mouseover', 'mouseenter', 'mouseout', 'mouseleave'])
        el.addEventListener(type, () => mouseLog.push({ type, at: name }))
    }

    const on = uvOf(...TRIGGER_BOX)
    forwardPointer(root, on.u, on.v, 'move')
    const next = uvOf(...SIBLING_BOX)
    forwardPointer(root, next.u, next.v, 'move')

    const at = (name: string) => mouseLog.filter((l) => l.at === name).map((l) => l.type)
    expect(at('trigger')).toEqual(
      expect.arrayContaining(['mouseover', 'mouseenter', 'mouseout', 'mouseleave']),
    )
    expect(at('sibling')).toEqual(expect.arrayContaining(['mouseover', 'mouseenter']))
  })

})

describe('stacking order (z-index) in the hit test', () => {
  // The geometric walk can only see DOM order — later siblings win. Real
  // paint order is decided by z-index and stacking contexts, which only the
  // browser can resolve: measured — a sonner toast (z 999999999,
  // FIRST child) painted above the dialog overlay (z 50, later sibling), and
  // the walk handed the pointer to the overlay under the visible toast.
  // deepestElementAt must consult document.elementsFromPoint — the browser's
  // own hit test — and only fall back to the walk when the environment
  // cannot answer (no layout, point outside the viewport).

  // The document's own hit test, which happy-dom does not ship. `Partial` is
  // what makes installing and removing it expressible: the real Document
  // declares the method required.
  const hitTest: Partial<Document> = document

  afterEach(() => {
    delete hitTest.elementsFromPoint
  })

  it('prefers the browser paint-order stack over DOM order', () => {
    // toaster first, overlay later — both covering the same point.
    const toast = document.createElement('div')
    const overlay = document.createElement('div')
    root.append(toast, overlay)
    box(toast, 200, 300, 340, 360)
    box(overlay, 0, 0, 360, 460)
    // The browser says the toast paints on top at this point.
    hitTest.elementsFromPoint = () => [
      toast,
      overlay,
      root,
      document.body,
      document.documentElement,
    ]
    expect(deepestElementAt(root, 270, 330)).toBe(toast)
  })

  it('returns null when the browser stack holds nothing of this root', () => {
    // Clear glass: the stack exists (environment can answer) but nothing of
    // ours is hittable at the point — and the walk agrees (no painted box).
    hitTest.elementsFromPoint = () => [
      document.body,
      document.documentElement,
    ]
    expect(deepestElementAt(root, 1, 1)).toBe(null)
  })

  it('falls back to the geometric walk when the environment cannot answer', () => {
    hitTest.elementsFromPoint = () => []
    const on = uvOf(...TRIGGER_BOX)
    expect(deepestElementAt(root, on.x, on.y)).toBe(trigger)
  })
})
