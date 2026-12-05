// Shared candidate camera, page measurements, and animation clocks.
//
// Seven prototypes share this file so that what differs between them is
// only the deformation, never the plumbing. Each candidate is a page with
// an overlay canvas over it: ordinary DOM until something is touched, a
// mesh standing exactly where that DOM stood for as long as the effect
// runs, ordinary DOM again afterwards.
//
// The law is the one flight states: the world unit is a CSS pixel. The
// camera is fitted so the plane z = 0 IS the viewport, which means a
// `getBoundingClientRect()` is already a world pose and no candidate
// carries a conversion function. Every displacement below is therefore
// written in pixels and means pixels.
//
// Each candidate owns its Surface intent and scene lifetime. This module
// supplies camera fitting, page-to-world measurements, and 0-to-1 clocks.

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { useSceneClockRuns } from '../../lib/sceneClock'
import * as THREE from 'three'
import { cameraDistance } from '@petepetrash/munari/advanced'

/** Shared by every candidate so a mesh can move between them unchanged. */
export const FOV = 42

// ── the camera: 1 world unit = 1 CSS px ─────────────────────────────────

export function PixelPerfect() {
  // SAFETY: r3f types the store's camera as the base class and hands back a
  // PerspectiveCamera unless the Canvas asks for `orthographic`, which none
  // of these candidates do — fitting the frustum to the viewport is what
  // makes a CSS pixel a world unit, and orthographic has no fov to fit.
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  const setDpr = useThree((s) => s.setDpr)
  const dpr = useThree((s) => s.viewport.dpr)
  useEffect(() => {
    camera.fov = FOV
    camera.position.set(0, 0, cameraDistance(size.height, FOV))
    camera.near = 1
    camera.far = camera.position.z * 3
    camera.updateProjectionMatrix()
  }, [camera, size.height])
  // The buffer follows the REAL devicePixelRatio, no ceiling. Browser zoom
  // multiplies dpr while shrinking the CSS viewport by the same factor, so
  // the buffer stays at physical-screen size at any zoom — a cap buys no
  // memory back, it only lowers quality. 2026-08-21: with the usual [1, 2]
  // clamp, a bench inspected at ~290% zoom drew the bead's silhouette in
  // ~3px stair steps while the DOM heading beside it — rasterized by the
  // page at the full zoomed density — stayed razor sharp. Polled per frame
  // like the knobs dial: zoom fires no dedicated event.
  useFrame(() => {
    const want = Math.max(1, window.devicePixelRatio)
    if (Math.abs(want - dpr) > 1e-3) setDpr(want)
  })
  return null
}

// ── page boxes, read as world poses ─────────────────────────────────────

export interface WorldBox {
  /** Center, in world units (= CSS px), origin at the viewport center. */
  x: number
  y: number
  w: number
  h: number
}

/** Where an element stands, in the scene's coordinates. */
export function worldBoxOf(el: HTMLElement | null): WorldBox | null {
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return null
  return {
    x: r.left + r.width / 2 - window.innerWidth / 2,
    y: window.innerHeight / 2 - (r.top + r.height / 2),
    w: r.width,
    h: r.height,
  }
}

// ── node materials ──────────────────────────────────────────────────────

/**
 * Build a node material and its uniform nodes once per dependency change,
 * and dispose the material it replaces and on unmount. Render the result
 * with `<primitive object={built.material} attach="material" />`.
 *
 * Uniform nodes keep their identity for the life of the build, so per-frame
 * writes go to `.value` on the nodes the factory returned.
 */
export function useNodeMaterial<T extends { material: THREE.Material }>(
  create: () => T,
  deps: React.DependencyList,
): T {
  // `deps` is the caller's dependency list for `create`.
  // oxlint-disable-next-line react/exhaustive-deps
  const built = useMemo(create, deps)
  useLayoutEffect(() => () => built.material.dispose(), [built])
  return built
}

// ── the clock ───────────────────────────────────────────────────────────

export interface Phase {
  /** 0 at the trigger, 1 at the end of the effect. */
  t: number
  running: boolean
}

export function usePhase(): React.RefObject<Phase> {
  return useRef<Phase>({ t: 0, running: false })
}

/**
 * Advance a phase inside the render loop, once, and hand back after the
 * scene has drawn the phase at rest.
 *
 * Mounted with the mesh and keyed with it, so a second trigger gets a
 * second clock rather than a finished one that never fires again.
 *
 * `onDone` runs on the frame after t reaches 1. Run on the same frame, a
 * material whose frame callback had already read t drew 0.98 as the scene's
 * last frame, and the page took over from that pose: the dissolve's landed
 * figure differed from its page copy on 2,123 px (gate:handoff-fidelity,
 * 2026-12-05).
 */
export function PhaseDrive({
  phase,
  durationMs,
  onDone,
}: {
  phase: React.RefObject<Phase>
  durationMs: number
  onDone: () => void
}) {
  const fired = useRef(false)
  const clockRuns = useRef(false)
  clockRuns.current = useSceneClockRuns()
  useFrame((_, delta) => {
    const p = phase.current
    if (!p.running || fired.current || !clockRuns.current) return
    if (p.t >= 1) {
      fired.current = true
      p.running = false
      onDone()
      return
    }
    // Clamped: a tab that was backgrounded hands back a delta of seconds,
    // and an effect that "already finished" while nobody was looking is a
    // piece of the page that vanishes on return.
    p.t = Math.min(1, p.t + (Math.min(delta, 1 / 30) * 1000) / durationMs)
  })
  return null
}

// ── easings, shared so the candidates feel like one hand ────────────────

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}
