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
import { supportsCapture, useCaptureSupport } from './surfaceSupport'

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

interface FakeWebGlContext {
  readonly getExtension: (name: string) => { readonly loseContext: () => void } | null
}

function stubCanvasGetContext(
  impl: (kind: string, opts?: WebGLContextAttributes) => FakeWebGlContext | null,
) {
  const spy = vi.fn(impl)
  const origCreateElement = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
    const el = origCreateElement(tag, options)
    if (tag.toLowerCase() === 'canvas') {
      Object.defineProperty(el, 'getContext', { configurable: true, value: spy })
    }
    return el
  })
  return spy
}

describe('hardware acceleration detection', () => {
  it('returns false when document is unavailable and probes again once document returns', async () => {
    vi.resetModules()
    const realDoc = globalThis.document
    vi.stubGlobal('document', undefined)
    const mod = await import('./surfaceSupport')
    expect(mod.supportsHardwareAcceleration()).toBe(false)

    vi.stubGlobal('document', realDoc)
    const loseContext = vi.fn()
    const spy = stubCanvasGetContext(() => ({ getExtension: vi.fn(() => ({ loseContext })) }))
    expect(mod.supportsHardwareAcceleration()).toBe(true)
    expect(spy).toHaveBeenCalledWith('webgl2', { failIfMajorPerformanceCaveat: true })
    expect(loseContext).toHaveBeenCalledTimes(1)
  })

  it('falls back from webgl2 to webgl and caches positive results', async () => {
    vi.resetModules()
    const loseContext = vi.fn()
    const spy = stubCanvasGetContext((kind) =>
      kind === 'webgl' ? { getExtension: vi.fn(() => ({ loseContext })) } : null,
    )
    const mod = await import('./surfaceSupport')
    expect(mod.supportsHardwareAcceleration()).toBe(true)
    expect(mod.supportsHardwareAcceleration()).toBe(true)
    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy).toHaveBeenNthCalledWith(1, 'webgl2', { failIfMajorPerformanceCaveat: true })
    expect(spy).toHaveBeenNthCalledWith(2, 'webgl', { failIfMajorPerformanceCaveat: true })
    expect(loseContext).toHaveBeenCalledTimes(1)
  })

  it('returns false and caches on software renderers (null) or thrown errors', async () => {
    vi.resetModules()
    const spyNull = stubCanvasGetContext(() => null)
    const modNull = await import('./surfaceSupport')
    expect(modNull.supportsHardwareAcceleration()).toBe(false)
    expect(modNull.supportsHardwareAcceleration()).toBe(false)
    expect(spyNull).toHaveBeenCalledTimes(2)

    vi.restoreAllMocks()
    vi.resetModules()
    stubCanvasGetContext(() => {
      throw new Error('blocked')
    })
    const modErr = await import('./surfaceSupport')
    expect(modErr.supportsHardwareAcceleration()).toBe(false)
  })

  it('hydrates useHardwareAcceleration safely against server "no" markup', async () => {
    for (const accelerated of [true, false]) {
      vi.restoreAllMocks()
      vi.resetModules()
      const loseContext = vi.fn()
      stubCanvasGetContext(() =>
        accelerated ? { getExtension: vi.fn(() => ({ loseContext })) } : null,
      )
      const [react, reactDom, client, support] = await Promise.all([
        import('react'),
        import('react-dom'),
        import('react-dom/client'),
        import('./surfaceSupport'),
      ])
      const container = document.createElement('div')
      container.innerHTML = '<p>no</p>'
      document.body.append(container)
      containers.push(container)
      const seen: string[] = []
      const Probe = () => {
        const answer = support.useHardwareAcceleration() ? 'yes' : 'no'
        seen.push(answer)
        return react.createElement('p', null, answer)
      }
      const errors: unknown[] = []
      let root: Root | null = null
      reactDom.flushSync(() => {
        root = client.hydrateRoot(container, react.createElement(Probe), {
          onRecoverableError: (err) => errors.push(err),
        })
      })
      expect(seen[0]).toBe('no')
      expect(container.textContent).toBe(accelerated ? 'yes' : 'no')
      expect(errors).toEqual([])
      reactDom.flushSync(() => {
        root?.unmount()
      })
    }
  })
})
