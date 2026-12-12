// @vitest-environment happy-dom
import { useLayoutEffect } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import type { SurfaceRefusalCode } from './surfaceStatus'
import { usePartRefusals } from './surfaceHtmlSupport'

function refusalAfterReports(reports: readonly (readonly [string, SurfaceRefusalCode | null])[]): SurfaceRefusalCode | null {
  let seen: SurfaceRefusalCode | null = null
  function Probe() {
    const [refusal, report] = usePartRefusals()
    seen = refusal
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

it('reports a part held on the page for liveFallback over another part\'s content refusal, in either order', () => {
  expect(refusalAfterReports([['a', 'inline-event-handler'], ['b', 'live-fallback']])).toBe('live-fallback')
  expect(refusalAfterReports([['b', 'live-fallback'], ['a', 'inline-event-handler']])).toBe('live-fallback')
  expect(refusalAfterReports([['a', null], ['b', 'inline-event-handler']])).toBe('inline-event-handler')
})
