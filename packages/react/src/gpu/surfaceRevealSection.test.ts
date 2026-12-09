// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { asGpu } from './gpuTestDoubles'
import type { GpuDrawItem } from './gpuGeometry'
import { getOrCreateGpuHost, hostInternals } from './host'
import type { SectionDrawItems } from './surfaceRevealContext'
import { createRevealSection, type RevealSectionHandle } from './surfaceRevealSection'

const host = getOrCreateGpuHost('reveal-section-test')
const draw = (colorWrite = true) => asGpu<GpuDrawItem>({ colorWrite })

function content(items: SectionDrawItems, replaced: () => RevealSectionHandle | null = () => null) {
  const opened: string[] = []
  const section = createRevealSection(() => opened.push('open'), host, replaced)
  const member = section.member(host)
  if (!member) throw new Error('The section refused a member on its own host')
  member.attach(null)
  const shadow = draw()
  const card = draw()
  const start = items.length
  items.push(shadow, card)
  member.collect(items, start, card)
  return { section, member, shadow, card, opened }
}

function admitAll(items: SectionDrawItems, prepare = () => true) {
  const withheld = new Set<GpuDrawItem>()
  const admitted = [...(items.sections ?? [])].filter(s => s.admit(items, prepare, withheld))
  return { admitted, withheld }
}

describe('createRevealSection', () => {
  it('withholds every draw of a waiting section whose card cannot be prepared', () => {
    const items: SectionDrawItems = []
    const next = content(items)
    const { admitted, withheld } = admitAll(items, () => false)
    expect(admitted).toEqual([])
    expect(withheld).toEqual(new Set([next.shadow, next.card]))
  })

  it('admits a section whose cards are prepared and draws all of it', () => {
    const items: SectionDrawItems = []
    content(items)
    const { admitted, withheld } = admitAll(items)
    expect(admitted).toHaveLength(1)
    expect(withheld.size).toBe(0)
  })

  it('withholds the replaced section from the submission that admits its replacement', () => {
    const items: SectionDrawItems = []
    const previous = content(items)
    previous.section.open()
    const next = content(items, () => previous.section)
    const { admitted, withheld } = admitAll(items)
    expect(admitted).toHaveLength(1)
    expect(withheld).toEqual(new Set([previous.shadow, previous.card]))
    expect(withheld.has(next.card)).toBe(false)
  })

  it('keeps drawing the replaced section while its replacement waits', () => {
    const items: SectionDrawItems = []
    const previous = content(items)
    previous.section.open()
    const next = content(items, () => previous.section)
    const { withheld } = admitAll(items, () => false)
    expect(withheld).toEqual(new Set([next.shadow, next.card]))
  })

  it('withholds a retired section until its members unmount', () => {
    const items: SectionDrawItems = []
    const previous = content(items)
    previous.section.open()
    previous.section.retire()
    expect(admitAll(items).withheld).toEqual(new Set([previous.shadow, previous.card]))
  })

  it('offers a released section with no draws of its own to the next submission, which withholds what it replaces', () => {
    const items: SectionDrawItems = []
    const previous = content(items)
    previous.section.open()
    const opened: string[] = []
    const next = createRevealSection(() => opened.push('open'), host, () => previous.section)
    next.release()
    const reveals = hostInternals.get(host)?.reveals
    if (!reveals) throw new Error('The host has no reveal registry')
    items.sections = new Set(reveals)
    const { admitted, withheld } = admitAll(items)
    expect(admitted).toHaveLength(1)
    expect(withheld).toEqual(new Set([previous.shadow, previous.card]))
    for (const section of admitted) section.open()
    expect(opened).toEqual(['open'])
    expect(reveals.size).toBe(0)
  })

  it('takes a cancelled release back from the host', () => {
    const next = createRevealSection(() => undefined, host)
    next.release()
    next.cancel()
    expect(hostInternals.get(host)?.reveals.size).toBe(0)
  })

  it('opens once and leaves later submissions alone', () => {
    const items: SectionDrawItems = []
    const next = content(items)
    next.section.open()
    next.section.open()
    expect(next.opened).toEqual(['open'])
    expect(admitAll(items)).toEqual({ admitted: [], withheld: new Set() })
    const nextFrame: SectionDrawItems = [next.card]
    next.member.collect(nextFrame, 0, next.card)
    expect(nextFrame.sections).toBeUndefined()
  })
})
