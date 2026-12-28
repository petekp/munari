// Surface controls — the scene objects on a Surface that hear the pointer
// themselves, such as a 3D button drawn as a child of its card.
//
// The law: an object below a Surface mesh is part of a control when it, or a
// group between it and the Surface, has a React Three Fiber pointer handler. A
// control takes the pointer from the content behind it. Any other child is an
// ornament, and the pointer passes through it to the content. `onWheel` and
// `onPointerMissed` make no control, because neither hears a press on the object.
//
// The fault: every child was an ornament. A press on a button standing on a card
// reached the HTML behind it and never the button, on HTML-in-canvas with mouse
// and touch (Chrome 159, 2026-12-27).
//
// Ownership: R3F keeps an object's handlers on its `Instance`, which it exports
// as a type and offers no function to read. This module is the only reader.
// surfaceOcclusion.ts decides what a control covers.

import type { EventHandlers, Instance } from '@react-three/fiber'
import type * as THREE from 'three'

const POINTERLESS = { onWheel: true, onPointerMissed: true } satisfies Partial<Record<keyof EventHandlers, true>>

/** The handlers the scene gave `object`, or null for an object R3F did not make. */
export function handlersOf(object: THREE.Object3D): Partial<EventHandlers> | null {
  const { __r3f: instance }: Instance<THREE.Object3D>['object'] = object
  return instance?.handlers ?? null
}

/** Has `object` a handler of its own for a press, a move, a hover or a click? */
export function hearsPointer(object: THREE.Object3D): boolean {
  return Object.keys(handlersOf(object) ?? {}).some((name) => !(name in POINTERLESS))
}
