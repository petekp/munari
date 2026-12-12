// @vitest-environment happy-dom
import { act, createElement as h, Fragment, useLayoutEffect } from 'react'
import { createRoot, unmountComponentAtNode, useThree } from '@react-three/fiber'
import { WebGPURenderer } from 'three/webgpu'
import { afterEach, expect, it } from 'vitest'
import { spawnBody } from './gravityLaw'
import { GravityWorld, type GravitySceneState } from './gravityWorld'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

class SilentRenderer extends WebGPURenderer {
  override render() {}
  override setSize() {
    return this
  }
  override setPixelRatio() {}
}

const canvasRect = { left: -30, top: -50, width: 800, height: 600 }
const canvases: HTMLCanvasElement[] = []

afterEach(async () => {
  for (const canvas of canvases.splice(0)) await act(async () => unmountComponentAtNode(canvas))
  document.body.innerHTML = ''
})

it('has the frustum on the canvas and a word pulled before mount in canvas coordinates by the first commit', async () => {
  const canvas = document.createElement('canvas')
  Object.defineProperty(canvas, 'getBoundingClientRect', { value: () => DOMRect.fromRect({ x: canvasRect.left, y: canvasRect.top, width: canvasRect.width, height: canvasRect.height }) })
  document.body.append(canvas)
  canvases.push(canvas)
  const state: GravitySceneState = { flights: new Map(), wake: () => {}, held: null, reduced: false }
  const body = spawnBody(0, { x: 0, y: 0, w: 40, h: 20 }, { vx: 0, vy: 0 }, 0)
  const clientX = body.x
  state.flights.set(0, { body, width: 40, height: 20, presented: false, returning: false, clientSpace: true })
  const firstCommit: { right: number; bodyX: number | undefined }[] = []
  function FirstCommitProbe() {
    const camera = useThree((root) => root.camera)
    useLayoutEffect(() => {
      firstCommit.push({ right: 'isOrthographicCamera' in camera ? camera.right : Number.NaN, bodyX: state.flights.get(0)?.body.x })
    }, [camera])
    return null
  }
  const root = createRoot(canvas)
  await act(async () => {
    await root.configure({ gl: new SilentRenderer({ canvas, forceWebGL: true }), orthographic: true, frameloop: 'never', size: { ...canvasRect } })
  })
  await act(async () => {
    root.render(h(Fragment, null, h(GravityWorld, { state }), h(FirstCommitProbe)))
  })
  expect(firstCommit).toEqual([{ right: canvasRect.width, bodyX: clientX - canvasRect.left }])
})
