// Plume ledger tests — the exact text that keeps its clocks.
//
// The law: editing one unit cannot disturb another unit's identity. That is
// the quiet error that turns a delayed word effect into a page-wide restart.
//
// The regression budget, 2026-08-31: append, middle edit, duplicate words,
// rearm, phase boundaries, and character mode — grapheme
// clusters, identity through a middle insertion, and one clock per letter.
// 2026-12-15: a typed letter beside an identical one, bounded by the caret,
// and a letter typed over an evaporated selection, bounded by where the
// selection started.
// Ownership: this suite pins pure scene behavior; browser evidence must
// still judge typography and air.

import { describe, expect, it } from 'vitest'
import {
  OPEN_HOLD,
  armOpenUnits,
  nextTimelineBoundary,
  rearmUnits,
  reconcileUnits,
  splitUnits,
  unitPhase,
} from './plumeLaw'

describe('plume word identity', () => {
  it('retains exact words and refreshes only the word being edited', () => {
    const first = reconcileUnits([], 'one quiet thought', 'word', 100, 900, 0)
    const second = reconcileUnits(first.units, 'one quieter thought', 'word', 500, 900, first.nextId)
    expect(second.units[0]?.id).toBe(first.units[0]?.id)
    expect(second.units[2]?.id).toBe(first.units[2]?.id)
    expect(first.units.map((unit) => unit.id)).not.toContain(second.units[1]?.id)
    expect(second.units.map((unit) => unit.releaseAt)).toEqual([1000, 1400, 1000])
  })

  it('keeps duplicate words in stable order around an insertion', () => {
    const first = reconcileUnits([], 'air air', 'word', 0, 1000, 0)
    const second = reconcileUnits(first.units, 'soft air air', 'word', 20, 1000, first.nextId)
    expect(second.units.slice(1).map((unit) => unit.id)).toEqual(
      first.units.map((unit) => unit.id),
    )
  })

  it('retains whitespace offsets and reconstructs the source exactly', () => {
    const value = '  one\n two\tthree  '
    const units = splitUnits(value, 'word')
    expect(units.map((unit) => [unit.text, unit.start, unit.end])).toEqual([
      ['one', 2, 5],
      ['two', 7, 10],
      ['three', 11, 16],
    ])
  })

  it('rearms identity and exposes only real DOM phase boundaries', () => {
    const first = reconcileUnits([], 'weather', 'word', 0, 100, 0)
    const armed = rearmUnits(first.units, 500, 100)
    const unit = armed[0]
    expect(unit?.id).toBe(first.units[0]?.id)
    if (!unit) throw new Error('expected one unit')
    expect(unitPhase(unit, 599, 300)).toBe('held')
    expect(unitPhase(unit, 600, 300)).toBe('pluming')
    expect(unitPhase(unit, 900, 300)).toBe('gone')
    expect(nextTimelineBoundary(armed, 550, 300)).toBe(600)
    expect(nextTimelineBoundary(armed, 700, 300)).toBe(900)
  })
})

describe('plume character identity', () => {
  it('splits on grapheme clusters and drops whitespace between them', () => {
    // A letter and its combining acute are two code units and one mark.
    const units = splitUnits('á b', 'character')
    expect(units.map((unit) => [unit.text, unit.start, unit.end])).toEqual([
      ['á', 0, 2],
      ['b', 3, 4],
    ])
  })

  it('treats an emoji with a modifier as one releasable mark', () => {
    // A waving hand plus a skin-tone modifier is four UTF-16 code units and
    // one thing a reader sees; splitting it would release half a glyph.
    const units = splitUnits('\u{1F44B}\u{1F3FD}', 'character')
    expect(units).toHaveLength(1)
    expect(units[0]?.end).toBe(4)
  })

  it('gives every typed character its own clock in typing order', () => {
    let ledger = reconcileUnits([], '', 'character', 0, 500, 0)
    for (let typed = 1; typed <= 3; typed++) {
      ledger = reconcileUnits(
        ledger.units,
        'ink'.slice(0, typed),
        'character',
        typed * 300,
        500,
        ledger.nextId,
      )
    }
    expect(ledger.units.map((unit) => unit.text)).toEqual(['i', 'n', 'k'])
    expect(ledger.units.map((unit) => unit.releaseAt)).toEqual([800, 1100, 1400])
  })

  it('keeps each character clock through an insertion in the middle', () => {
    const first = reconcileUnits([], 'air', 'character', 0, 500, 0)
    const spaced = reconcileUnits(first.units, 'a i r', 'character', 900, 500, first.nextId)
    expect(spaced.units.map((unit) => unit.id)).toEqual(first.units.map((unit) => unit.id))
    expect(spaced.units.map((unit) => unit.releaseAt)).toEqual([500, 500, 500])
    const inserted = reconcileUnits(spaced.units, 'ahir', 'character', 1200, 500, spaced.nextId)
    expect(inserted.units.map((unit) => unit.text)).toEqual(['a', 'h', 'i', 'r'])
    expect(inserted.units.map((unit) => unit.releaseAt)).toEqual([500, 1700, 500, 500])
  })

  it('gives a typed letter its own clock when it matches the letter after the caret', () => {
    const first = reconcileUnits([], 'time', 'character', 0, 500, 0)
    const typed = reconcileUnits(first.units, 'timee', 'character', 9000, 500, first.nextId,
      { before: 'time', start: 3, end: 4 })
    expect(typed.units.map((unit) => unit.releaseAt)).toEqual([500, 500, 500, 9500, 500])
    expect(typed.units[4]?.id).toBe(first.units[3]?.id)
  })

  it('keeps clocks outside a replaced selection', () => {
    const first = reconcileUnits([], 'a quiet air', 'word', 0, 500, 0)
    const replaced = reconcileUnits(first.units, 'a still quiet air', 'word', 700, 500, first.nextId,
      { before: 'a quiet air', start: 2, end: 8 })
    expect(replaced.units.map((unit) => unit.text)).toEqual(['a', 'still', 'quiet', 'air'])
    expect(replaced.units.map((unit) => unit.releaseAt)).toEqual([500, 1200, 500, 500])
  })

  it('holds composed letters until the composition ends, then gives them a full hold', () => {
    const first = reconcileUnits([], 'a', 'character', 0, 500, 0)
    const composed = reconcileUnits(first.units, 'ak', 'character', 100, OPEN_HOLD, first.nextId,
      { before: 'a', start: 1, end: 2 })
    const committed = reconcileUnits(composed.units, 'aか', 'character', 9000, OPEN_HOLD, composed.nextId,
      { before: 'ak', start: 1, end: 2 })
    expect(committed.units.map((unit) => unit.releaseAt)).toEqual([500, OPEN_HOLD])
    expect(nextTimelineBoundary(committed.units.slice(1), 9000, 700)).toBeNull()
    expect(armOpenUnits(committed.units, 9100, 500).map((unit) => unit.releaseAt)).toEqual([500, 9600])
    expect(rearmUnits(committed.units, 9050, 500).map((unit) => unit.releaseAt)).toEqual([9550, OPEN_HOLD])
  })

  it('writes every letter of a composition, past a candidate caret inside it', () => {
    const first = reconcileUnits([], 'Some', 'character', 0, 500, 0)
    const composed = reconcileUnits(first.units, 'Xome', 'character', 9000, OPEN_HOLD, first.nextId,
      { before: 'Some', start: 0, end: 4 })
    expect(composed.units.map((unit) => unit.releaseAt)).toEqual([OPEN_HOLD, OPEN_HOLD, OPEN_HOLD, OPEN_HOLD])
  })

  it('gives a letter typed over an evaporated selection a fresh clock', () => {
    const first = reconcileUnits([], 'Hello', 'character', 0, 500, 0)
    const typed = reconcileUnits(first.units, 'e', 'character', 20_000, 500, first.nextId,
      { before: 'Hello', start: 0, end: 1 })
    expect(typed.units.map((unit) => unit.releaseAt)).toEqual([20_500])
    expect(first.units.map((unit) => unit.id)).not.toContain(typed.units[0]?.id)
  })

  it('gives a letter typed over a selection a fresh clock when it matches the selection start', () => {
    const first = reconcileUnits([], 'time', 'character', 0, 500, 0)
    const typed = reconcileUnits(first.units, 't', 'character', 20_000, 500, first.nextId,
      { before: 'time', start: 0, end: 1 })
    expect(typed.units.map((unit) => unit.releaseAt)).toEqual([20_500])
  })

  it('keeps the clocks before a deleted letter', () => {
    const first = reconcileUnits([], 'aab', 'character', 0, 500, 0)
    const deleted = reconcileUnits(first.units, 'ab', 'character', 900, 500, first.nextId,
      { before: 'aab', start: 2, end: 1 })
    expect(deleted.units.map((unit) => unit.id)).toEqual([first.units[0]?.id, first.units[2]?.id])
  })
})
