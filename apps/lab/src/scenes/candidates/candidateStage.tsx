// Shared candidate camera, page measurements, and animation clocks.
//
// Seven prototypes share this file so that what differs between them is
// only the deformation, never the plumbing. Each candidate is a page with
// an overlay canvas over it: ordinary DOM until something is touched, a
// mesh standing exactly where that DOM stood for as long as the effect
// runs, ordinary DOM again afterwards.
//
// The law is the one flight states: the world unit is a CSS pixel. The
// camera is fitted so the plane z = 0 IS the canvas, which means a
// `getBoundingClientRect()` maps to a world pose through the canvas's own
// rect (decisions.md #121) and every displacement below is written in
// pixels and means pixels.
//
// Each candidate owns its Surface intent and scene lifetime. This module
// supplies camera fitting, page measurements, and 0-to-1 clocks.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import { getCanvasViewport, useCanvasFrame } from '@petepetrash/munari'
import { paintedBox } from '../../lib/paintedBox'
import { useLatest } from '../../lib/useLatest'
import { useSceneClockRuns } from '../../lib/sceneClock'
import * as THREE from 'three'
import { cameraDistance, screenToPlane } from '@petepetrash/munari/advanced'

/** Shared by every candidate so a mesh can move between them unchanged. */
export const FOV = 42
export const CANDIDATES_CANVAS_ID = 'candidates'

// ── the camera: 1 world unit = 1 CSS px ─────────────────────────────────

export function PixelPerfect() {
  // SAFETY: r3f types the store's camera as the base class and hands back a
  // PerspectiveCamera unless the Canvas asks for `orthographic`, which none
  // of these candidates do — fitting the frustum to the viewport is what
  // makes a CSS pixel a world unit, and orthographic has no fov to fit.
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  const setDpr = useThree((s) => s.setDpr)
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    camera.fov = FOV
    camera.position.set(0, 0, cameraDistance(size.height, FOV))
    camera.near = 1
    camera.far = camera.position.z * 3
    camera.updateProjectionMatrix()
    invalidate()
  }, [camera, size.height, invalidate])
  // The buffer follows the REAL devicePixelRatio, no ceiling. Browser zoom
  // multiplies dpr while shrinking the CSS viewport by the same factor, so
  // the buffer stays at physical-screen size at any zoom — a cap buys no
  // memory back, it only lowers quality. 2026-08-21: with the usual [1, 2]
  // clamp, a bench inspected at ~290% zoom drew the bead's silhouette in
  // ~3px stair steps while the DOM heading beside it — rasterized by the
  // page at the full zoomed density — stayed razor sharp. Zoom fires no
  // resize event of its own, but it changes which `resolution` media query
  // matches, so the listener follows the query for the current ratio.
  useEffect(() => {
    let query: MediaQueryList | null = null
    const follow = () => {
      const want = Math.max(1, window.devicePixelRatio)
      if (Math.abs(want - get().viewport.dpr) > 1e-3) setDpr(want)
      query?.removeEventListener('change', follow)
      query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      query.addEventListener('change', follow)
    }
    follow()
    return () => query?.removeEventListener('change', follow)
  }, [get, setDpr])
  return null
}

// ── page boxes, placed in the canvas's scene ────────────────────────────

/** A rectangle in client (viewport) coordinates, CSS px. */
export interface ClientBox {
  left: number
  top: number
  width: number
  height: number
}

/** Where an element stands on the page. */
export function clientBoxOf(el: HTMLElement | null): ClientBox | null {
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return null
  return paintedBox(r)
}

/**
 * Reads how far a box has to travel to be off the bottom of the canvas, with
 * a margin of one box past the edge so a piece still tumbling has cleared it
 * rather than grazed it. Call the reader inside a frame callback: it measures
 * the canvas as it stands then. The fallback applies before the box is known.
 */
export function useExitDistance(from: ClientBox | null): () => number {
  return useCallback(() => {
    const view = getCanvasViewport(CANDIDATES_CANVAS_ID)
    if (!from || !view) return 1200
    return view.top + view.height - from.top + from.height * 2
  }, [from])
}

/**
 * Stands the mesh it is a child of on a client box, mapped through the rect of
 * the canvas the mesh draws in, read each frame. The box stays in client
 * coordinates on the page side, so a box measured before the canvas exists
 * still lands.
 */
export function PlaceAtBox({ box }: { box: ClientBox }) {
  const anchor = useRef<THREE.Object3D>(null)
  useCanvasFrame(() => {
    const mesh = anchor.current?.parent
    const view = getCanvasViewport(CANDIDATES_CANVAS_ID)
    if (!mesh || !view) return
    screenToPlane(box.left + box.width / 2, box.top + box.height / 2, view, 0, mesh.position)
  })
  return <object3D ref={anchor} />
}

/**
 * Hands `onRect` the holder's box before paint, again once fonts are ready,
 * and on every resize. A holder with no width yet reports nothing.
 */
export function useMeasuredHolder(
  holder: { readonly current: HTMLElement | null },
  onRect: (el: HTMLElement, rect: DOMRect) => void,
) {
  const latest = useLatest(onRect)
  useLayoutEffect(() => {
    const el = holder.current
    if (!el) return
    const measure = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0) latest.current(el, rect)
    }
    void document.fonts.ready.then(measure)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [holder, latest])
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
  const clockRuns = useLatest(useSceneClockRuns())
  useCanvasFrame((state, delta) => {
    const p = phase.current
    if (!p.running || fired.current) return
    // Asked for before the scene clock runs, too: the clock starts on a
    // render, which no frame follows by itself.
    state.invalidate()
    if (!clockRuns.current) return
    if (p.t >= 1) {
      fired.current = true
      p.running = false
      onDone()
      return
    }
    p.t = Math.min(1, p.t + (delta * 1000) / durationMs)
  })
  return null
}

// ── easings, shared so the candidates feel like one hand ────────────────

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}
