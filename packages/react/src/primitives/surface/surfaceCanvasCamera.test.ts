import { OrthographicCamera, PerspectiveCamera } from 'three'
import { expect, it } from 'vitest'
import { surfaceCanvasCamera } from './surfaceCanvasCamera'

it('starts a perspective camera at 42 degrees and keeps its other options', () => {
  expect(surfaceCanvasCamera(undefined, undefined)).toEqual({ fov: 42 })
  expect(surfaceCanvasCamera({ position: [0, 0, 9] }, false)).toEqual({ position: [0, 0, 9], fov: 42 })
  expect(surfaceCanvasCamera({ position: [0, 0, 9], fov: 75 }, false)).toEqual({ position: [0, 0, 9], fov: 75 })
})

it('hands over orthographic options and an app camera unchanged', () => {
  const own = new PerspectiveCamera(60)
  const flat = new OrthographicCamera()
  expect(surfaceCanvasCamera(own, undefined)).toBe(own)
  expect(own.fov).toBe(60)
  expect(surfaceCanvasCamera(flat, undefined)).toBe(flat)
  expect(surfaceCanvasCamera({ zoom: 2 }, true)).toEqual({ zoom: 2 })
  expect(surfaceCanvasCamera(undefined, true)).toBeUndefined()
})
