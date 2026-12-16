// @vitest-environment happy-dom

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import type { SurfaceStatusCode } from '../primitives/surface/surfaceStatus'
import { noteBrowserRefusalChange, registerBrowserRefusal, useSurfaceBrowserRefusal } from './browserRefusal'

function mountReader() {
  const rendered: Array<string | null> = []
  function Reader() {
    rendered.push(useSurfaceBrowserRefusal())
    return null
  }
  const root = createRoot(document.createElement('div'))
  flushSync(() => root.render(createElement(Reader)))
  return { rendered, unmount: () => flushSync(() => root.unmount()) }
}

describe('useSurfaceBrowserRefusal', () => {
  it('reports the most basic browser refusal and ignores refusals the page causes', async () => {
    const codes: Array<SurfaceStatusCode | null> = ['table-part', 'software-rendering', 'material-unavailable']
    const stops = codes.map((code) => registerBrowserRefusal(() => code))
    const reader = mountReader()
    expect(reader.rendered.at(-1)).toBe('software-rendering')

    let adapter: SurfaceStatusCode | null = 'preparing'
    stops.push(registerBrowserRefusal(() => adapter))
    adapter = 'adapter-unavailable'
    try {
      noteBrowserRefusalChange()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(reader.rendered.at(-1)).toBe('adapter-unavailable')
    } finally {
      reader.unmount()
      for (const stop of stops) stop()
    }
  })

  it('renders the current answer first when a reader mounts after the Surfaces changed', () => {
    const stop = registerBrowserRefusal(() => 'renderer-unavailable')
    const first = mountReader()
    expect(first.rendered).toEqual(['renderer-unavailable'])
    first.unmount()
    stop()

    const second = mountReader()
    expect(second.rendered).toEqual([null])
    second.unmount()
  })
})
