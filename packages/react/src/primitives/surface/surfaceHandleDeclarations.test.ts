// @vitest-environment happy-dom
import { createElement, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountSurfaceHost, surfaceHost, resetSurfaceHosts } from './surfaceHostRegistry'
import { SurfaceRoot } from './SurfaceRoot'
import { useSurfaceRoot } from './surfaceContext'

const IDLE_RUNTIME = { invalidate() {}, placeChanged() {}, setBusy() {}, canvas: null, viewport: () => null }

function PageDeclaration() {
  const { store } = useSurfaceRoot('PageDeclaration')
  useLayoutEffect(() => store.declarePresentation('page'), [store])
  return null
}

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false

let container: HTMLDivElement

beforeEach(() => {
  class WithDrawElementImage { drawElementImage() {} }
  vi.stubGlobal('CanvasRenderingContext2D', WithDrawElementImage)
  container = document.createElement('div')
  document.body.append(container)
})

afterEach(() => {
  resetSurfaceHosts()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  container.remove()
})

describe('presentation declarations', () => {
  const afterDeclarations = async () => {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
  }

  it('reports a missing page presentation without waiting for a renderer frame', async () => {
    const errors: Error[] = []
    const root = createRoot(container)
    flushSync(() =>
      root.render(createElement(SurfaceRoot, { renderIn: 'page', onError: (error) => errors.push(error) })),
    )
    await afterDeclarations()
    expect(errors.map((error) => error.message)).toEqual([
      'Surface requested page but declared no <Surface.HTML>.',
    ])
    flushSync(() => root.unmount())
  })

  it('accepts a page declaration committed in the same tree', async () => {
    const errors: Error[] = []
    const root = createRoot(container)
    flushSync(() =>
      root.render(
        createElement(
          SurfaceRoot,
          { renderIn: 'page', onError: (error) => errors.push(error) },
          createElement(PageDeclaration),
        ),
      ),
    )
    await afterDeclarations()
    expect(errors).toEqual([])
    flushSync(() => root.unmount())
  })

  it('reports a missing scene declaration after the host becomes available', async () => {
    const errors: Error[] = []
    const root = createRoot(container)
    flushSync(() =>
      root.render(
        createElement(
          SurfaceRoot,
          { renderIn: 'canvas', onError: (error) => errors.push(error) },
          createElement(PageDeclaration),
        ),
      ),
    )
    await afterDeclarations()
    expect(errors).toEqual([])
    const mount = mountSurfaceHost(surfaceHost())
    mount.host.setRuntime(IDLE_RUNTIME)
    await afterDeclarations()
    for (const tick of mount.host.ticks()) tick(16)
    expect(errors.map((error) => error.message)).toEqual([
      'Surface requested canvas but declared no <Surface.Mesh> or <Surface.Scene>.',
    ])
    flushSync(() => root.unmount())
    mount.release()
  })
})
