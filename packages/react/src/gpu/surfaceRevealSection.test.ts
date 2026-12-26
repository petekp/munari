// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { asGpu } from './gpuTestDoubles'
import type { GpuDrawItem, GpuMaterial } from './gpuDrawTypes'
import { getOrCreateGpuHost, hostInternals } from './host'
import { admitDraws, type DrawBindings, type FrameDrawItems } from './webgpuDraws'
import { createRevealSection, type RevealSectionHandle } from './surfaceRevealSection'
import { recordPageHolds } from './surfaceLanding'
import type { SurfaceStatus } from '../primitives/surface/surfaceStatus'

const host = getOrCreateGpuHost('reveal-section-test')
const draw = (colorWrite = true) => asGpu<GpuDrawItem>({ colorWrite, modelWorld: new Float32Array(16), material: asGpu<GpuMaterial>({ needsBackdrop: false }) })

function content(items: FrameDrawItems, replaced: () => RevealSectionHandle | null = () => null) {
  const opened: string[] = []
  const section = createRevealSection(() => opened.push('open'), host, replaced)
  const member = section.member(host)
  if (!member) throw new Error('The section refused a member on its own host')
  member.attach(null)
  const shadow = draw()
  const card = draw()
  const start = items.length
  items.push(shadow, card)
  const deciding = member.collect(items, start, card)
  return { section, member, shadow, card, opened, deciding }
}

function submit(items: FrameDrawItems, prepare = () => true) {
  const { withheld, submitted } = admitDraws(items, false, () => (prepare() ? asGpu<DrawBindings>({}) : null), 0)
  submitted()
  return withheld
}

describe('createRevealSection', () => {
  it('withholds every draw of a waiting section whose card cannot be prepared', () => {
    const items: FrameDrawItems = []
    const next = content(items)
    expect(submit(items, () => false)).toEqual(new Set([next.shadow, next.card]))
    expect(next.opened).toEqual([])
  })

  it('admits a section whose cards are prepared and draws all of it', () => {
    const items: FrameDrawItems = []
    const next = content(items)
    expect(submit(items).size).toBe(0)
    expect(next.opened).toEqual(['open'])
  })

  it('binds each draw of a ready member once when the landing law also weighs it', () => {
    const items: FrameDrawItems = []
    const next = content(items)
    const box = { left: 0, top: 0, right: 100, bottom: 100 }
    items.landings = [{ kind: 'drawn', start: 0, end: 2, card: 1, cover: box, pageBox: box, wait: { since: null, held: false, changed() {}, clear() {} }, section: next.deciding }]
    const binds = new Map<GpuDrawItem, number>()
    admitDraws(items, false, (item) => {
      binds.set(item, (binds.get(item) ?? 0) + 1)
      return asGpu<DrawBindings>({})
    }, 0).submitted()
    expect(binds.get(next.card)).toBe(1)
    expect(next.opened).toEqual(['open'])
  })

  it('keeps a ready section closed while a member would cover the page copy of a Surface lifting above it', () => {
    const items: FrameDrawItems = []
    const next = content(items)
    const box = { left: 0, top: 0, right: 100, bottom: 100 }
    items.landings = [
      { kind: 'drawn', start: 0, end: 2, card: 1, cover: box, pageBox: box, wait: { since: null, held: false, changed() {}, clear() {} }, section: next.deciding },
      { kind: 'page', pageBox: box, section: undefined },
    ]
    expect(submit(items)).toEqual(new Set([next.shadow, next.card]))
    expect(next.opened).toEqual([])
    items.landings = items.landings.slice(0, 1)
    expect(submit(items).size).toBe(0)
    expect(next.opened).toEqual(['open'])
  })

  it('opens a ready section whose member outside what it waits for cannot land yet', () => {
    const items: FrameDrawItems = []
    const next = content(items)
    const outside = next.section.member(host)
    if (!outside) throw new Error('The section refused a member on its own host')
    outside.attach(null)
    outside.status(asGpu<SurfaceStatus>({ requestedInScene: true, presentation: 'scene', waitingFor: null }))
    const warming = draw(false)
    items.push(warming)
    const outsideSection = outside.collect(items, 2, warming)
    const box = { left: 0, top: 0, right: 100, bottom: 100 }
    const apart = { left: 200, top: 0, right: 300, bottom: 100 }
    items.landings = [
      { kind: 'drawn', start: 0, end: 2, card: 1, cover: box, pageBox: box, wait: { since: null, held: false, changed() {}, clear() {} }, section: next.deciding },
      { kind: 'drawn', start: 2, end: 3, card: 2, cover: apart, pageBox: apart, wait: { since: null, held: false, changed() {}, clear() {} }, section: outsideSection },
    ]
    expect(submit(items).has(next.card)).toBe(false)
    expect(next.opened).toEqual(['open'])
  })

  it('holds a Surface below a closed section member that would cover the member\'s page copy', () => {
    const items: FrameDrawItems = []
    const below = draw()
    items.push(below)
    const next = content(items)
    const box = { left: 0, top: 0, right: 100, bottom: 100 }
    items.landings = [
      { kind: 'drawn', start: 0, end: 1, card: 0, cover: box, pageBox: { left: 200, top: 0, right: 300, bottom: 100 }, wait: { since: null, held: false, changed() {}, clear() {} }, section: undefined },
      { kind: 'drawn', start: 1, end: 3, card: 2, cover: box, pageBox: box, wait: { since: null, held: false, changed() {}, clear() {} }, section: next.deciding },
      { kind: 'page', pageBox: box, section: undefined },
    ]
    expect(submit(items)).toEqual(new Set([below, next.shadow, next.card]))
    expect(next.opened).toEqual([])
  })

  it('opens a released section over a Surface lifting above it and leaves its member on the page', () => {
    const items: FrameDrawItems = []
    const next = content(items)
    next.section.release()
    const box = { left: 0, top: 0, right: 100, bottom: 100 }
    items.landings = [
      { kind: 'drawn', start: 0, end: 2, card: 1, cover: box, pageBox: box, wait: { since: null, held: false, changed() {}, clear() {} }, section: next.deciding },
      { kind: 'page', pageBox: box, section: undefined },
    ]
    expect(submit(items)).toEqual(new Set([next.shadow, next.card]))
    expect(next.opened).toEqual(['open'])
  })

  it('holds a Surface below a released section\'s preparing member on the submission that opens the section', () => {
    Object.assign(host.viewport, { left: 0, top: 0, width: 800, height: 600 })
    const items: FrameDrawItems = []
    const below = draw()
    items.push(below)
    const opened: string[] = []
    const section = createRevealSection(() => opened.push('open'), host)
    const member = section.member(host)
    if (!member) throw new Error('The section refused a member on its own host')
    member.attach(null)
    section.release()
    const reveals = hostInternals.get(host)?.reveals
    if (!reveals) throw new Error('The host has no reveal registry')
    items.sections = new Set(reveals)
    const box = { left: 0, top: 0, right: 100, bottom: 100 }
    items.landings = [{ kind: 'drawn', start: 0, end: 1, card: 0, cover: box, pageBox: { left: 200, top: 0, right: 300, bottom: 100 }, wait: { since: null, held: false, changed() {}, clear() {} }, section: undefined }]
    recordPageHolds(items, [{ rect: new DOMRect(0, 0, 100, 100), section: member.deciding() }], host.viewport)
    expect(submit(items)).toEqual(new Set([below]))
    expect(opened).toEqual(['open'])
  })

  it('withholds the replaced section from the submission that admits its replacement', () => {
    const items: FrameDrawItems = []
    const previous = content(items)
    previous.section.open()
    const next = content(items, () => previous.section)
    expect(submit(items)).toEqual(new Set([previous.shadow, previous.card]))
    expect(next.opened).toEqual(['open'])
  })

  it('keeps drawing the replaced section while its replacement waits', () => {
    const items: FrameDrawItems = []
    const previous = content(items)
    previous.section.open()
    const next = content(items, () => previous.section)
    expect(submit(items, () => false)).toEqual(new Set([next.shadow, next.card]))
  })

  it('withholds a retired section until its members unmount', () => {
    const items: FrameDrawItems = []
    const previous = content(items)
    previous.section.open()
    previous.section.retire()
    expect(submit(items)).toEqual(new Set([previous.shadow, previous.card]))
  })

  it('offers a released section with no draws of its own to the next submission, which withholds what it replaces', () => {
    const items: FrameDrawItems = []
    const previous = content(items)
    previous.section.open()
    const opened: string[] = []
    const next = createRevealSection(() => opened.push('open'), host, () => previous.section)
    next.release()
    const reveals = hostInternals.get(host)?.reveals
    if (!reveals) throw new Error('The host has no reveal registry')
    items.sections = new Set(reveals)
    expect(submit(items)).toEqual(new Set([previous.shadow, previous.card]))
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
    const items: FrameDrawItems = []
    const next = content(items)
    next.section.open()
    next.section.open()
    expect(next.opened).toEqual(['open'])
    expect(submit(items)).toEqual(new Set())
    const nextFrame: FrameDrawItems = [next.card]
    next.member.collect(nextFrame, 0, next.card)
    expect(nextFrame.sections).toBeUndefined()
  })
})
