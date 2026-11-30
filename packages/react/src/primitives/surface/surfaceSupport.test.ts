// @vitest-environment happy-dom
//
// The hook's contract, which is not the function's.
//
// `supportsCapture` asks the INSTALLED CAPTURE ENGINE, not the trial probe
// — the two disagree on any browser where a second engine is installed, and
// the probe's own honesty is pinned in
// `tests/conformance/paint/capabilityProbe.test.ts`. What is pinned HERE is
// the reason a hook exists beside it: the first client pass must answer
// `false` even when the browser CAN present, because React compares that
// pass against server markup. A `useMemo` reading the capability directly
// disagrees with the server on exactly the machines this library is for,
// which is why the three lab scenes that wrote one had a latent hydration
// mismatch (2026-08-23).
//
// The trial is stubbed the same way core stubs it — no runner has it.
//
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

/** Give the runner the one trial member a Surface needs. */
function stubTrial() {
  class WithTrial {
    drawElementImage() {}
  }
  vi.stubGlobal('CanvasRenderingContext2D', WithTrial)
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
  it('follows the installed engine, not the trial — a browser without the trial can still present', () => {
    // No trial stub: the default engine cannot run here.
    expect(supportsCapture()).toBe(false)
    // An engine that needs nothing from the platform makes the same browser
    // capable, and this is the answer a Surface acts on — the three lab
    // scenes that read the raw probe instead would still refuse to cross.
    const anywhere: CaptureEngine = {
      name: 'anywhere',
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
    stubTrial()
    expect(supportsCapture()).toBe(true)
  })
})

describe('useCaptureSupport', () => {
  it('answers no on the first pass in a browser that can present, then yes', () => {
    stubTrial()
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
