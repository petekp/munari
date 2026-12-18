// Genie window gestures — input follows the desk before and after renderer startup.

import { useEffect, useRef, type RefObject } from 'react'
import type { RootState } from '@react-three/fiber'
import * as THREE from 'three'
import { getCanvasViewport } from '@petepetrash/munari'
import { closestFrom } from '../../lib/dom'
import { DRIVE_DEFAULTS, driveCommit, driveReleaseState, type DriveBox } from './genieDrive'
import { GENIE_CANVAS_ID } from './GenieCamera'
import { genieGrabSolve, genieWarp, type GenieParams } from './genieLaw'
import { dragBounds, dropWindow, fitWindow, holdWindow, pastDesk } from './genieDeskBounds'
import { CLAIM_PX, POUR_CONE, TITLEBAR_V } from './genieTuning'

// ── the gesture rig: one hand, many windows, window-level listeners ─────
//
// The desk owns window gestures before the renderer starts and after it fails.
// Presses on the DOM (a titlebar, a filled bay) are recognized by
// target; only a press on an airborne sheet needs a raycast, since there
// is no DOM element under the cursor mid-flight. One state machine
// either way: idle → armed → (CLAIM_PX of travel) → move or grab →
// release.
//
// The DOM is asked FIRST, before any question about what is in the air.
// It can be, because mid-flight the canvas is solid only where there is
// a sheet — so a press that reaches a titlebar really is a press on a
// window standing on the desk, even while three others are pouring.

export type WinId = 'quadrato' | 'cerchio' | 'triangolo' | 'scheda'
export type Dir = 'minimizing' | 'restoring'

export interface GestureApi {
  anyAir: boolean
  airOf: (win: WinId) => { f: { params: GenieParams }; drive: DriveBox } | undefined
  dirOf: (win: WinId) => Dir | undefined
  isWinId: (value: string | undefined | null) => value is WinId
  beginGrabMinimize: (win: WinId) => boolean
  beginGrabRestore: (win: WinId) => boolean
  clickRestore: (win: WinId, slow: boolean) => void
  raise: (win: WinId) => void
  elOf: (win: WinId) => HTMLDivElement | null
  posOf: (win: WinId) => { x: number; y: number }
  moveTo: (win: WinId, x: number, y: number) => void
  desk: () => DOMRect | null
}

interface ArmedWindow {
  kind: 'armed-window'
  id: number
  win: WinId
  x0: number
  y0: number
}

// Every state after `idle` names its window. It has to now: four sheets
// can be in the air at once, so "the flight" is never a thing the rig
// can refer to without saying which.
type GestState =
  | { kind: 'idle' }
  | ArmedWindow
  | { kind: 'armed-tile'; id: number; win: WinId; y0: number }
  | {
      kind: 'move'
      id: number
      win: WinId
      el: HTMLDivElement
      x0: number
      y0: number
      /** The visitor's offset before the drag, which Escape puts back. */
      before: { x: number; y: number }
      /** How far past each of the desk's bounds the window was at the claim. */
      past: { top: number; right: number; bottom: number; left: number }
      /** The window's offset when the drag claimed, and where it is now
       *  — mutated in place each move and committed to React on release. */
      ox: number
      oy: number
      lx: number
      ly: number
    }
  // `home` is the wall this gesture would return to if it were abandoned,
  // which is not always the wall it started from: a pull from the titlebar
  // came from the desk and a pull from a bay came from the dock, but a
  // sheet CAUGHT mid-flight was already on its way somewhere, and letting
  // go of it should put it back on that journey rather than undo it.
  // `gripT` and `gripAt` are the drive's target and the event time when the
  // hand took hold, which a release reads before the frame loop has stepped.
  | {
      kind: 'grab'
      id: number
      win: WinId
      handY0: number
      midY0: number
      home: 0 | 1
      gripT: number
      gripAt: number
    }

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

export function GenieGestures({ api, renderer }: { api: RefObject<GestureApi>; renderer: RefObject<RootState | null> }) {
  const gest = useRef<GestState>({ kind: 'idle' })

  useEffect(() => {
    const ray = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    // The topmost sheet under the cursor, decided by the order the
    // sheets are DRAWN in rather than by depth: they all sit at z = 0,
    // so their ray distances are equal to within float noise and three's
    // own sort cannot break the tie. The paint order can, and it is the
    // one the eye has already agreed to.
    const topHit = (e: PointerEvent) => {
      const state = renderer.current
      // Read live: R3F's size moves only on a resize or a scroll, and the
      // press must meet the sheet where the canvas stands now.
      const view = getCanvasViewport(GENIE_CANVAS_ID)
      if (!state || !view) return
      ndc.set(((e.clientX - view.left) / view.width) * 2 - 1, -((e.clientY - view.top) / view.height) * 2 + 1)
      ray.setFromCamera(ndc, state.camera)
      return ray
        .intersectObjects(state.scene.children, true)
        .filter((h) => h.object.userData.isGenieSheet)
        .sort((a, b) => (b.object.userData.stack ?? 0) - (a.object.userData.stack ?? 0))[0]
    }
    const hold = () => {
      document.body.style.cursor = 'grabbing'
      document.body.style.userSelect = 'none'
    }
    const release = () => {
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    // Relative, not absolute: the hand carries the midline by ITS OWN
    // displacement (screen y down = world y down), so the grab never
    // teleports the sheet under the cursor.
    const followHand = (e: PointerEvent, g: { win: WinId; handY0: number; midY0: number }) => {
      const a = api.current.airOf(g.win)
      if (a) a.drive.grabT = genieGrabSolve(g.midY0 - (e.clientY - g.handY0), a.f.params)
    }
    // Chrome can merge a burst of moves into one pointermove. A claim takes
    // hold at its first sample past CLAIM_PX, as separate moves would, and
    // the travel after that sample still counts (`now`).
    const claimSample = (e: PointerEvent, claims: (sample: PointerEvent) => boolean) =>
      e.getCoalescedEvents().find(claims) ?? e
    const beginGrip = (at: PointerEvent, win: WinId, drive: DriveBox, midY0: number, home: 0 | 1, now = at) => {
      drive.grabStepped = false
      const grip = { kind: 'grab' as const, id: at.pointerId, win, handY0: at.clientY, midY0, home, gripT: drive.grabT, gripAt: at.timeStamp }
      gest.current = grip
      if (now.clientY !== at.clientY) followHand(now, grip)
      try {
        renderer.current?.gl.domElement.setPointerCapture(at.pointerId)
      } catch {
        /* a pointer that already ended cannot be captured — fine */
      }
      hold()
    }
    const endGrip = (id: number) => {
      try {
        renderer.current?.gl.domElement.releasePointerCapture(id)
      } catch {
        /* already released */
      }
      release()
    }

    const onDown = (e: PointerEvent) => {
      if (!e.isTrusted || gest.current.kind !== 'idle') return

      // The page copy's titlebar: arm, and only a real drag claims — the
      // lamps keep their clicks.
      const bar = closestFrom(e.target, '.gen-titlebar')
      if (bar) {
        const win = closestFrom(bar, '[data-win]')?.dataset.win
        if (api.current.isWinId(win)) {
          // While the window is crossing, the presented copy is the PAGE
          // one (decisions.md #33), so a titlebar press mid-lift arrives
          // here instead of at the sheet. It means what pressing the sheet
          // means: catch. Arming a window-move instead would drag the page
          // copy while the flight's pose stays frozen — two copies of one
          // window disagreeing at the swap.
          const a = api.current.airOf(win)
          if (a) {
            api.current.raise(win)
            a.drive.mode = 'grab'
            a.drive.grabT = a.drive.t
            beginGrip(
              e,
              win,
              a.drive,
              genieWarp(0.5, 0.5, a.drive.t, a.f.params).y,
              api.current.dirOf(win) === 'minimizing' ? 1 : 0,
            )
            return
          }
          gest.current = {
            kind: 'armed-window',
            id: e.pointerId,
            win,
            x0: e.clientX,
            y0: e.clientY,
          }
        }
        return
      }
      // A FILLED bay arms; drag up pours, release clicks. An empty bay is
      // just a drawing of a window that is already on the desk.
      const tile = closestFrom(e.target, '.gen-tile[data-role="window"]')
      const tileWin = tile?.dataset.win
      if (tile?.dataset.filled === 'true' && api.current.isWinId(tileWin)) {
        gest.current = {
          kind: 'armed-tile',
          id: e.pointerId,
          win: tileWin,
          y0: e.clientY,
        }
        return
      }

      // Nothing in the DOM claimed it, so this is either bare bench or a
      // sheet in the air. The catch: a press on an airborne titlebar
      // takes t from whoever owned it (clock or spring) — mid-movie is
      // not a protected state, it is still a movable sheet.
      if (!api.current.anyAir) return
      const hit = topHit(e)
      if (!hit?.uv || 1 - hit.uv.y >= TITLEBAR_V) return
      const win = hit.object.userData.win
      if (!api.current.isWinId(win)) return
      const a = api.current.airOf(win)
      if (!a) return
      // Catching a sheet is picking it up: it comes to the front, the
      // same as pressing any window would.
      api.current.raise(win)
      a.drive.mode = 'grab'
      a.drive.grabT = a.drive.t
      beginGrip(
        e,
        win,
        a.drive,
        genieWarp(0.5, 0.5, a.drive.t, a.f.params).y,
        api.current.dirOf(win) === 'minimizing' ? 1 : 0,
      )
    }

    // A titlebar drag does nothing until it has travelled CLAIM_PX.
    const dragArmedWindow = (e: PointerEvent, g: ArmedWindow) => {
      const dx = e.clientX - g.x0
      const dy = e.clientY - g.y0
      if (Math.hypot(dx, dy) < CLAIM_PX) return
      // A titlebar drag has two jobs, and the drag's own direction
      // picks between them. Down is where the dock is, so a pull
      // within POUR_CONE of straight down hands the window to the
      // genie — the scene's signature gesture, and the one the
      // window's own copy tells you to try. Anything else moves the
      // window, which is what a titlebar does everywhere else. The
      // cone is narrow enough that "down and over" still repositions:
      // only a deliberate pull toward the dock pours.
      // Pouring or moving a window picks it up, so it comes to the front
      // even when the press began on a lamp, which does not raise it
      // (Genie.tsx).
      api.current.raise(g.win)
      if (dy > 0 && Math.abs(dx) <= dy * POUR_CONE) {
        if (api.current.beginGrabMinimize(g.win)) {
          const a = api.current.airOf(g.win)
          const at = claimSample(e, (s) => Math.hypot(s.clientX - g.x0, s.clientY - g.y0) >= CLAIM_PX)
          if (a) beginGrip(at, g.win, a.drive, genieWarp(0.5, 0.5, 0, a.f.params).y, 0, e)
        }
        return
      }
      const el = api.current.elOf(g.win)
      const desk = api.current.desk()
      if (!el || !desk) {
        gest.current = { kind: 'idle' }
        return
      }
      const before = api.current.posOf(g.win)
      const p = holdWindow(el, before)
      gest.current = {
        kind: 'move',
        id: g.id,
        win: g.win,
        el,
        x0: g.x0,
        y0: g.y0,
        before,
        past: pastDesk(el.getBoundingClientRect(), desk),
        ox: p.x,
        oy: p.y,
        lx: p.x,
        ly: p.y,
      }
      // Captured on the WINDOW, not the canvas: the canvas is
      // pointer-events:none whenever nothing is airborne, which is
      // most of the time a window gets dragged.
      try {
        el.setPointerCapture(g.id)
      } catch {
        /* a pointer that already ended cannot be captured — fine */
      }
      hold()
    }

    const onMove = (e: PointerEvent) => {
      if (!e.isTrusted) return
      const g = gest.current

      if (g.kind === 'armed-window' && e.pointerId === g.id) {
        dragArmedWindow(e, g)
      } else if (g.kind === 'armed-tile' && e.pointerId === g.id) {
        if (g.y0 - e.clientY >= CLAIM_PX && api.current.beginGrabRestore(g.win)) {
          const a = api.current.airOf(g.win)
          if (a) beginGrip(claimSample(e, (s) => g.y0 - s.clientY >= CLAIM_PX), g.win, a.drive, genieWarp(0.5, 0.5, 1, a.f.params).y, 1, e)
        }
      } else if (g.kind === 'move' && e.pointerId === g.id) {
        // Measured at each move against the desk as it is now: the desk may
        // shrink under a held window, and the old desk's bounds let the hand
        // carry it through the dock (GPT review, 2026-12-16). Kept as a range
        // of the hand's travel, so a hand past a bound comes back to it
        // before the window follows.
        const desk = api.current.desk()
        if (!desk) return
        const b = dragBounds(g.el.getBoundingClientRect(), desk, g.past)
        const tx = g.lx - g.ox
        const ty = g.ly - g.oy
        g.lx = g.ox + clamp(e.clientX - g.x0, tx + b.minX, tx + b.maxX)
        g.ly = g.oy + clamp(e.clientY - g.y0, ty + b.minY, ty + b.maxY)
        // Written straight to the element rather than through state. A
        // re-render per pointermove would rebuild the window's whole
        // subtree — and every OTHER window's, including any airborne
        // copy, which repaints and re-uploads a texture for each pixel
        // the hand travels. React hears about it once, on release.
        g.el.style.setProperty('--dx', `${g.lx}px`)
        g.el.style.setProperty('--dy', `${g.ly}px`)
      } else if (g.kind === 'grab' && e.pointerId === g.id) {
        followHand(e, g)
      }
    }

    // The desk may have changed under a held window, so the drop is fitted
    // to the desk it has now.
    const settleMove = (g: { win: WinId; el: HTMLElement; lx: number; ly: number }) => {
      const desk = api.current.desk()
      const at = desk ? dropWindow(g.el, desk, { x: g.lx, y: g.ly }) : { x: g.lx, y: g.ly }
      api.current.moveTo(g.win, at.x, at.y)
    }

    const commitGrab = (win: WinId, v: number) => {
      const a = api.current.airOf(win)
      if (!a) return
      a.drive.target = driveCommit(a.drive.t, v, DRIVE_DEFAULTS)
      a.drive.v = clamp(a.drive.v, -DRIVE_DEFAULTS.vMax, DRIVE_DEFAULTS.vMax)
      a.drive.mode = 'spring'
    }

    const onUp = (e: PointerEvent) => {
      if (!e.isTrusted) return
      const g = gest.current
      if (g.kind === 'idle' || e.pointerId !== g.id) return
      gest.current = { kind: 'idle' }
      if (g.kind === 'armed-tile') {
        // Never claimed: it was a click. The tile pours the window back.
        api.current.clickRestore(g.win, e.shiftKey)
        return
      }
      if (g.kind === 'move') {
        try {
          g.el.releasePointerCapture(g.id)
        } catch {
          /* already released */
        }
        release()
        settleMove(g)
        return
      }
      if (g.kind === 'grab') {
        endGrip(g.id)
        const a = api.current.airOf(g.win)
        if (!a) return
        Object.assign(a.drive, driveReleaseState(a.drive, g.gripT, (e.timeStamp - g.gripAt) / 1000))
        commitGrab(g.win, a.drive.v)
      }
    }

    const onCancel = (e: PointerEvent) => {
      const g = gest.current
      if (g.kind === 'idle' || e.pointerId !== g.id) return
      gest.current = { kind: 'idle' }
      if (g.kind === 'move') {
        release()
        settleMove(g)
        return
      }
      if (g.kind === 'grab') {
        endGrip(g.id)
        commitGrab(g.win, 0)
      }
    }

    // Escape abandons the gesture without committing it — the oldest
    // promise a drag makes anywhere, and the reason it is safe to start
    // one to see what happens. A move snaps back to the offset React
    // still believes in, so the abort writes the element and no state at
    // all, and fits it to the desk, which may have changed under the hand;
    // a scrub hands the sheet to the spring aimed at `home`.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const g = gest.current
      if (g.kind === 'idle') return
      gest.current = { kind: 'idle' }
      // Escape ends the gesture, so the pointer's release must not click
      // whatever lies under it: the lamp the press began on, the tile a
      // restore was aimed from, or the window the snap-back put there.
      swallowNextClick(g.id)
      if (g.kind === 'move') {
        try {
          g.el.releasePointerCapture(g.id)
        } catch {
          /* already released */
        }
        release()
        g.el.style.setProperty('--dx', `${g.before.x}px`)
        g.el.style.setProperty('--dy', `${g.before.y}px`)
        const desk = api.current.desk()
        if (desk) fitWindow(g.el, desk)
        return
      }
      if (g.kind === 'grab') {
        endGrip(g.id)
        const a = api.current.airOf(g.win)
        if (a) {
          a.drive.target = g.home
          a.drive.v = clamp(a.drive.v, -DRIVE_DEFAULTS.vMax, DRIVE_DEFAULTS.vMax)
          a.drive.mode = 'spring'
        }
      }
    }

    // The swallow takes that pointer's clicks and double-clicks. It ends at
    // the next press once that pointer is up, not on a timer, so it holds
    // however late after the release the click comes. A press by the same
    // pointer, or a touch that is the only finger down, ends it too: that
    // pointer's release was lost, outside the page (Gemini review,
    // 2026-12-16). A keyboard click
    // (detail 0) and another finger's click pass; a double-click carries no
    // pointer, so while the swallow holds it takes any finger's.
    let stopSwallowing = () => {}
    const swallowNextClick = (pointerId: number) => {
      stopSwallowing()
      let up = false
      const swallow = (e: MouseEvent) => {
        if (e.detail === 0 || ('pointerId' in e && e.pointerId !== pointerId)) return
        e.preventDefault()
        e.stopPropagation()
      }
      const ended = (e: PointerEvent) => {
        if (e.pointerId === pointerId) up = true
      }
      const pressed = (e: PointerEvent) => {
        if (up || e.pointerId === pointerId || (e.pointerType === 'touch' && e.isPrimary)) stop()
      }
      const stop = () => {
        window.removeEventListener('click', swallow, true)
        window.removeEventListener('dblclick', swallow, true)
        window.removeEventListener('pointerup', ended, true)
        window.removeEventListener('pointercancel', ended, true)
        window.removeEventListener('pointerdown', pressed, true)
        stopSwallowing = () => {}
      }
      stopSwallowing = stop
      window.addEventListener('click', swallow, true)
      window.addEventListener('dblclick', swallow, true)
      window.addEventListener('pointerup', ended, true)
      window.addEventListener('pointercancel', ended, true)
      window.addEventListener('pointerdown', pressed, true)
    }

    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onCancel, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onCancel, true)
      window.removeEventListener('keydown', onKey, true)
      stopSwallowing()
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
  }, [api, renderer])
  return null
}
