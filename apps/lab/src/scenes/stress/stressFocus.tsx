// Stress focus — keyboard focus moved across many scene Surfaces and a Dial
// as fast as the keys can be sent, with camera reframes and nudges in flight.
//
// The law: DOM focus is the scene's focus (docs/focus.md). After every key
// the focused element belongs to the group the last event names, Tab walks the
// authored ring forward and Shift+Tab backward and both wrap, an arrow moves
// to the neighbour its direction points at and the opposite arrow retraces,
// Enter engages a group and Escape releases it, then ascends to the canvas,
// then reaches the scene. A reframe is requested exactly for a focused object
// that is less than half visible and does not cover the viewport center, and
// a no-candidate arrow nudges the view only when the registered policy says
// the view can move, never moving focus. The Dial's slider proxy keeps the
// value it reports in its ARIA attributes.
//
// The fault it exists for: focus is derived from `document.activeElement`
// rather than stored, so a key that lands while the previous focus move is
// still settling can leave an event, a remembered cursor or an engaged flag
// describing a group the document no longer shows. A burst of presses, each
// handled in the same task as the one before, is how that shows.
//
// Ownership: the harness judges; this section owns the fixture and its
// checks. Keys are synthetic `KeyboardEvent`s dispatched on the focused
// element, because the gate sends no trusted keyboard input (run.mjs
// exposes click and move only): they exercise FocusScene's own key routing,
// not the browser's native Tab traversal inside a Surface, which a single
// control per card leaves nothing to traverse.

import { useEffect, useMemo, useRef, useState } from 'react'
import { SurfaceCanvas } from '@petepetrash/munari'
import { useStressScript, type StressContext, type StressSectionProps } from './stressHarness'
import { checkDial, checkEngage, checkTweening } from './stressFocusEngageChecks'
import { CANVAS_ID, DIAL_ID, FAR_ID, READY_LIMIT_MS, createLog, layoutFor, type Rig } from './stressFocusModel'
import { checkArrows, checkNavPolicy, checkReframes, checkTabBackward, checkTabForward } from './stressFocusRingChecks'
import { FocusFixture } from './stressFocusScene'

export const CHECKS = [
  'canvas ready',
  'Tab walks the authored ring forward, wrapping, and every event names the focused element',
  'Shift+Tab walks the ring backward, wrapping',
  'arrows move to the neighbour in their direction and the opposite arrow retraces',
  'a no-candidate arrow nudges only when the policy can move and never moves focus',
  'a reframe is requested exactly for the focused objects that are less than half visible',
  'Enter engages a group, Escape releases it, ascends to the canvas and then reaches the scene',
  'focus follows the ring while the camera tweens toward each reframe',
  'the Dial slider proxy reports its value and jumps to its ends',
] as const

// Chrome sends no focus events to a window without the keyboard, so no event
// reaches the scene and every check here would fail. A window that lost the
// keyboard partway missed events too, even if it has it back.
function useKeyboardContext(ctx: StressContext): StressContext {
  const missedEvents = useRef(!document.hasFocus())
  useEffect(() => {
    const onBlur = () => { missedEvents.current = true }
    window.addEventListener('blur', onBlur)
    return () => window.removeEventListener('blur', onBlur)
  }, [])
  return useMemo(() => ({
    ...ctx,
    check(name, pass, detail) {
      const judged = pass || !missedEvents.current
      if (judged) ctx.check(name, pass, detail)
      else ctx.unverified(name, `this window lost the keyboard, so Chrome sent it no focus events; run it again and keep this window in front (${detail})`)
    },
  }), [ctx])
}

// ── section ────────────────────────────────────────────────────────────

export default function FocusSection({ ctx: pageCtx, finish }: StressSectionProps) {
  const ctx = useKeyboardContext(pageCtx)
  const layout = useMemo(() => layoutFor(ctx.pressure), [ctx.pressure])
  const log = useMemo(createLog, [])
  const wrapper = useRef<HTMLDivElement>(null)
  const [mounted, setMounted] = useState(false)
  useEffect(() => { setMounted(true) }, [])

  useStressScript(ctx, finish, async () => {
    const canvas = () => wrapper.current?.querySelector('canvas') ?? null
    const rig: Rig = { ctx, layout, log, canvas }
    const ready = await ctx.until(() => {
      const ids = [...layout.ring.slice(0, 1), FAR_ID, DIAL_ID]
      return log.focusUnit !== null && ids.every((id) => log.focusUnit?.(id))
    }, READY_LIMIT_MS)
    ctx.check('canvas ready', ready, ready ? `${layout.ring.length} focus groups registered` : `no focus groups in ${READY_LIMIT_MS} ms`)
    if (!ready) return
    await checkTabForward(rig)
    await checkTabBackward(rig)
    await checkArrows(rig)
    await checkNavPolicy(rig)
    checkReframes(rig)
    await checkEngage(rig)
    await checkTweening(rig)
    await checkDial(rig)
  })

  return (
    <div ref={wrapper} className="stress-grid">
      {mounted && (
        <SurfaceCanvas id={CANVAS_ID} frameloop="demand" pointerMode="surfaces" softwareRendering="allow" style={{ position: 'fixed', inset: 0 }}>
          <FocusFixture layout={layout} log={log} />
        </SurfaceCanvas>
      )}
    </div>
  )
}
