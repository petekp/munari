import { describe, expect, it } from 'vitest'
import { lettersWith, placeLetter, releasesByLetter } from './plumeLettersLaw'
import { plumeTuning } from './plumeTuning'

describe('which text leaves by letter', () => {
  it.each(['Small particles', 'é ñ Å ß', 'Жизнь', '漢字かな', '한글', '🙂 👩‍👩‍👧', '10:30 (a)'])('takes %s', (value) => {
    expect(releasesByLetter(value, plumeTuning)).toBe(true)
  })

  it.each([['joined Arabic', 'مرحبا'], ['Arabic tatweel alone', 'ـ'], ['Devanagari', 'नमस्ते'], ['trimmed fullwidth marks', '「漢」、']])(
    'refuses %s', (_name, value) => {
      expect(releasesByLetter(value, plumeTuning)).toBe(false)
    })

  it('refuses type that can form ligatures, and words', () => {
    expect(releasesByLetter('office', { ...plumeTuning, letterSpacing: 0 })).toBe(false)
    expect(releasesByLetter('office', { ...plumeTuning, releaseUnit: 'word' })).toBe(false)
  })
})

describe('the sheet of letters', () => {
  const many = (count: number, from = 0x4e00) => Array.from({ length: count }, (_, at) => String.fromCodePoint(from + at))

  it('keeps the same list while it holds every letter', () => {
    const first = lettersWith([], [...'some'], true) ?? []
    expect(lettersWith(first, [...'seem'], true)).toBe(first)
    expect(lettersWith(first, [], true)).toBe(first)
  })

  it('adds a new letter at the end', () => {
    const first = lettersWith([], [...'some'], false) ?? []
    expect(lettersWith(first, [...'so€'], false)).toEqual([...'some', '€'])
  })

  it('settles when the common letters have no room', () => {
    const full = lettersWith([], many(150), true) ?? []
    expect(full).toEqual(many(150))
    expect(lettersWith(full, many(150), true)).toBe(full)
  })

  it('drops letters that left the page before it overflows', () => {
    const full = lettersWith([], many(150), false) ?? []
    expect(lettersWith(full, many(20, 0x5e00), false)).toEqual(many(20, 0x5e00))
  })

  it('gives up on a page with too many different letters', () => {
    expect(lettersWith([], many(400), false)).toBeNull()
  })
})

describe('placing a letter', () => {
  const ink = { top: 8, bottom: 32, left: 1, right: 19 }
  const box = { x: 100, y: 50, width: 20, height: 40, ink }
  const sheet = { width: 400, height: 300 }
  const page = { width: 400, height: 200 }

  it('moves the ink by the exact distance between the two boxes', () => {
    const { shift } = placeLetter(box, sheet, { x: 210.3, y: 80, width: 19.2, height: 40 }, page, 4)
    expect(shift.x).toBeCloseTo(110.3)
    expect(shift.y).toBeCloseTo(80)
  })

  it('leaves out ink above the top of the page box', () => {
    const inside = placeLetter(box, sheet, { x: 100, y: 50, width: 20, height: 40 }, page, 4)
    const scrolled = placeLetter(box, sheet, { x: 100, y: -20, width: 20, height: 40 }, page, 4)
    const gone = placeLetter(box, sheet, { x: 100, y: -90, width: 20, height: 40 }, page, 4)
    expect(inside.rect).not.toBeNull()
    expect(scrolled.rect?.y).toBe(70)
    expect(inside.rect).toEqual({ x: 99, y: 58, width: 22, height: 24 })
    expect(gone.rect).toBeNull()
  })
})
