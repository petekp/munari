// @vitest-environment happy-dom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { DomPaintReceipt, SourceUvRect, SurfaceAnchorReading } from '@munari/core'
import { useSurfaceAnchorScope, type SurfaceAnchorScope } from './surfaceAnchorScope'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  flushSync(() => root.unmount())
  container.remove()
})

function mountScope(): SurfaceAnchorScope {
  let scope: SurfaceAnchorScope | null = null
  function Probe() {
    scope = useSurfaceAnchorScope()
    return null
  }
  flushSync(() => root.render(createElement(Probe)))
  if (!scope) throw new Error('the probe component did not render a scope')
  return scope
}

const RECT: SourceUvRect = { uMin: 0.1, vMin: 0.1, uMax: 0.2, vMax: 0.2, cssWidth: 10, cssHeight: 10 }

let reads = 0
const measured = (boxes: Readonly<Record<string, SourceUvRect>>): SurfaceAnchorReading => ({ status: 'measured', boxes })
const UNMEASURED: SurfaceAnchorReading = { status: 'unmeasured' }
const INVALID: SurfaceAnchorReading = { status: 'invalid' }

function paint(anchors: SurfaceAnchorReading, width = 200, sourceId = 1): DomPaintReceipt {
  reads += 1
  return {
    frame: { sourceId, generation: reads },
    paintedSize: [width, 100],
    anchors,
    storeSize: [width, 100],
    boxStore: [width, 100],
    changesDuringPaint: 0,
    read: reads,
    readAt: null,
  }
}

function countNotices(scope: SurfaceAnchorScope) {
  const notices = { count: 0 }
  scope.subscribe(() => { notices.count += 1 })
  return notices
}

it('keeps the committed receipt when the drawn paint could not place its anchors', () => {
  const scope = mountScope()
  scope.require('knob')
  const flat = paint(measured({ knob: RECT }))
  scope.noteDrawn(flat)
  expect(scope.paint()).toBe(flat)

  const notices = countNotices(scope)
  scope.noteDrawn(paint(UNMEASURED, 240))
  scope.noteDrawn(paint(UNMEASURED, 260))
  expect(scope.paint()).toBe(flat)
  expect(notices.count).toBe(0)
})

it('moves to the next drawn paint that measured a complete set', () => {
  const scope = mountScope()
  scope.require('knob')
  scope.noteDrawn(paint(measured({ knob: RECT })))
  scope.noteDrawn(paint(UNMEASURED, 240))
  const parked = paint(measured({ knob: RECT }), 260)
  const notices = countNotices(scope)
  scope.noteDrawn(parked)
  expect(scope.paint()).toBe(parked)
  expect(notices.count).toBe(1)
})

it('clears the committed receipt when the drawn set lacks a required key', () => {
  const scope = mountScope()
  scope.require('knob')
  scope.require('screw')
  scope.noteDrawn(paint(measured({ knob: RECT, screw: RECT })))
  const notices = countNotices(scope)
  scope.noteDrawn(paint(measured({ knob: RECT }), 240))
  expect(scope.paint()).toBeNull()
  expect(notices.count).toBe(1)
})

it('clears a held receipt when a newly required key is missing from it', () => {
  const scope = mountScope()
  scope.require('knob')
  scope.noteDrawn(paint(measured({ knob: RECT })))
  scope.noteDrawn(paint(UNMEASURED, 240))
  const notices = countNotices(scope)
  scope.require('screw')
  expect(scope.paint()).toBeNull()
  expect(notices.count).toBe(1)
})

it('restores the held receipt when the key that cleared it is released', () => {
  const scope = mountScope()
  scope.require('knob')
  const flat = paint(measured({ knob: RECT }))
  scope.noteDrawn(flat)
  scope.noteDrawn(paint(UNMEASURED, 240))
  const release = scope.require('screw')
  release()
  expect(scope.paint()).toBe(flat)
})

it('commits the last measured set once a key it lacked is released under a paint that could not place its anchors', () => {
  const scope = mountScope()
  scope.require('knob')
  const release = scope.require('screw')
  const flat = paint(measured({ knob: RECT }))
  scope.noteDrawn(flat)
  scope.noteDrawn(paint(UNMEASURED, 240))
  release()
  expect(scope.paint()).toBe(flat)
})

it('clears the committed receipt when no paint is drawn', () => {
  const scope = mountScope()
  scope.require('knob')
  scope.noteDrawn(paint(measured({ knob: RECT })))
  scope.noteDrawn(null)
  expect(scope.paint()).toBeNull()
})

it('clears the committed receipt when the drawn content yields no set', () => {
  const scope = mountScope()
  scope.require('knob')
  scope.noteDrawn(paint(measured({ knob: RECT })))
  const notices = countNotices(scope)
  scope.noteDrawn(paint(INVALID))
  expect(scope.paint()).toBeNull()
  expect(notices.count).toBe(1)
})

it('stays clear through a paint with no placement after invalid content, until a set is measured', () => {
  const scope = mountScope()
  scope.require('knob')
  scope.noteDrawn(paint(measured({ knob: RECT })))
  scope.noteDrawn(paint(INVALID))
  scope.noteDrawn(paint(UNMEASURED, 240))
  expect(scope.paint()).toBeNull()
  const flat = paint(measured({ knob: RECT }), 260)
  scope.noteDrawn(flat)
  expect(scope.paint()).toBe(flat)
})

it('clears the committed receipt when a new source\'s first drawn paint could not place its anchors', () => {
  const scope = mountScope()
  scope.require('knob')
  scope.noteDrawn(paint(measured({ knob: RECT })))
  scope.noteDrawn(paint(UNMEASURED, 200, 2))
  expect(scope.paint()).toBeNull()
})
