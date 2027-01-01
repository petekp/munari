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
    scene.take(piece, { sides: new Map(), passes: true, fingers: [], before: scene.placeOf(piece), isNew: false }, [{ finger, edges: ['left', 'right', 'top', 'bottom'] }])
    piece.block.move({ x: finger.x, y: finger.y + 30 })
    scene.wake()
    vi.advanceTimersByTime(50)
    expect(piece.block.box.top).toBeCloseTo(before.top + 30)
    expect(piece.block.held).toBe(true)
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
