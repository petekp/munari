// Candidate 3 — the menu that unrolls.
//
// Open the dropdown and the panel does not fade, scale, or slide: it is a
// sheet wound on a roll, and the roll travels down the page paying out
// material as it goes. Close it and the roll runs back up, taking the
// items with it. At every moment in between, the part that is flat is a
// real menu — hoverable, clickable, keyboard-reachable through the relay —
// and the part that is wound is the same menu, wound.
//
// The winding is CPU work on the vertices, not a vertex shader, and that
// is the whole reason the menu is usable mid-roll. three raycasts CPU
// geometry: warp only the pixels and the hit test stays on the flat sheet,
// so a row responds where it USED to be — off by the full displacement,
// which near the roll is the height of two rows. Fisheye is named after
// this fault; the escape is the same one, and the bounding sphere has to
// be dropped every frame or three rejects the ray before uv routing runs.
//
// Why a roll and not a fold: arc length. A rolled sheet is inextensible —
// see candidateCurlLaw.ts — so the text near the hinge does not stretch as
// it goes round, which is the difference between paper and rubber and the
// only thing that makes the material read as a material.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { uniform } from 'three/tsl'
import type { UniformNode } from 'three/webgpu'
import { SceneSurface, useCaptureSupport, useSurfaceHandle, useSurfaceNodes, useSurfaceStatus, useCanvasFrame } from '@petepetrash/munari'
import { curlSample, unrolledLength } from './candidateCurlLaw'
import { createSheetMaterial } from './candidateSheetNodes'
import { plainAttribute } from '../../lib/geometry'
import { PlaceAtBox, useNodeMaterial, type ClientBox } from './candidateStage'
import { unrollTuning } from './candidateTuning'
import { unrollStep, type RollDrive } from './candidateUnrollLaw'

const ITEMS = ['Duplicate', 'Move to…', 'Rename', 'Export PDF', 'Share link', 'Delete'] as const
const ROW_H = 38
const MENU_W = 232
const MENU_PAD = 6
const MENU_H = ITEMS.length * ROW_H + MENU_PAD * 2

// Core radius, ply, and the ease's time constant live in unrollTuning —
// a tighter core than ~13px shows facets at this tessellation, and turns
// nested closer than ~1px draw as the single-ring mush the curl law's
// preamble records.
// Vertical resolution. One vertex every ~2px of sheet: the tightest
// curvature the roll ever reaches is 1/RADIUS, and a 2px chord across a
// 13px radius is a 9° step, which is under the shading's visible banding
// threshold.
const GRID_Y = Math.round(MENU_H / 2)
const GRID_X = 2

function SheetMaterial({ opacity }: { opacity: UniformNode<'float', number> }) {
  const surface = useSurfaceNodes()
  const { material, values } = useNodeMaterial(
    () => createSheetMaterial(surface, unrollTuning.shade, opacity),
    [surface, opacity],
  )
  useFrame(() => {
    values.shade.value = unrollTuning.shade
  })
  return <primitive object={material} attach="material" />
}

/**
 * The winding, applied to real vertices every live frame.
 *
 * Normals are written here too rather than left to `computeVertexNormals`:
 * the law already knows the exact normal at every point of the curl, and
 * re-deriving it from the triangles it just produced would be both slower
 * and blunter at the hinge, where the two answers differ most.
 */
function RollSheet({
  drive,
  geoRef,
  opacity,
  goal,
  onClosed,
}: {
  drive: React.RefObject<RollDrive>
  geoRef: React.RefObject<THREE.PlaneGeometry | null>
  /** The sheet material's opacity, written here so one loop owns t. */
  opacity: UniformNode<'float', number>
  /** Where the roll is heading; a change starts frames the loop could not ask for. */
  goal: 0 | 1
  onClosed: () => void
}) {
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    invalidate()
  }, [goal, invalidate])
  useCanvasFrame((state, delta) => {
    const d = drive.current
    const next = unrollStep(d, delta, unrollTuning.tau)
    d.t = next.t
    if (d.t !== d.target) state.invalidate()

    // The last of the close: the wound coil tucks away behind the trigger
    // over the final 8% rather than blinking out on the unmount. Open is
    // never dimmed — t leaves 0.08 within two frames.
    opacity.value = d.target === 0 ? Math.min(1, d.t / 0.08) : 1

    const geometry = geoRef.current
    if (geometry) {
      const pos = plainAttribute(geometry, 'position')
      const nrm = plainAttribute(geometry, 'normal')
      const uv = plainAttribute(geometry, 'uv')
      if (pos && nrm && uv) {
        const flat = unrolledLength(d.t, MENU_H)
        for (let i = 0; i < pos.count; i++) {
          // uv.y runs bottom → top; arc length runs from the anchored top
          // edge, which is the edge pinned under the trigger.
          const s = (1 - uv.getY(i)) * MENU_H
          const c = curlSample(s, flat, MENU_H, unrollTuning.radius, unrollTuning.ply)
          pos.setY(i, MENU_H / 2 - c.along)
          pos.setZ(i, c.lift)
          nrm.setXYZ(i, 0, -c.normalAlong, c.normalLift)
        }
        pos.needsUpdate = true
        nrm.needsUpdate = true
        // Three caches this on the first raycast. The sheet is a different
        // shape every frame while the roll travels, and the flat sphere
        // would reject rays at the roll's bulge before uv routing ran.
        geometry.boundingSphere = null
      }
    }

    if (next.closed) onClosed()
  })
  return null
}

export function CandidateUnroll() {
  const supported = useCaptureSupport()
  const surface = useSurfaceHandle('unroll-menu')
  const state = useSurfaceStatus(surface)
  const [presenting, setPresenting] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState<string | null>(null)
  const [box, setBox] = useState<ClientBox | null>(null)
  const geoRef = useRef<THREE.PlaneGeometry>(null)
  const drive = useRef<RollDrive>({ open: false, target: 0, t: 0 })
  const sheetOpacity = useMemo(() => uniform(1), [])

  // The unroll may not start until the canvas actually presents. The ease
  // used to start at the click, while the capture was still lifting — by
  // the first frame anyone could SEE, t had already reached ~0.7 and the
  // menu appeared mid-unroll. Closing is ungated: the pixels are already
  // in GL.
  const target = open && state.presentation === 'scene' ? 1 : 0
  useLayoutEffect(() => {
    drive.current.open = open
    drive.current.target = target
  }, [open, target])

  // The menu hangs from the trigger's bottom edge, so the mesh's centre is
  // half a menu below it. Measured on open rather than on mount: the page
  // is scrollable and the trigger does not promise to stay put.
  const place = useCallback(() => {
    const el = anchor.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const page = el.closest('.cand-app')?.getBoundingClientRect() ?? r
    const below = r.bottom + 6
    const beside = r.right + 8
    // A phone held sideways has no room below the trigger, and room beside it.
    const isCutOffBelow = below + MENU_H > page.bottom
    const fitsBeside = beside + MENU_W <= page.right
    const at = isCutOffBelow && fitsBeside
      ? { left: beside, top: Math.max(page.top, page.bottom - MENU_H - 8) }
      : { left: r.left, top: below }
    setBox({ ...at, width: MENU_W, height: MENU_H })
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open, place])

  const toggle = useCallback(() => setOpen((was) => !was), [])

  // Outside the updater: an updater runs under React's replay rules, and a
  // side effect inside one is allowed to be dropped or doubled.
  useLayoutEffect(() => {
    if (open) setPresenting(true)
    else if (drive.current.t === 0) setPresenting(false)
  }, [open])

  const pick = useCallback((item: string) => {
    setChosen(item)
    setOpen(false)
  }, [])

  const menu = (
    <div className="cand-menu" style={{ width: MENU_W, padding: MENU_PAD }}>
      {ITEMS.map((item) => (
        <button
          key={item}
          type="button"
          className="cand-menu__item"
          style={{ height: ROW_H }}
          data-danger={item === 'Delete' || undefined}
          onClick={() => pick(item)}
        >
          {item}
        </button>
      ))}
    </div>
  )

  return (
    <div className="cand-page cand-page--center">
      <div className="cand-card cand-card--menu">
        <header>
          <h2>Document</h2>
          <p>{chosen ? `Last action: ${chosen}` : 'No action yet.'}</p>
        </header>
        <button ref={anchor} type="button" className="cand-btn" onClick={toggle} aria-expanded={open}>
          Actions
          <span className="cand-caret" data-open={open || undefined} aria-hidden />
        </button>
      </div>

      {!supported && open && box && <div style={{position:'fixed',left:box.left,top:box.top,zIndex:50}}>{menu}</div>}
      {supported && presenting && <SceneSurface.Root surface={surface}>
          <SceneSurface.HTML size={[MENU_W, MENU_H]}>{menu}</SceneSurface.HTML>
          {box && (
            <SceneSurface.Mesh
              placement="manual"
              frustumCulled={false}
              pointerEvents="geometry"
              geometry={<planeGeometry ref={geoRef} args={[MENU_W, MENU_H, GRID_X, GRID_Y]} />}
              material={<SheetMaterial opacity={sheetOpacity} />}
            >
              <PlaceAtBox box={box} />
              <RollSheet drive={drive} geoRef={geoRef} opacity={sheetOpacity} goal={target} onClosed={() => setPresenting(false)} />
            </SceneSurface.Mesh>
          )}
        </SceneSurface.Root>}
    </div>
  )
}
