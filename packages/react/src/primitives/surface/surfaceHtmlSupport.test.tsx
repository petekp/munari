// @vitest-environment happy-dom
import { useLayoutEffect } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import type { SurfaceRefusalCode } from './surfaceStatus'
import { usePartRefusals } from './surfaceHtmlSupport'

type Report = SurfaceRefusalCode | 'preparing' | null

interface Support { readonly refusal: SurfaceRefusalCode | null; readonly preparing: boolean }

function afterReports(reports: readonly (readonly [string, Report])[]): Support {
  let seen: Support = { refusal: null, preparing: false }
  function Probe() {
    const [refusal, report, preparing] = usePartRefusals()
    seen = { refusal, preparing }
    useLayoutEffect(() => {
      for (const [part, reason] of reports) report(part, reason)
    }, [report])
    return null
  }
  const root = createRoot(document.createElement('div'))
  flushSync(() => root.render(<Probe />))
  root.unmount()
  return seen
}

const refusalAfterReports = (reports: readonly (readonly [string, Report])[]) => afterReports(reports).refusal

it('reports a part held on the page for liveFallback over another part\'s content refusal, in either order', () => {
  expect(refusalAfterReports([['a', 'unsupported-content'], ['b', 'live-fallback']])).toBe('live-fallback')
  expect(refusalAfterReports([['b', 'live-fallback'], ['a', 'unsupported-content']])).toBe('live-fallback')
  expect(refusalAfterReports([['a', null], ['b', 'unsupported-content']])).toBe('unsupported-content')
})

it('reports a preparing part without a refusal, and any part\'s refusal over it', () => {
  expect(afterReports([['a', 'preparing'], ['b', null]])).toEqual({ refusal: null, preparing: true })
  expect(afterReports([['a', 'preparing'], ['b', 'unsupported-content']])).toEqual({ refusal: 'unsupported-content', preparing: true })
  expect(afterReports([['a', 'preparing'], ['a', null]])).toEqual({ refusal: null, preparing: false })
})
