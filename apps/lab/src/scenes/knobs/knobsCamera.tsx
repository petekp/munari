// The Knobs camera — the pixel-perfect view of the slab and the render-scale dial that sizes its drawing buffer.

import { useLayoutEffect } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { cameraDistance } from '@petepetrash/munari/advanced'
import { FOV } from './knobsEnvironmentBake'
import { knobsTuning } from './knobsTuning'

// ── the camera: z = 0 is the viewport, 1 world unit = 1 CSS px ──────────

export function PixelPerfect() {
  // SAFETY: r3f types the store's camera as the base class and hands back a
  // PerspectiveCamera unless the Canvas asks for `orthographic`. This one
  // does not, and could not: fitting the frustum to the viewport is what
  // makes a CSS pixel a world unit, and orthographic has no fov to fit.
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  useLayoutEffect(() => {
    camera.fov = FOV
    camera.position.set(0, 0, cameraDistance(size.height, FOV))
    // Everything drawn lives within ~200 units of z = 0, and the knob
    // bases sit 0.2 units above the captured face — a near plane of 1
    // would spend nearly all the depth buffer's precision between 1 and
    // 50 and leave the panel z-fighting itself under tilt. Clamping the
    // frustum tight around the scene keeps depth steps far smaller than
    // the tightest mesh separation.
    camera.near = Math.max(1, camera.position.z - 400)
    camera.far = camera.position.z + 400
    camera.lookAt(0, 0, 0)
    camera.updateProjectionMatrix()
  }, [camera, size.width, size.height])
  return null
}

/**
 * The render-scale dial, applied. Every other tuning number is either
 * dripped into a uniform or rebuilt as geometry; this one resizes the
 * drawing buffer, so it goes through r3f's own setDpr — which updates
 * the store, resizes the renderer, and re-fits the camera in one step.
 * Reaching for gl.setPixelRatio directly would move the buffer and
 * leave viewport.dpr lying about it.
 *
 * The dial is a CEILING, not a scale: `[1, n]` keeps the old clamp, so
 * a 1x display stays at 1 until the dial goes under 1. Polled rather
 * than subscribed because the tuning bag is deliberately mutable with
 * no notifier, and the comparison is one number against another.
 */
export function RenderScale() {
  const setDpr = useThree((s) => s.setDpr)
  const current = useThree((s) => s.viewport.dpr)
  useFrame(() => {
    // Mirrors r3f's own calculateDpr for the [1, n] form. It has to
    // agree to the digit: if this resolved differently, the guard would
    // never settle and the scene would re-render every frame.
    const want = Math.min(Math.max(1, window.devicePixelRatio), knobsTuning.dpr)
    if (Math.abs(want - current) > 1e-3) setDpr([1, knobsTuning.dpr])
  })
  return null
}
