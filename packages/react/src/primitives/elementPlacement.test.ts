// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { elementPlacementRefusal } from './elementPlacement'

afterEach(() => document.body.replaceChildren())

function placed(html: string): ReturnType<typeof elementPlacementRefusal> {
  document.body.innerHTML = html
  const element = document.querySelector('#element')
  const canvas = document.querySelector('#canvas')
  if (!element || !canvas) throw new Error('the markup needs #element and #canvas')
  return elementPlacementRefusal(element, canvas)
}

it('refuses an element in a scroll container the canvas does not scroll with', () => {
  expect(placed('<div style="overflow-y: auto; height: 40px"><p id="element">a</p></div><canvas id="canvas"></canvas>')).toBe('placement-scroll')
})

it('draws an element whose scroll container holds the canvas too', () => {
  expect(placed('<div style="overflow-y: auto; height: 40px"><p id="element">a</p><canvas id="canvas"></canvas></div>')).toBeNull()
})

it('draws an absolutely positioned element whose containing block sits outside the scroll container', () => {
  expect(placed('<div style="overflow-y: auto; height: 40px"><p id="element" style="position: absolute">a</p></div><canvas id="canvas"></canvas>')).toBeNull()
})

it('refuses an element in the page under a fixed canvas, which the page scrolls apart from', () => {
  expect(placed('<p id="element">a</p><canvas id="canvas" style="position: fixed"></canvas>')).toBe('placement-scroll')
})

it('draws an element inside a fixed box that holds the canvas too', () => {
  expect(placed('<div style="position: fixed"><p id="element">a</p><canvas id="canvas"></canvas></div>')).toBeNull()
})

it('refuses a rotated ancestor and draws a scaled one', () => {
  expect(placed('<div style="transform: matrix(0.8, 0.6, -0.6, 0.8, 0, 0)"><p id="element">a</p></div><canvas id="canvas"></canvas>')).toBe('placement-transform')
  expect(placed('<div style="transform: matrix(2, 0, 0, 2, 0, 0)"><p id="element">a</p></div><canvas id="canvas"></canvas>')).toBeNull()
})

it('refuses opacity on an ancestor the canvas does not share and draws it on one it does', () => {
  expect(placed('<div style="opacity: 0.5"><p id="element">a</p></div><canvas id="canvas"></canvas>')).toBe('placement-effect')
  expect(placed('<div style="opacity: 0.5"><p id="element">a</p><canvas id="canvas"></canvas></div>')).toBeNull()
})
