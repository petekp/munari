// @vitest-environment happy-dom — happy-dom is a root devDependency (package.json)

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearPointerState,
  forwardPointer,
  guardPointerCapture,
  releasedSample,
  silenceHoverMove,
  trackDrag,
} from '@munari/core'
import {
  ROOT,
  box,
  uvOf,
  root,
  trigger,
  log,
  TRIGGER_BOX,
  pointerSample,
  typesAt,
  settle,
  trusted,
  installForwardFixture,
} from './forwardFixture'

installForwardFixture()

describe('silencing the trusted canvas move', () => {
  // The counterpart of the departure burst: the forwarder tells the true
  // story with synthetic events, so the native canvas move — screen
  // coordinates, target CANVAS — must not ALSO reach document-level
  // listeners that reason about coordinates (Radix's tooltip grace tracker
  // closes any tooltip the moment it sees one). Hover moves are silenced;
  // drag moves must keep bubbling — OrbitControls listens at document for
  // the duration of a drag.

  function nativeMoveThrough(buttons: number) {
    // A stand-in canvas inside the page, with the same listener topology as
    // the app: silencer at the canvas's host, coordinate reasoner at document.
    const host = document.createElement('div')
    document.body.append(host)
    let reached = 0
    const reasoner = () => reached++
    document.addEventListener('pointermove', reasoner)
    host.addEventListener('pointermove', silenceHoverMove)
    host.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons }))
    document.removeEventListener('pointermove', reasoner)
    host.remove()
    return reached
  }

  it('a hover move stops at the canvas', () => {
    expect(nativeMoveThrough(0)).toBe(0)
  })

  it('a drag move still reaches document', () => {
    expect(nativeMoveThrough(1)).toBe(1)
  })
})

describe('the document-capture drag arbiter', () => {
  let canvas: HTMLCanvasElement
  let release: () => void
  const at = uvOf(...TRIGGER_BOX)

  beforeEach(() => {
    canvas = document.createElement('canvas')
    document.body.append(canvas)
    release = trackDrag()
  })
  afterEach(() => {
    // A forwarded release clears the module's surfaceDrag flag between tests.
    forwardPointer(root, at.u, at.v, 'up')
    release()
  })

  function canvasMove(init: PointerEventInit, relay = true) {
    const e = new PointerEvent('pointermove', {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      ...init,
    })
    canvas.dispatchEvent(relay ? trusted(e) : e)
    return e
  }

  it('carries the caller-supplied buttons state on forwarded moves', () => {
    // Held-button moves only forward inside a surface drag (a held button
    // with no drag of ours live is a foreign capture — see the silence
    // describe below), so the drag is opened first.
    const seen: number[] = []
    trigger.addEventListener('pointermove', (e) => seen.push(e.buttons))
    forwardPointer(root, at.u, at.v, 'move')
    forwardPointer(root, at.u, at.v, 'down')
    forwardPointer(root, at.u, at.v, 'move', pointerSample({ buttons: 1 }))
    expect(seen).toEqual([0, 1])
  })

  it('prevents trusted canvas moves while a surface drag is live', () => {
    forwardPointer(root, at.u, at.v, 'down')
    const e = canvasMove({ buttons: 1 })
    expect(e.defaultPrevented).toBe(true)
  })

  it('leaves buttonless, synthetic, and non-canvas moves untouched', () => {
    forwardPointer(root, at.u, at.v, 'down')
    // No button held — a plain hover travelling over the canvas.
    expect(canvasMove({ buttons: 0 }).defaultPrevented).toBe(false)
    // Synthetic — the forwarder's own dispatches must not be eaten.
    expect(canvasMove({ buttons: 1 }, false).defaultPrevented).toBe(false)
    // Trusted with a button, but not aimed at a canvas.
    const off = new PointerEvent('pointermove', { bubbles: true, cancelable: true, buttons: 1 })
    document.body.dispatchEvent(trusted(off))
    expect(off.defaultPrevented).toBe(false)
  })

  it('keeps each Surface drag live when another pointer presses and releases', () => {
    const otherRoot = document.createElement('div')
    const otherButton = document.createElement('button')
    otherRoot.append(otherButton)
    document.body.append(otherRoot)
    box(otherRoot, ROOT.left, ROOT.top, ROOT.right, ROOT.bottom)
    box(otherButton, ...TRIGGER_BOX)
    const first = pointerSample({ pointerId: 23, buttons: 1 })
    const second = pointerSample({ pointerId: 24, buttons: 1 })
    const heard: number[] = []
    trigger.addEventListener('pointermove', (event) => heard.push(event.pointerId))

    forwardPointer(root, at.u, at.v, 'down', first)
    forwardPointer(otherRoot, at.u, at.v, 'down', second)
    forwardPointer(root, at.u, at.v, 'move', first)
    expect(canvasMove({ pointerId: first.pointerId, buttons: 1 }).defaultPrevented).toBe(true)
    expect(canvasMove({ pointerId: second.pointerId, buttons: 1 }).defaultPrevented).toBe(true)

    forwardPointer(otherRoot, at.u, at.v, 'up', releasedSample(second))
    forwardPointer(root, at.u, at.v, 'move', first)
    expect(canvasMove({ pointerId: first.pointerId, buttons: 1 }).defaultPrevented).toBe(true)
    expect(canvasMove({ pointerId: second.pointerId, buttons: 1 }).defaultPrevented).toBe(false)

    forwardPointer(root, at.u, at.v, 'cancel', releasedSample(first))
    expect(heard).toEqual([first.pointerId, first.pointerId])
    expect(canvasMove({ pointerId: first.pointerId, buttons: 1 }).defaultPrevented).toBe(false)
  })

  it('stands down after a forwarded release', () => {
    forwardPointer(root, at.u, at.v, 'down')
    forwardPointer(root, at.u, at.v, 'up')
    expect(canvasMove({ buttons: 1 }).defaultPrevented).toBe(false)
  })

  it('stands down on a trusted release anywhere', () => {
    forwardPointer(root, at.u, at.v, 'down')
    // The pointer went up over the floor — no Surface handler ever hears it.
    document.body.dispatchEvent(
      trusted(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 })),
    )
    expect(canvasMove({ buttons: 1 }).defaultPrevented).toBe(false)
  })

  it('clicks at the release when a departure was announced during the press', async () => {
    let clicks = 0
    trigger.addEventListener('click', () => clicks++)
    forwardPointer(root, at.u, at.v, 'down')
    clearPointerState(root)
    document.body.dispatchEvent(trusted(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 })))
    await Promise.resolve()
    forwardPointer(root, at.u, at.v, 'up')
    expect(clicks).toBe(1)
  })

  it('defers a departure while the drag is live and unwinds it on release', async () => {
    forwardPointer(root, at.u, at.v, 'down')
    // Mid-drag, something announces the pointer left the surface. Capture
    // semantics: no boundary events, and above all no buttons:0 burst moves
    // — the signal a drag consumer reads as "released".
    clearPointerState(root)
    await settle()
    expect(typesAt('trigger')).not.toContain('pointerleave')
    expect(log.filter((l) => l.at === 'document' && l.type === 'pointermove' && l.x < 0)).toEqual([])

    // The release unwinds the deferred departure: leave, then the burst.
    forwardPointer(root, at.u, at.v, 'up')
    await settle()
    expect(typesAt('trigger')).toContain('pointerleave')
    expect(
      log.filter((l) => l.at === 'document' && l.type === 'pointermove' && l.x < 0).length,
    ).toBeGreaterThan(0)
  })
})

describe('a foreign drag silences the forwarder', () => {
  // The measured bug (measured 2026-08-02): OrbitControls attaches a
  // document-level pointermove listener for exactly the duration of its drag
  // and does raw clientX/Y delta math on whatever arrives. An orbit drag that
  // began on empty space kept hovering panels as they swept under the cursor,
  // so a panel-edge crossing mid-drag fed that listener a departure burst at
  // (−16, −16), poisoned its rotate anchor, and the next real 10px pointer move
  // moved the controlled view. Capture semantics are the fix: a held
  // button that is not OUR drag is someone else's capture, and a captured
  // pointer reports to nobody else.
  const at = uvOf(...TRIGGER_BOX)

  it('forwards nothing for a held-button move that began outside every surface', () => {
    log.length = 0
    expect(forwardPointer(root, at.u, at.v, 'move', pointerSample({ buttons: 1 }))).toBeNull()
    expect(log).toHaveLength(0)
    expect(trigger.hasAttribute('data-hover')).toBe(false)
  })

  it('so a later exit has no hover to depart from — no leave, no burst', async () => {
    forwardPointer(root, at.u, at.v, 'move', pointerSample({ buttons: 1 })) // crossing ONTO the panel, mid-orbit
    log.length = 0
    clearPointerState(root) // crossing OFF it
    await settle()
    expect(log).toHaveLength(0)
  })

  it('our own drag still forwards its held-button moves', () => {
    forwardPointer(root, at.u, at.v, 'down')
    log.length = 0
    expect(
      forwardPointer(root, at.u, at.v, 'move', pointerSample({ buttons: 1 })),
    ).not.toBeNull()
    expect(typesAt('trigger')).toContain('pointermove')
    forwardPointer(root, at.u, at.v, 'up')
  })

  it('hover forwarding resumes once the foreign button comes up', () => {
    forwardPointer(root, at.u, at.v, 'move', pointerSample({ buttons: 1 }))
    expect(trigger.hasAttribute('data-hover')).toBe(false)
    forwardPointer(root, at.u, at.v, 'move', pointerSample({ buttons: 0 }))
    expect(trigger.hasAttribute('data-hover')).toBe(true)
  })
})

describe('the pointer-capture guard', () => {
  function guardedContent() {
    const host = document.createElement('div')
    const child = document.createElement('div')
    host.append(child)
    document.body.append(host)
    const captured = new Set<number>()
    child.releasePointerCapture = (id) => { captured.delete(id) }
    const send = (type: string, pointerId: number) => new PointerEvent(type, { bubbles: true, pointerId })
    return {
      unguard: guardPointerCapture(host),
      browser: (type: string, pointerId = 7) => child.dispatchEvent(trusted(send(type, pointerId))),
      relay: (type: string, pointerId = 7) => child.dispatchEvent(send(type, pointerId)),
      keepsCapture(pointerId = 7) {
        captured.add(pointerId)
        child.dispatchEvent(trusted(send('gotpointercapture', pointerId)))
        return captured.has(pointerId)
      },
    }
  }

  it('gives back a capture of a press the relay made, and detaches cleanly', () => {
    const content = guardedContent()
    content.relay('pointerdown')
    expect(content.keepsCapture()).toBe(false)
    expect(content.keepsCapture()).toBe(false)
    content.unguard()
    expect(content.keepsCapture()).toBe(true)
  })

  it('leaves the content a press the browser gave it, until the release', () => {
    const content = guardedContent()
    content.browser('pointerdown')
    expect(content.keepsCapture()).toBe(true)
    expect(content.keepsCapture(8)).toBe(false)
    content.browser('pointerup')
    expect(content.keepsCapture()).toBe(false)
  })

  it('gives back a capture asked for after the release landed outside the content', () => {
    const content = guardedContent()
    content.browser('pointerdown')
    document.body.dispatchEvent(trusted(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 })))
    expect(content.keepsCapture()).toBe(false)
  })

  it('goes by the newest press when the last release was not heard', () => {
    const content = guardedContent()
    content.browser('pointerdown')
    content.relay('pointerdown')
    expect(content.keepsCapture()).toBe(false)
  })
})
