// Animation reach — how far a Surface chain's shadows and outlines reach over
// the animations and transitions running on them, so a pad sized from it
// holds the ink through the whole motion (decisions.md #97).
//
// The law: the reach covers every value a running animation will give the
// chain's box-shadow or outline, not only its keyframes. Three kinds of motion
// pass the keyframes. An easing that overshoots, such as
// cubic-bezier(0.3, 1.8, 0.6, 1) or a linear() spring, carries the value past
// the last keyframe; Chrome 159 keeps a transition's easing on its effect and
// an animation's on each keyframe. A shadow that reads a custom property,
// such as `var(--room)`, has no box-shadow keyframes at all: the transition
// is on the `--room` of whichever element declares it, often an ancestor.
// And a transition reversed partway restarts from its current value, so its
// keyframes shrink while the motion still runs; `measureSurfaceChrome` holds
// the outset while `moving` is true. A pad cut from the current value moved
// on every captured frame, and each move held the paint: a live native card
// showed every third page frame (probe:gpu-pad-transitions, m2, 2026-12-13).
//
// Keyframes that hold the values are read: their layers are interpolated at
// the easings' extreme weights, where the reach, convex in the weight, is
// largest. Keyframes of a custom property hold no shadow, so the chain's
// computed style is sampled where the property's value turns, once per
// animation. A probe animation of the chain's own plays the keyframes; a CSS
// transition outranks it, so a transition on a chain element is sought
// instead and its start time put back. Seeking a transition on <body> took
// 8.8 ms for three reads on a page of 3,000 rows, the probe 0.05 ms (m2,
// 2026-12-13).
//
// surfaceChrome.ts owns the chain and what its outset is; this module owns
// the animations' share of it.

import { parseBoxShadow, shadowReach, type SurfaceShadowLayer } from './boxShadow'
import { easingRange } from './easingRange'

/** One element of a Surface root's same-size chain, with its computed style. */
export interface ChainElement {
  el: HTMLElement
  style: CSSStyleDeclaration
}

/** How far the chain's animations carry its ink past the box, and whether a finite one is moving it now. */
export interface ChainAnimationReach {
  reach: number
  moving: boolean
}

/** The farthest an element's ink reaches: its shadow, and its outline's width and offset taken apart. */
interface InkReach {
  shadow: number
  width: number
  offset: number
  outlined: boolean
  outlineAnimated: boolean
}

/** What a sampled animation gives one chain element: the farthest ink, and whether the samples differ, so the animation moves it. */
interface SampledInk extends InkReach {
  varies: boolean
}

const INK_PROPERTIES = ['boxShadow', 'outlineWidth', 'outlineOffset', 'outlineStyle'] as const
type InkProperty = (typeof INK_PROPERTIES)[number]

const cssPx = (value: string) => Number.parseFloat(value) || 0
const lerp = (a: number, b: number, w: number) => a + (b - a) * w
const customProperties = (frames: ComputedKeyframe[]) => [...new Set(frames.flatMap((frame) => Object.keys(frame).filter((key) => key.startsWith('--'))))]
const movesInk = (frames: ComputedKeyframe[]) => frames.some((frame) => INK_PROPERTIES.some((key) => frame[key] != null))
const noInk = (): InkReach => ({ shadow: 0, width: 0, offset: 0, outlined: false, outlineAnimated: false })

/** The keyframes of an animation of the element itself, not of its ::before or ::after, which the static chrome leaves out too. */
function framesOf(animation: Animation): ComputedKeyframe[] | null {
  const effect = animation.effect
  if (animation.playState === 'finished' || !(effect instanceof KeyframeEffect) || effect.pseudoElement) return null
  return effect.getKeyframes()
}

/**
 * Whether an animation is moving toward an end it will reach. An infinite or
 * scroll-driven animation's reach covers its whole cycle, so it needs no
 * hold, and counting it would hold a pad grown by a passing hover for as
 * long as it runs.
 */
function endsInTime(animation: Animation): boolean {
  return animation.playState === 'running' && animation.playbackRate !== 0 && animation.timeline instanceof DocumentTimeline && Number.isFinite(animation.effect?.getComputedTiming().activeDuration)
}

function fold(into: InkReach | undefined, from: InkReach | undefined): void {
  if (!into || !from) return
  into.shadow = Math.max(into.shadow, from.shadow)
  into.width = Math.max(into.width, from.width)
  into.offset = Math.max(into.offset, from.offset)
  into.outlined ||= from.outlined
  into.outlineAnimated ||= from.outlineAnimated
}

// ── keyframes that hold the values ───────────────────────────────────────

const NO_LAYER: SurfaceShadowLayer = { x: 0, y: 0, blur: 0, spread: 0, color: [0, 0, 0, 0] }

/** The reach of the shadow `w` of the way from `from` to `to`; the shorter list is padded with empty layers, as CSS pads it. */
function shadowBetween(from: SurfaceShadowLayer[], to: SurfaceShadowLayer[], w: number): number {
  const layers = Array.from({ length: Math.max(from.length, to.length) }, (_, i) => {
    const a = from[i] ?? NO_LAYER
    const b = to[i] ?? NO_LAYER
    return { x: lerp(a.x, b.x, w), y: lerp(a.y, b.y, w), blur: Math.max(0, lerp(a.blur, b.blur, w)), spread: lerp(a.spread, b.spread, w), color: NO_LAYER.color }
  })
  return shadowReach(layers)
}

interface Stop {
  at: number
  easing: string
  value: string
}

/**
 * The weights outside 0..1 that the segment from stop `i` reaches: its
 * keyframe easing's range, and past the first or last keyframe where the
 * effect's easing takes progress below 0 or above 1. Past a keyframe the
 * weight is taken as linear in progress, as a transition's linear keyframes
 * give it.
 */
function segmentWeights(stops: Stop[], i: number, below: number, above: number): number[] {
  const from = stops[i]
  const to = stops[i + 1]
  if (!from || !to || to.at <= from.at) return []
  const span = to.at - from.at
  const range = easingRange(from.easing)
  let low = range.low
  let high = range.high
  if (i === 0 && from.at === 0 && below < 0) low = Math.min(low, below / span)
  if (i === stops.length - 2 && to.at === 1 && above > 1) high = Math.max(high, 1 + (above - 1) / span)
  return [low, high].filter((w) => w < 0 || w > 1)
}

function readKeyframes(frames: ComputedKeyframe[], effectEasing: string, ink: InkReach): void {
  const overall = easingRange(effectEasing)
  const stopsOf = (key: InkProperty): Stop[] => frames.flatMap((frame) => {
    const value = frame[key]
    return value == null ? [] : [{ at: frame.computedOffset, easing: frame.easing, value: String(value) }]
  })
  const shadows = stopsOf('boxShadow')
  const layers = shadows.map((stop) => parseBoxShadow(stop.value))
  layers.forEach((from, i) => {
    ink.shadow = Math.max(ink.shadow, shadowReach(from))
    const to = layers[i + 1]
    if (to) for (const w of segmentWeights(shadows, i, overall.low, overall.high)) ink.shadow = Math.max(ink.shadow, shadowBetween(from, to, w))
  })
  for (const [key, field] of [['outlineWidth', 'width'], ['outlineOffset', 'offset']] as const) {
    const stops = stopsOf(key)
    stops.forEach((stop, i) => {
      ink.outlineAnimated = true
      ink[field] = Math.max(ink[field], cssPx(stop.value))
      const next = stops[i + 1]
      if (next) for (const w of segmentWeights(stops, i, overall.low, overall.high)) ink[field] = Math.max(ink[field], lerp(cssPx(stop.value), cssPx(next.value), w))
    })
  }
  for (const stop of stopsOf('outlineStyle')) {
    ink.outlineAnimated = true
    if (stop.value !== 'none') ink.outlined = true
  }
}

// ── keyframes of a custom property: sampled ──────────────────────────────

/** A seek stays this far inside a transition's active interval, so a sample never starts or ends it. */
const INSIDE_MS = 0.01
const samples = new WeakMap<Animation, WeakMap<HTMLElement, SampledInk>>()

function readInk(style: CSSStyleDeclaration): InkReach {
  const outlined = style.outlineStyle !== 'none'
  return { shadow: shadowReach(parseBoxShadow(style.boxShadow)), width: outlined ? cssPx(style.outlineWidth) : 0, offset: outlined ? cssPx(style.outlineOffset) : 0, outlined, outlineAnimated: outlined }
}

/** The keyframe progress at which a property's value turns: the keyframes, each keyframe easing's turns, and the effect easing's reach past 0 and 1. */
function turningProgress(frames: ComputedKeyframe[], effectEasing: string): number[] {
  const { low, high } = easingRange(effectEasing)
  const points = new Set([low, high])
  frames.forEach((frame, i) => {
    points.add(frame.computedOffset)
    const next = frames[i + 1]
    const span = next ? next.computedOffset - frame.computedOffset : 0
    if (span > 0) for (const turn of easingRange(frame.easing).turns) points.add(frame.computedOffset + turn * span)
  })
  return [...points]
}

/**
 * Reads the chain's ink at each turn of `frames`, played on `host` by a probe
 * animation that no author code holds. A paused animation's time is its
 * progress, and `linear(low, high)` carries that progress past 0 and 1 as far
 * as the effect easing does. The probe outranks inherited values and CSS
 * animations, not CSS transitions.
 */
function probe(host: HTMLElement, frames: ComputedKeyframe[], effectEasing: string, chain: readonly ChainElement[]): InkReach[][] {
  const { low, high } = easingRange(effectEasing)
  const keyframes = frames.map((frame) => {
    const keyframe: Keyframe = { offset: frame.computedOffset, easing: frame.easing }
    for (const [key, value] of Object.entries(frame)) if (key.startsWith('--') && value != null) keyframe[key] = String(value)
    return keyframe
  })
  const reads: InkReach[][] = chain.map(() => [])
  const player = host.animate(keyframes, { duration: 1, fill: 'both', easing: `linear(${low}, ${high})` })
  try {
    player.pause()
    for (const p of turningProgress(frames, effectEasing)) {
      player.currentTime = (p - low) / (high - low)
      chain.forEach(({ el }, i) => reads[i]?.push(readInk(getComputedStyle(el))))
    }
  } finally {
    player.cancel()
  }
  return reads
}

/**
 * Reads the chain's ink at each turn of a CSS transition on a chain element,
 * which a probe cannot outrank, by seeking the transition itself and putting
 * its start time back. Null while the transition is pending, paused or in its
 * delay, where a seek would start or end it.
 */
function seek(transition: Animation, chain: readonly ChainElement[]): InkReach[][] | null {
  const effect = transition.effect
  const start = transition.startTime
  if (!effect || start === null || transition.pending || transition.playState !== 'running' || transition.playbackRate === 0 || !(transition.timeline instanceof DocumentTimeline)) return null
  const timing = effect.getComputedTiming()
  const now = Number(transition.currentTime)
  const delay = timing.delay ?? 0
  const end = delay + Number(timing.activeDuration)
  if (!(now > delay && now < end && end - delay > 2 * INSIDE_MS)) return null
  const { turns } = easingRange(timing.easing)
  const times = [0, 1, ...turns].map((x) => Math.min(Math.max(delay + x * (end - delay), delay + INSIDE_MS), end - INSIDE_MS))
  const reads: InkReach[][] = chain.map(() => [])
  try {
    for (const time of times) {
      transition.currentTime = time
      chain.forEach(({ el }, i) => reads[i]?.push(readInk(getComputedStyle(el))))
    }
  } finally {
    transition.startTime = start
  }
  return reads
}

/** What an animation of a custom property gives each chain element, sampled once per animation; empty while it cannot be sampled. */
function sample(animation: Animation, frames: ComputedKeyframe[], chain: readonly ChainElement[]): (SampledInk | undefined)[] {
  const kept = samples.get(animation) ?? new WeakMap<HTMLElement, SampledInk>()
  if (chain.every(({ el }) => kept.has(el))) return chain.map(({ el }) => kept.get(el))
  const effect = animation.effect
  const root = chain[0]
  if (!(effect instanceof KeyframeEffect) || !(effect.target instanceof HTMLElement) || !root) return []
  const target = effect.target
  const onChain = chain.some(({ el }) => el === target)
  const targetStyle = getComputedStyle(target)
  const reachesRoot = onChain || customProperties(frames).every((key) => targetStyle.getPropertyValue(key) === root.style.getPropertyValue(key))
  if (!reachesRoot) return []
  const reads = onChain && 'transitionProperty' in animation ? seek(animation, chain) : probe(onChain ? target : root.el, frames, effect.getTiming().easing ?? 'linear', chain)
  if (!reads) return []
  const ink = reads.map((all): SampledInk => {
    const most = { ...noInk(), varies: false }
    for (const read of all) fold(most, read)
    const first = all[0]
    most.varies = all.some((read) => read.shadow !== first?.shadow || read.width + read.offset !== (first?.width ?? 0) + (first?.offset ?? 0))
    return most
  })
  samples.set(animation, kept)
  chain.forEach(({ el }, i) => {
    const read = ink[i]
    if (read) kept.set(el, read)
  })
  return ink
}

// ── the chain ────────────────────────────────────────────────────────────

/**
 * How far the animations and transitions running on `chain` carry its
 * box-shadows and outlines past the box. Animations of a custom property
 * count on the chain and on the chain root's ancestors, which it inherits
 * from.
 */
export function chainAnimationReach(chain: readonly ChainElement[]): ChainAnimationReach {
  let moving = false
  const sampled = new Map<Animation, ComputedKeyframe[]>()
  const ink = chain.map(({ el, style }) => {
    const reach = { ...noInk(), width: cssPx(style.outlineWidth), offset: cssPx(style.outlineOffset), outlined: style.outlineStyle !== 'none' }
    for (const animation of el.getAnimations?.() ?? []) {
      const frames = framesOf(animation)
      if (!frames) continue
      if (movesInk(frames)) {
        readKeyframes(frames, animation.effect?.getTiming().easing ?? 'linear', reach)
        moving ||= endsInTime(animation)
      }
      if (customProperties(frames).length) sampled.set(animation, frames)
    }
    return reach
  })
  for (let el = chain[0]?.el.parentElement; el; el = el.parentElement) {
    for (const animation of el.getAnimations?.() ?? []) {
      const frames = framesOf(animation)
      if (frames && customProperties(frames).length) sampled.set(animation, frames)
    }
  }
  for (const [animation, frames] of sampled) {
    const reads = sample(animation, frames, chain)
    reads.forEach((read, i) => fold(ink[i], read))
    moving ||= endsInTime(animation) && reads.some((read) => read?.varies)
  }
  const reach = ink.reduce((most, el) => Math.max(most, el.shadow, el.outlineAnimated && el.outlined ? el.width + el.offset : 0), 0)
  return { reach, moving }
}
