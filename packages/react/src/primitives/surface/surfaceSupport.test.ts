// @vitest-environment happy-dom

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { hydrateRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine, type CaptureEngine } from '@munari/core'
import { isFallbackGpuAdapter, supportsCapture, useCaptureSupport } from './surfaceSupport'

const containers: HTMLElement[] = []
const roots: Root[] = []

afterEach(() => {
  flushSync(() => { for (const root of roots.splice(0)) root.unmount() })
  for (const container of containers.splice(0)) container.remove()
  setCaptureEngine(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function stubDrawElementImage() {
  class WithDrawElementImage {
    drawElementImage() {}
  }
  vi.stubGlobal('CanvasRenderingContext2D', WithDrawElementImage)
}

/** Hydrate a probe against server markup that always says `no`. */
function hydrate() {
  const container = document.createElement('div')
  container.innerHTML = '<p>no</p>'
  document.body.append(container)
  containers.push(container)
  const seen: string[] = []
  const Probe = () => {
    const answer = useCaptureSupport() ? 'yes' : 'no'
    seen.push(answer)
    return createElement('p', null, answer)
  }
  const errors: unknown[] = []
  flushSync(() => {
    roots.push(hydrateRoot(container, createElement(Probe), { onRecoverableError: error => errors.push(error) }))
  })
  return { seen, errors, text: () => container.textContent }
}

describe('supportsCapture', () => {
  it('recognizes an installed capture engine without HTML-in-canvas', () => {
    expect(supportsCapture()).toBe(false)
    const anywhere: CaptureEngine = {
      name: 'snapdom',
      native: false,
      honorsSurfaceLive: false,
      available: () => true,
      createSource: () => {
        throw new Error('this test never builds a source')
      },
      refusal: 'unreachable',
    }
    setCaptureEngine(anywhere)
    expect(supportsCapture()).toBe(true)

    setCaptureEngine(null)
    stubDrawElementImage()
    expect(supportsCapture()).toBe(true)
  })
})

describe('useCaptureSupport', () => {
  it('answers no on the first pass in a browser that can present, then yes', () => {
    stubDrawElementImage()
    const { seen, errors, text } = hydrate()
    expect(seen[0]).toBe('no')
    expect(text()).toBe('yes')
    expect(errors).toEqual([])
  })

  it('stays no throughout when the browser cannot present', () => {
    const { seen, errors, text } = hydrate()
    expect(new Set(seen)).toEqual(new Set(['no']))
    expect(text()).toBe('no')
    expect(errors).toEqual([])
  })
})

describe('isFallbackGpuAdapter', () => {
  it('reads modern adapter.info.isFallbackAdapter before legacy adapter.isFallbackAdapter', () => {
    expect(isFallbackGpuAdapter({ info: { isFallbackAdapter: true }, isFallbackAdapter: false })).toBe(true)
    expect(isFallbackGpuAdapter({ info: { isFallbackAdapter: false }, isFallbackAdapter: true })).toBe(false)
    expect(isFallbackGpuAdapter({ isFallbackAdapter: true })).toBe(true)
    expect(isFallbackGpuAdapter({})).toBe(false)
  })
})
