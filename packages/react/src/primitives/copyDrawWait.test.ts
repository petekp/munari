import { expect, it } from 'vitest'
import { createCopyDrawWait, type CopyDrawWait } from './copyDrawWait'

it('keeps a copy that lands while an earlier copy is undrawn behind until a paint of its own is drawn', () => {
  const wait = createCopyDrawWait(() => true)
  wait.follow(true)
  wait.land(3)
  wait.follow(false)
  expect(wait.behind).toBe(true)

  wait.land(6)
  expect(wait.behind).toBe(true)
  expect(wait.drawn(3)).toBe(false)
  expect(wait.behind).toBe(true)

  expect(wait.drawn(6)).toBe(true)
  expect(wait.behind).toBe(false)
})

it('keeps a wait through a landing while it does not count, so the copy is still behind when it counts again', () => {
  const gate = { counts: true }
  const wait = createCopyDrawWait(() => gate.counts)
  wait.follow(true)
  wait.land(3)
  wait.follow(false)
  gate.counts = false
  expect(wait.behind).toBe(false)

  wait.land(6)
  gate.counts = true
  expect(wait.behind).toBe(true)
  expect(wait.drawn(6)).toBe(true)
  expect(wait.behind).toBe(false)
})

it('reports a change only while the scene has the copy', () => {
  const gate = { counts: false }
  const wait = createCopyDrawWait(() => gate.counts)
  wait.follow(true)
  expect(wait.behind).toBe(false)
  gate.counts = true
  expect(wait.behind).toBe(true)
})

type Step = { readonly name: string; readonly apply: (wait: CopyDrawWait, gate: { counts: boolean }) => void }
const STEPS: readonly Step[] = [
  { name: 'behind', apply: (wait) => wait.follow(true) },
  { name: 'shown', apply: (wait) => wait.follow(false) },
  { name: 'land', apply: (wait) => wait.land(4) },
  { name: 'draw 2', apply: (wait) => { wait.drawn(2) } },
  { name: 'draw 4', apply: (wait) => { wait.drawn(4) } },
  { name: 'clear', apply: (wait) => wait.clear() },
  { name: 'leave', apply: (_wait, gate) => { gate.counts = false } },
  { name: 'enter', apply: (_wait, gate) => { gate.counts = true } },
]

function* sequences(length: number): Generator<readonly Step[]> {
  if (length === 0) {
    yield []
    return
  }
  for (const head of sequences(length - 1)) for (const step of STEPS) yield [...head, step]
}

it('never changes whether the copy is behind as a copy lands, so a binding publishes only on a report or a drawn paint', () => {
  const changedAtLanding: string[] = []
  for (const steps of sequences(5)) {
    const gate = { counts: true }
    const wait = createCopyDrawWait(() => gate.counts)
    steps.forEach((step, index) => {
      const before = wait.behind
      step.apply(wait, gate)
      if (step.name === 'land' && wait.behind !== before) changedAtLanding.push(steps.slice(0, index + 1).map(({ name }) => name).join(' → '))
    })
  }
  expect(changedAtLanding).toEqual([])
})
