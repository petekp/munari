// The slab's motion on the glass — the carry that follows the hand and
// the springs that settle the slab on its berth.
//
// A press on the carry handle that never moved it threw the slab off its
// rail, because the press itself counted as a carry (2026-12-15). A carry
// starts after CARRY_SLOP_PX of travel from the press, and a press that
// never became one leaves the slab and the page where they were.
//
// PanelRig in Knobs.tsx owns the frame loop and the pointer listeners;
// this module owns what one frame does to the motion record.

import { useThree } from '@react-three/fiber'
import { type RefObject, useEffect } from 'react'
import { panelDrag, panelResize } from './knobsGestures'
import {
  DRAG_TILT,
  DRAG_TILT_MAX,
  PANEL_GLIDE_SPRING,
  PANEL_SPRING,
  type SpringState,
  berthPinned,
  carryMoved,
  centerFacingYaw,
  stepSpring,
} from './knobsPhysics'
import { panelPlacement, restingTiltShare } from './knobsDock'

/** The slab's measured size. */
export interface RailBox {
  w: number
  h: number
}

/** The measured size at its berth, which follows the canvas size (knobsDock). */
export interface RailRect extends RailBox {
  worldX: number
  worldY: number
}

export interface PanelViewportState {
  scroller: HTMLDivElement | null
  extent: HTMLDivElement | null
  overflowX: boolean
  overflowY: boolean
  panelWidth: number
  panelHeight: number
}

/** Where a carry has the slab: sprung x and y, in world units. */
export interface PanelPose {
  x: SpringState
  y: SpringState
}

/** Tracks a live carry. The grip is taken where the hand landed, and an
 *  axis that can scroll moves the page under the slab instead of the slab. */
export function carryPanel(
  m: PanelMotion,
  pose: PanelPose,
  view: PanelViewportState,
  pointerX: number,
  pointerY: number,
) {
  const scroller = view.scroller
  if (panelDrag.active) {
    if (!m.grab) {
      // Grab where the hand landed, not the panel center — the slab
      // must not jump into the hand. The press is the origin; a hand that
      // moved before this frame is already that far along. One CSS px is
      // one world unit on the z = 0 plane (PixelPerfect), so the travel
      // since the press converts without a projection.
      const origin = m.press?.pointerId === panelDrag.pointerId ? m.press : m.client
      m.grab = {
        dx: pose.x.x - pointerX + (m.client.x - origin.x),
        dy: pose.y.x - pointerY - (m.client.y - origin.y),
        clientX: origin.x,
        clientY: origin.y,
        scrollLeft: scroller?.scrollLeft ?? 0,
        scrollTop: scroller?.scrollTop ?? 0,
      }
    }
    if (!m.carried && carryMoved({ x: m.grab.clientX, y: m.grab.clientY }, m.client)) m.carried = true
    if (view.overflowX && scroller) {
      scroller.scrollLeft = m.grab.scrollLeft - (m.client.x - m.grab.clientX)
    } else {
      m.target.x = pointerX + m.grab.dx
    }
    if (view.overflowY && scroller) {
      scroller.scrollTop = m.grab.scrollTop - (m.client.y - m.grab.clientY)
    } else {
      m.target.y = pointerY + m.grab.dy
    }
  } else {
    // A press that never became a carry leaves the page where it was.
    if (m.grab && !m.carried && scroller) {
      scroller.scrollLeft = m.grab.scrollLeft
      scroller.scrollTop = m.grab.scrollTop
    }
    m.grab = null
  }
}

/** Advances the slab toward its berth, then pins any axis the page is
 *  scrolling — a scrolled axis has no spring, only the scroll offset. */
export function settlePanel(
  m: PanelMotion,
  pose: PanelPose,
  view: PanelViewportState,
  rect: RailRect,
  size: { readonly width: number; readonly height: number },
  dt: number,
) {
  const scroller = view.scroller
  // A resize moves the berth by half the width change. A carried slab
  // moves with it, so its right edge stays put and the lower-left grip
  // stays under the hand, as it does at the berth.
  if (m.carried && !Number.isNaN(m.berthX)) {
    const dx = view.overflowX ? 0 : rect.worldX - m.berthX
    const dy = view.overflowY ? 0 : rect.worldY - m.berthY
    m.target.x += dx
    pose.x.x += dx
    m.target.y += dy
    pose.y.x += dy
  }
  const berthMoved = rect.worldX !== m.berthX || rect.worldY !== m.berthY
  m.berthX = rect.worldX
  m.berthY = rect.worldY
  if (berthPinned(panelResize.active || berthMoved, m.carried)) {
    // A hand on the corner is not a throw. The glide spring is the
    // slab's momentum AFTER a carry; a resize has no travel to have
    // momentum about — the berth shift is bookkeeping on w/2. Run one
    // through the other and the berth runs away from the hand: it
    // moves at half the hand's speed, and a spring this soft trails a
    // ramp by 2ζ/ωn × rate. Measured on this very integrator: 15 px
    // behind at a slow 200 px/s, 46 px at an ordinary 600, 108 px at
    // 1400 — then 0.88 s of swing across the mark 11 times once the
    // hand stops. So while the grip is held, the un-carried slab IS
    // its berth. Same rule the walls already keep: the hand is not a
    // bounce, and it is not a glide either.
    //
    // The berth comes from `rect` here, in this frame: during a drag a
    // commit later is a frame of lag. Zeroing the velocity is not
    // tidiness — `leanY`/`leanX` read it, so a nonzero one would tilt
    // the slab as if it were being flown across the glass.
    //
    // A window that changes size moves the berth too. A phone turned to
    // 844×318 swung the slab up to 12.9 px past the window for 0.3 s
    // (M5, headless Chrome, 2026-12-28).
    if (!view.overflowX) {
      m.target.x = rect.worldX
      pose.x.x = rect.worldX
      pose.x.v = 0
    }
    if (!view.overflowY) {
      m.target.y = rect.worldY
      pose.y.x = rect.worldY
      pose.y.v = 0
    }
  } else {
    // A press on the handle that never moved it leaves the slab on its rail.
    if (!m.carried && !m.grab) {
      m.target.x = rect.worldX
      m.target.y = rect.worldY
    }
    if (!view.overflowX) stepSpring(pose.x, m.target.x, PANEL_GLIDE_SPRING, dt)
    if (!view.overflowY) stepSpring(pose.y, m.target.y, PANEL_GLIDE_SPRING, dt)
  }

  if (!scroller || (!view.overflowX && !view.overflowY)) return
  const { left, top } = panelPlacement({
    scrollerWidth: size.width,
    scrollerHeight: size.height,
    panelWidth: rect.w,
    panelHeight: rect.h,
    overflowX: view.overflowX,
    overflowY: view.overflowY,
  })
  if (view.overflowX) {
    pose.x.x = left + rect.w / 2 - scroller.scrollLeft - size.width / 2
    pose.x.v = 0
    m.target.x = pose.x.x
  }
  if (view.overflowY) {
    pose.y.x = size.height / 2 - top - rect.h / 2 + scroller.scrollTop
    pose.y.v = 0
    m.target.y = pose.y.x
  }
}

/** Asks for a frame each time the page scrolls. The canvas draws on demand once
 *  the scene rests, and a touch the browser took for scrolling sends no more
 *  pointer events, so a scroll longer than the rest clock's wait left the slab
 *  143 px from its place on the page (CI runner, Chrome 159, 2026-12-27). */
export function useFrameOnScroll(viewport: RefObject<PanelViewportState>) {
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => {
    const onScroll = (event: Event) => {
      if (event.target === viewport.current.scroller) invalidate()
    }
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => window.removeEventListener('scroll', onScroll, { capture: true })
  }, [invalidate, viewport])
}

/** Turns the slab a step toward its tilt: it faces the middle of the glass,
 *  sways after the pointer, and leans into its own travel, all through one
 *  spring, so a carry re-aims it instead of snapping. Says whether the slab
 *  still moves: a canvas that draws on demand needs a frame until it stops. */
export function swayPanel(
  m: PanelMotion,
  pose: PanelPose,
  size: { readonly width: number; readonly height: number; readonly left: number; readonly top: number },
  dt: number,
): boolean {
  const lean = (speed: number) => Math.max(-DRAG_TILT_MAX, Math.min(DRAG_TILT_MAX, speed * DRAG_TILT))
  const px = m.pointerSeen ? ((m.client.x - size.left) / size.width) * 2 - 1 : 0
  const py = m.pointerSeen ? ((m.client.y - size.top) / size.height) * 2 - 1 : 0
  const share = restingTiltShare(size.width, size.height)
  const facing = centerFacingYaw(pose.x.x, size.width / 2)
  const yaw = (facing + px * 0.055) * share + lean(pose.x.v)
  const pitch = -py * 0.04 * share + lean(-pose.y.v)
  stepSpring(m.ry, yaw, PANEL_SPRING, dt)
  stepSpring(m.rx, pitch, PANEL_SPRING, dt)
  return isMoving(pose.x, m.target.x, STILL_PX) || isMoving(pose.y, m.target.y, STILL_PX) || isMoving(m.ry, yaw, STILL_TILT) || isMoving(m.rx, pitch, STILL_TILT)
}

/** A slab this close to its target, and moving slower than this in a second,
 *  stands still to the eye. The tilt moves the edge of the 434 px sideways
 *  panel by 0.02 px. */
const STILL_PX = 0.05
const STILL_TILT = 1e-4

function isMoving(spring: SpringState, target: number, still: number): boolean {
  return Math.abs(target - spring.x) > still || Math.abs(spring.v) > still
}

/** Where a carry took hold: the offset from the slab's origin to the
 *  finger, and the page the finger took hold ON. The scroll pair is what
 *  keeps the grip under the finger when the page scrolls mid-carry. */
export interface PanelGrab {
  dx: number
  dy: number
  clientX: number
  clientY: number
  scrollLeft: number
  scrollTop: number
}

/** The slab's live motion. Everything here is written per frame and read
 *  per frame; none of it is React state, because a spring that re-rendered
 *  on every step would cost a paint per step. */
export interface PanelMotion {
  /** Rake springs: x tilts about the horizontal, y about the vertical. */
  rx: SpringState
  ry: SpringState
  /** Until a trusted pointer presses or moves, the rake rests at centre. */
  pointerSeen: boolean
  /** Last REAL screen pointer, CSS px — the carry gesture's ruler. */
  client: { x: number; y: number }
  /** Where the last trusted press landed. A carry measures from here, so
   *  travel before the first frame of the carry still counts. */
  press: { pointerId: number; x: number; y: number } | null
  /** The carried pose, or null when the slab is at rest on its rail. */
  pose: PanelPose | null
  target: { x: number; y: number }
  /** Non-null exactly while a carry is in progress. */
  grab: PanelGrab | null
  carried: boolean
  /** The berth `settlePanel` last saw, NaN before the first frame. */
  berthX: number
  berthY: number
  overflowX: boolean
  overflowY: boolean
}
