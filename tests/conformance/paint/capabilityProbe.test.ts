// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'

import { detectHtmlInCanvas } from '@munari/core'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('detectHtmlInCanvas', () => {
  it('reports missing HTML-in-canvas methods even when the context types exist', () => {
    vi.stubGlobal('CanvasRenderingContext2D', class {})
    vi.stubGlobal('WebGL2RenderingContext', class {})
    expect(detectHtmlInCanvas()).toEqual({
      drawElementImage: false,
      texElementSubImage2D: false,
    })
  })

  it('reports each entry point present when its prototype carries the member', () => {
    class WithDrawElementImage {
      drawElementImage() {}
    }
    vi.stubGlobal('CanvasRenderingContext2D', WithDrawElementImage)
    vi.stubGlobal('WebGL2RenderingContext', class {})
    expect(detectHtmlInCanvas()).toEqual({
      drawElementImage: true,
      texElementSubImage2D: false,
    })
  })

  it('reports no support without DOM globals', () => {
    vi.stubGlobal('CanvasRenderingContext2D', undefined)
    vi.stubGlobal('WebGL2RenderingContext', undefined)
    expect(detectHtmlInCanvas()).toEqual({
      drawElementImage: false,
      texElementSubImage2D: false,
    })
  })
})
