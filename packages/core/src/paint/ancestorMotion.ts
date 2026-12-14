// Ancestor motion — the transitions and animations above a captured subtree
// whose values the subtree shows, heard as paint signals.
//
// The law: a capture follows a value the content inherits as it follows one
// the content sets. A shadow that reads `var(--room)` while `<body>`
// transitions `--room` changes with no event or mutation inside the subtree,
// so a snapDOM card that listened there alone kept its first picture after
// the transition ended (probe:gpu-pad-transitions custom-live, m2,
// 2026-12-13). An ancestor's motion counts when the subtree's root shows the
// ancestor's value of a property it animates, which covers custom properties
// and inherited ones such as `color` alike.
//
// domTextureSource.ts owns the list of paint signals; this module owns which
// events above the subtree join it.

const MOTION_EVENTS = ['transitionrun', 'transitionend', 'animationstart', 'animationend'] as const
const TIMING_KEYS = new Set(['offset', 'computedOffset', 'easing', 'composite'])

const cssName = (key: string) => (key.startsWith('--') ? key : key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`))

/** The properties the CSS animation `name` on `target` animates; empty once it has ended and left `getAnimations()`. */
function animationProperties(target: Element, name: string): string[] {
  return target.getAnimations().flatMap((animation) => {
    const effect = animation.effect
    const named = 'animationName' in animation && animation.animationName === name
    if (!named || !(effect instanceof KeyframeEffect)) return []
    return effect.getKeyframes().flatMap((frame) => Object.keys(frame).filter((key) => !TIMING_KEYS.has(key)).map(cssName))
  })
}

/** Whether `element` shows `ancestor`'s value of any of `properties`; a custom property neither defines is not shown. */
function shows(element: Element, ancestor: Element, properties: readonly string[]): boolean {
  const own = getComputedStyle(element)
  const theirs = getComputedStyle(ancestor)
  return properties.some((property) => {
    const value = own.getPropertyValue(property)
    return value !== '' && value === theirs.getPropertyValue(property)
  })
}

/**
 * Calls `onSignal` for each transition or animation event on an ancestor of
 * `element` whose property `element` shows. An animation's end counts when
 * its start did, since an ended animation no longer names its keyframes.
 */
export function listenForAncestorMotion(element: HTMLElement, onSignal: (event: Event) => void, signal: AbortSignal): void {
  const started = new WeakMap<Element, Set<string>>()
  const heard = (event: Event) => {
    const target = event.target
    if (!(target instanceof Element) || target === element || !target.contains(element)) return
    if (event instanceof TransitionEvent) {
      if (shows(element, target, [event.propertyName])) onSignal(event)
      return
    }
    if (!(event instanceof AnimationEvent)) return
    const names = started.get(target) ?? new Set<string>()
    started.set(target, names)
    if (event.type === 'animationend') {
      if (names.delete(event.animationName)) onSignal(event)
      return
    }
    if (!shows(element, target, animationProperties(target, event.animationName))) return
    names.add(event.animationName)
    onSignal(event)
  }
  for (const type of MOTION_EVENTS) document.addEventListener(type, heard, { capture: true, signal })
}
