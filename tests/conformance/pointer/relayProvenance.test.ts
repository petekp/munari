// @vitest-environment happy-dom — happy-dom is a root devDependency (package.json)

import { describe, expect, it } from 'vitest'
import {
  clearPointerState,
  forwardPointer,
  forwardWheel,
  isRelayed,
  nudgeSelect,
} from '@munari/core'
import {
  uvOf,
  root,
  log,
  TRIGGER_BOX,
  SIBLING_BOX,
  typesAt,
  settle,
  installForwardFixture,
} from './forwardFixture'

installForwardFixture()

describe('provenance: every retelling is branded, and keeps bubbling', () => {
  // Two contracts, tested together because they are two halves of one
  // design:
  //
  // BUBBLE: the relays MUST reach document-level listeners — Radix's
  // grace areas and dismissal heuristics live there. Any future
  // "simplification" that stops their propagation reverts inc 2a's tooltip
  // bug in every consumer at once. If this test starts failing on the
  // document assertions, that is what happened.
  //
  // BRAND: every synthetic event leaves the library through relay(), which
  // stamps it. `isTrusted` is the consumer's default guard (the platform's
  // own, unforgeable); `isRelayed` is the complement for consumers whose
  // legitimate input is untrusted and who must reject specifically our
  // voice. A dispatch site that bypasses relay() breaks the completeness of
  // that answer — this test is the tripwire.
  const at = uvOf(...TRIGGER_BOX)
  const next = uvOf(...SIBLING_BOX)

  function heardAtDocument() {
    const heard: { type: string; relayed: boolean; trusted: boolean }[] = []
    const types = ['pointermove', 'pointerdown', 'pointerup', 'click', 'pointerout', 'pointerover', 'wheel', 'change']
    // `e.isTrusted === true`, not `e.isTrusted`: happy-dom leaves the
    // property undefined on constructed events where a browser says false.
    // The consumer guard is falsy-based (`if (!e.isTrusted) return`), so the
    // strict comparison records exactly what that guard would decide.
    const on = (e: Event) =>
      heard.push({ type: e.type, relayed: isRelayed(e), trusted: e.isTrusted === true })
    for (const t of types) document.addEventListener(t, on)
    return {
      heard,
      done: () => {
        for (const t of types) document.removeEventListener(t, on)
      },
    }
  }

  it('the whole relayed vocabulary reaches document, branded and untrusted', async () => {
    const doc = heardAtDocument()

    forwardPointer(root, at.u, at.v, 'move') // hover retelling + boundary
    forwardPointer(root, next.u, next.v, 'move') // crossing: out/over
    forwardPointer(root, at.u, at.v, 'down')
    forwardPointer(root, at.u, at.v, 'up') // up + click
    forwardWheel(root, at.x, at.y, { deltaX: 0, deltaY: 10 })
    clearPointerState(root) // departure burst
    await settle()

    doc.done()
    const types = new Set(doc.heard.map((h) => h.type))
    for (const expected of ['pointermove', 'pointerdown', 'pointerup', 'click', 'pointerout', 'pointerover', 'wheel'])
      expect(types, `${expected} must keep bubbling to document`).toContain(expected)
    for (const h of doc.heard) {
      expect(h.relayed, `${h.type} left the library unbranded`).toBe(true)
      expect(h.trusted).toBe(false)
    }
  })

  it('a select nudge brands its change event too', () => {
    const select = document.createElement('select')
    for (const v of ['a', 'b']) {
      const o = document.createElement('option')
      o.value = v
      select.append(o)
    }
    root.append(select)
    const doc = heardAtDocument()
    nudgeSelect(select)
    expect(select.value).toBe('b')
    doc.done()
    expect(doc.heard).toEqual([{ type: 'change', relayed: true, trusted: false }])
  })

  it('the non-bubbling half stays non-bubbling', () => {
    // leave/enter say "the pointer left ME" — a claim only the crossed
    // elements may make. Branding must not have changed their reach.
    forwardPointer(root, at.u, at.v, 'move')
    log.length = 0
    forwardPointer(root, next.u, next.v, 'move')
    expect(typesAt('document')).not.toContain('pointerleave')
    expect(typesAt('document')).not.toContain('pointerenter')
  })

  it('events from elsewhere are not relayed', () => {
    const plain = new PointerEvent('pointermove', { bubbles: true })
    expect(isRelayed(plain)).toBe(false)
    document.body.dispatchEvent(plain)
    expect(isRelayed(plain)).toBe(false)
  })
})
