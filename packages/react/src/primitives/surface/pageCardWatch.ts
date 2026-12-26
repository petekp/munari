// Page card watch — asks for a draw when what a page card paints has changed
// while a glow beside it is on.
//
// The law: a demand canvas at rest draws no frame, and neither the scene nor
// React hears of a card that moves, turns transparent or changes corners on
// the page. While a glow is drawn, one shared watch covers every page card.
// It compares the styles the last read used with the styles now, and asks for a
// draw only when they differ, so a canvas that writes to the page as it draws,
// or an animation that changes no cut, keeps nothing drawing. With no glow
// drawn it holds no observer.
//
// The draw comes before the browser's next paint. A frame later, a card that
// scrolls would show a band of glow as wide as its step.
//
// A box that overflow clips on both sides of one axis keeps surfacePlacement.ts
// sampling every frame, so the watch holds the box that clips it instead and
// reads the clipped one along with it. No event says that an animation changes
// a style, so the styles are compared each frame while one runs on them. A
// stylesheet that a script edits in place raises nothing, and its change shows
// at the canvas's next draw.
//
// Ownership: pageCardCuts.ts adds a watcher per drawn glow and says what each
// read saw; surfacePlacement.ts watches the boxes.

import type { LandingRect } from '@munari/core'
import { pageCardListeners, pageCards } from '../../lib/pageCards'
import { lookOf, type ElementReading, type PaintPass } from './pageCardPaint'
import { watchSurfacePlacement } from './surfacePlacement'

export interface PageCardWatcher {
  /** Draws the glow's canvas before the browser next paints. */
  readonly redraw: () => void
  /** What the glow's last read depended on. */
  readings: ReadonlyMap<Element, ElementReading>
}

const AROUND_PROPERTY = /^(opacity$|overflow)/
const PAINTED_PROPERTY = /^(opacity$|overflow|visibility$|background(Color|Image)$|border\w*Radius$)/
/** What can change a computed style with no attribute changing: an animation, a pseudo-class, a stylesheet that loads. */
const STYLE_EVENTS = [
  'transitionrun', 'animationstart', 'pointerover', 'pointerout', 'pointerdown', 'pointerup', 'pointercancel',
  'focusin', 'focusout', 'input', 'change', 'load',
] as const

const watchers = new Set<PageCardWatcher>()
/** The elements whose boxes are watched, then the clipped ones read along with them. */
let boxes: { readonly held: readonly Element[]; readonly read: readonly Element[]; place: string; readonly stop: () => void } | null = null
let isStale = true
let stopObserving: (() => void) | null = null
let compareFrame: number | null = null

function changed() {
  isStale = true
  for (const { redraw } of watchers) redraw()
}

const readingOf = (element: Node) => {
  if (!(element instanceof Element)) return undefined
  for (const { readings } of watchers) {
    const reading = readings.get(element)
    if (reading) return reading
  }
  return undefined
}

const placeOf = (elements: readonly Element[]) => elements.map((element) => {
  const { left, top, width, height } = element.getBoundingClientRect()
  return [left, top, width, height].join()
}).join(';')

/** Every watched box as it stands, against where the last read found it. */
function comparePlaces() {
  if (boxes && placeOf([...boxes.held, ...boxes.read]) !== boxes.place) changed()
}

function compareLooks() {
  const passes = new Set([...watchers].map(({ readings }) => readings))
  const differs = [...passes].some((readings) => [...readings.values()].some((reading) => lookOf(reading) !== reading.look))
  if (differs) changed()
}

function lookAnimates(): boolean {
  return document.getAnimations().some(({ effect, playState, timeline }) => {
    if (playState !== 'running' || timeline !== document.timeline) return false
    if (!(effect instanceof KeyframeEffect) || !effect.target || effect.pseudoElement) return false
    const reading = readingOf(effect.target)
    if (!reading) return false
    const counts = reading.isPainted ? PAINTED_PROPERTY : AROUND_PROPERTY
    return effect.getKeyframes().some((keyframe) => Object.keys(keyframe).some((property) => counts.test(property)))
  })
}

/** Compares in the next animation frame, and in each one after it while an animation runs. */
function compareSoon() {
  compareFrame ??= requestAnimationFrame(() => {
    compareFrame = null
    if (lookAnimates()) compareSoon()
    compareLooks()
  })
}

const isStylesheet = (node: Node) => node instanceof HTMLStyleElement || node instanceof HTMLLinkElement

function observe(): () => void {
  const mutations = new MutationObserver((records) => {
    const isRebuilt = records.some(({ type, target }) => type === 'childList' && readingOf(target)?.descended)
    if (isRebuilt) return changed()
    const mayRestyle = records.some(({ type, target, addedNodes, removedNodes }) =>
      type === 'attributes' ? readingOf(target) : [...addedNodes, ...removedNodes].some(isStylesheet))
    if (!mayRestyle) return
    compareLooks()
    // A script that moves a card in its own frame callback may run after surfacePlacement.ts has sampled that frame.
    comparePlaces()
  })
  mutations.observe(document, { subtree: true, childList: true, attributes: true })
  const colorScheme = matchMedia('(prefers-color-scheme: dark)')
  for (const event of STYLE_EVENTS) document.addEventListener(event, compareSoon, { capture: true, passive: true })
  window.addEventListener('resize', compareSoon)
  colorScheme.addEventListener('change', compareSoon)
  pageCardListeners.add(changed)
  return () => {
    mutations.disconnect()
    for (const event of STYLE_EVENTS) document.removeEventListener(event, compareSoon, { capture: true })
    window.removeEventListener('resize', compareSoon)
    colorScheme.removeEventListener('change', compareSoon)
    pageCardListeners.delete(changed)
  }
}

export function addPageCardWatcher(watcher: PageCardWatcher): () => void {
  watchers.add(watcher)
  stopObserving ??= observe()
  // An animation that began before the glow raises no event.
  compareSoon()
  return () => {
    watchers.delete(watcher)
    if (watchers.size > 0) return
    stopObserving?.()
    stopObserving = null
    boxes?.stop()
    boxes = null
    isStale = true
    if (compareFrame !== null) cancelAnimationFrame(compareFrame)
    compareFrame = null
  }
}

const clippedAcross = (box: LandingRect, clip: LandingRect) =>
  (clip.left > box.left && clip.right < box.right) || (clip.top > box.top && clip.bottom < box.bottom)
const sameElements = (a: readonly Element[], b: readonly Element[]) => a.length === b.length && a.every((element, i) => element === b[i])

/** The element itself, or the nearest one around it that no overflow clips across. */
function holdableFor(element: Element, pass: PaintPass): Element {
  const { around } = pass.read(element)
  return around.by && clippedAcross(element.getBoundingClientRect(), around.rect) ? holdableFor(around.by, pass) : element
}

/** Points the box watch at what every page card paints, when that may have changed since the last call. */
export function followPageCardBoxes(pass: PaintPass): void {
  if (!isStale || watchers.size === 0) return
  isStale = false
  const held = new Set<Element>()
  const read = new Set<Element>()
  for (const { element: card } of pageCards) {
    const painted = pass.paintedBy(card).map(({ element }) => element)
    for (const element of painted.length > 0 ? painted : [card]) {
      const holdable = holdableFor(element, pass)
      held.add(holdable)
      if (holdable !== element) read.add(element)
    }
  }
  const next = { held: [...held], read: [...read] }
  const place = placeOf([...next.held, ...next.read])
  if (boxes && sameElements(boxes.held, next.held) && sameElements(boxes.read, next.read)) {
    boxes.place = place
    return
  }
  boxes?.stop()
  const stop = watchSurfacePlacement(next.held.map((element) => () => element), comparePlaces, () => placeOf(next.read))
  boxes = { ...next, place, stop }
}
