// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { drawsInView, scrollCarries, scrolledOver } from './canvasScroll'

const WINDOW = { width: 1000, height: 800 }

beforeEach(() => {
  vi.stubGlobal('innerWidth', WINDOW.width)
  vi.stubGlobal('innerHeight', WINDOW.height)
})
afterEach(() => vi.unstubAllGlobals())

function elementAt(box: DOMRect, ...children: Element[]): Element {
  const element = document.createElement('div')
  element.getBoundingClientRect = () => box
  element.append(...children)
  return element
}

it('takes a scroll of the page, or of a box around the canvas, as one that carries it', () => {
  const canvas = document.createElement('canvas')
  const around = elementAt(new DOMRect(0, 0, 500, 500), canvas)
  const over = elementAt(new DOMRect(0, 0, 500, 500))
  expect(scrollCarries(document, canvas)).toBe(true)
  expect(scrollCarries(around, canvas)).toBe(true)
  expect(scrollCarries(over, canvas)).toBe(false)
})

it('takes a scrolled box as over the canvas only where the two overlap', () => {
  const canvasBox = new DOMRect(100, 100, 200, 200)
  expect(scrolledOver(elementAt(new DOMRect(250, 250, 400, 400)), canvasBox)).toBe(true)
  expect(scrolledOver(elementAt(new DOMRect(300, 100, 400, 400)), canvasBox)).toBe(false)
  expect(scrolledOver(elementAt(new DOMRect(100, 0, 400, 100)), canvasBox)).toBe(false)
})

it('draws a change outside the window once, when the canvas is back', () => {
  const canvas = { missed: false }
  const inWindow = new DOMRect(0, 700, 300, 300)
  const below = new DOMRect(0, 800, 300, 300)
  expect(drawsInView(canvas, inWindow, () => false)).toBe(false)
  expect(drawsInView(canvas, below, () => true)).toBe(false)
  expect(drawsInView(canvas, below, () => false)).toBe(false)
  expect(drawsInView(canvas, inWindow, () => false)).toBe(true)
  canvas.missed = false
  expect(drawsInView(canvas, inWindow, () => false)).toBe(false)
  expect(drawsInView(canvas, inWindow, () => true)).toBe(true)
})
