// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MOST_PIECES } from './liquidCalendarField'
import { Hands } from './liquidCalendarHands'
import { RoomsScene } from './liquidCalendarScene'
import { planOf } from './liquidCalendarView'

const wide = planOf(1440, 900)
const narrow = planOf(402, 700)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function open() {
  const scene = new RoomsScene(wide, () => {})
  const named = (title: string) => {
    const piece = scene.pieces.find((item) => item.title === title)
    if (!piece) throw new Error(`No meeting is called ${title}`)
    return piece
  }
  return { scene, named }
}

describe('a plan that nothing draws', () => {
  it('lays a moved meeting and the ones it pushes where they belong', () => {
    const { scene, named } = open()
    for (let i = 0; i < 16; i++) scene.step(named('Client visit'), 0, 1, false)
    vi.advanceTimersByTime(50)
    for (const title of ['Client visit', 'Chess']) expect(named(title).block.box).toEqual(scene.boxOf(named(title)))
    expect(scene.placeOf(named('Client visit')).top).toBe(6)
  })

  it('gives a new meeting its whole size', () => {
    const { scene } = open()
    const made = scene.make({ x: wide.left + 10, y: wide.top + wide.hour / 2 })
    vi.advanceTimersByTime(50)
    expect(made?.block.box).toEqual(made && scene.boxOf(made))
  })

  it('keeps a carried meeting under the finger', () => {
    const { scene, named } = open()
    const piece = named('Pricing')
    const before = piece.block.box
    const finger = { x: before.left + 40, y: before.top + 40 }
    scene.take(piece, { fingers: [], before: scene.placeOf(piece), isNew: false }, [{ finger, edges: ['left', 'right', 'top', 'bottom'] }])
    piece.block.move({ x: finger.x, y: finger.y + 30 })
    scene.wake()
    vi.advanceTimersByTime(50)
    expect(piece.block.box.top).toBeCloseTo(before.top + 30)
    expect(piece.block.held).toBe(true)
  })
})

describe('a meeting pulled hard by its end', () => {
  const pull = (title: string, byHours: number, frames: number, quarters = 0) => {
    const { scene, named } = open()
    const piece = named(title)
    for (let i = 0; i < quarters; i++) scene.step(piece, 0, 1, false)
    vi.advanceTimersByTime(50)
    const { left, right, bottom } = piece.block.box
    const finger = { x: (left + right) / 2, y: bottom - 4 }
    const hold = { fingers: [], before: scene.placeOf(piece), isNew: false }
    scene.take(piece, hold, [{ finger, edges: ['bottom'] }])
    const during: number[] = []
    const to = (share: number) => piece.block.move({ x: finger.x, y: finger.y + byHours * wide.hour * share })
    for (let i = 1; i <= frames; i++) {
      to(i / frames)
      scene.wake()
      vi.advanceTimersByTime(20)
      during.push(...scene.pieces.filter((other) => other !== piece && other.wish.left === piece.wish.left).map((other) => scene.placeOf(other).top))
    }
    to(1)
    scene.letGo(piece, hold, { isReleased: true })
    vi.advanceTimersByTime(50)
    return { scene, named, piece, during }
  }

  it.each([20, 1, 0])('leaves the next one half an hour at the end of the day, pulled in %i frames', (frames) => {
    const { scene, named, piece, during } = pull('Client visit', 6.5, frames)
    expect(scene.placeOf(piece)).toMatchObject({ top: 2, bottom: 8.5 })
    expect(scene.placeOf(named('Chess'))).toMatchObject({ top: 8.5, bottom: 9 })
    for (const top of during) expect(top).toBeGreaterThanOrEqual(7)
  })

  it('keeps the next one below when its own middle ends up lower, and after another touch', () => {
    const { scene, named, piece } = pull('Workshop', 6, 20, 3)
    expect(scene.placeOf(named('Lunch talk'))).toMatchObject({ top: 8.5, bottom: 9 })
    const hold = { fingers: [], before: scene.placeOf(piece), isNew: false }
    scene.take(piece, hold, [{ finger: { x: piece.block.box.left + 40, y: piece.block.box.top + 90 }, edges: ['left', 'right', 'top', 'bottom'] }])
    vi.advanceTimersByTime(50)
    expect(scene.placeOf(named('Lunch talk')).top).toBe(8.5)
    scene.letGo(piece, hold, { isReleased: true })
    expect(scene.placeOf(named('Lunch talk')).top).toBe(8.5)
  })

  it('does the same by keys', () => {
    const { scene, named } = open()
    for (let i = 0; i < 3; i++) scene.step(named('Workshop'), 0, 1, false)
    for (let i = 0; i < 30; i++) scene.step(named('Workshop'), 0, 1, true)
    expect(scene.placeOf(named('Workshop')).bottom).toBe(8.5)
    expect(scene.placeOf(named('Lunch talk')).top).toBe(8.5)
  })

  it.each(['by key', 'by release'])('keeps the next one below when it is sent %s to a room without a place for it', (way) => {
    const { scene, named } = pull('Workshop', 6, 20, 3)
    const full = named('Lea, Tom')
    for (let i = 0; i < 16; i++) scene.step(full, 0, -1, false)
    for (let i = 0; i < 28; i++) scene.step(full, 0, 1, true)
    for (let half = 17; half > 0; half--) expect(scene.cut(full, wide.top + (half / 2) * wide.hour)).toBe(true)
    vi.advanceTimersByTime(50)
    const sent = named('Lunch talk')
    const before = scene.placeOf(sent)
    expect(before).toMatchObject({ left: 4, top: 8.5, bottom: 9 })
    if (way === 'by key') scene.step(sent, 1, 0, false)
    else {
      const { left, top } = sent.block.box
      const finger = { x: left + 40, y: top + 12 }
      const hold = { fingers: [], before, isNew: false }
      scene.take(sent, hold, [{ finger, edges: ['left', 'right', 'top', 'bottom'] }])
      sent.block.move({ x: finger.x + wide.column, y: finger.y })
      scene.wake()
      vi.advanceTimersByTime(50)
      scene.letGo(sent, hold, { isReleased: true })
    }
    expect(scene.placeOf(sent)).toEqual(before)
    scene.step(named('Chess'), 0, -1, false)
    expect(scene.placeOf(sent)).toEqual(before)
  })

  it('lets the next one pass once the pulled one is carried down', () => {
    const { scene, named, piece } = pull('Workshop', 6, 20, 3)
    for (let i = 0; i < 2; i++) scene.step(piece, 0, 1, false)
    expect(scene.placeOf(piece)).toMatchObject({ top: 1.75, bottom: 9 })
    expect(scene.placeOf(named('Lunch talk')).bottom).toBeLessThanOrEqual(1.75)
  })
})

describe('the most meetings a plan holds', () => {
  it('counts the ones in rooms that a narrow page leaves out', () => {
    const { scene } = open()
    while (scene.pieces.length < MOST_PIECES) expect(scene.make()).not.toBeNull()
    scene.resize(narrow)
    expect(scene.make()).toBeNull()
    for (const piece of [...scene.pieces]) scene.cut(piece)
    scene.resize(wide)
    expect(scene.pieces).toHaveLength(MOST_PIECES)
  })
})

describe('Escape', () => {
  it('calls off the press that makes a meeting, with the focus on no meeting', () => {
    const { scene } = open()
    const hands = new Hands(scene)
    const ground = document.createElement('div')
    document.body.append(ground)
    const stop = hands.watch(ground)
    const count = scene.pieces.length
    hands.pressGround(new PointerEvent('pointerdown', { pointerId: 1, clientX: wide.left + 10, clientY: wide.top + 20, buttons: 1 }), ground)
    vi.advanceTimersByTime(300)
    expect(scene.pieces).toHaveLength(count + 1)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    vi.advanceTimersByTime(50)
    expect(scene.pieces).toHaveLength(count)
    stop()
  })
})
