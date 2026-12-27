import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { savedCases } from './savedCases.mjs'

let root = ''
beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'saved-cases-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

const conditions = { tree: 'a1', base: 'b2', loads: 4 }
const measured = { measuredAt: '2026-12-27T15:00:00.000Z', pictureLevels: 0, loads: [[{ base: { ms: 10, passes: 1 } }]] }

it('gives a later run under the same conditions the finished case, and no other', () => {
  savedCases(root, conditions).save('/gpu flat', measured)
  const later = savedCases(root, { ...conditions })
  expect(later.read('/gpu flat')).toEqual(measured)
  expect(later.read('three.js flat')).toBeNull()
})

it.each([{ tree: 'a2' }, { base: 'b3' }, { loads: 5 }])('starts from nothing under %o', (changed) => {
  savedCases(root, conditions).save('/gpu flat', measured)
  expect(savedCases(root, { ...conditions, ...changed }).read('/gpu flat')).toBeNull()
})
