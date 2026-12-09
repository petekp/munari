// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it } from 'vitest'
import { GpuHostContext, getOrCreateGpuHost } from './host'
import { SurfaceReveal } from './SurfaceReveal'

const host = getOrCreateGpuHost('surface-reveal-test')
const container = document.createElement('div')
document.body.append(container)
const root = createRoot(container)
const frames = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))

const show = (tab: string, keepPrevious = true): Promise<void> =>
  act(async () => {
    root.render(
      <GpuHostContext value={host}>
        <SurfaceReveal contentKey={tab} keepPrevious={keepPrevious}>
          <p>{tab}</p>
        </SurfaceReveal>
      </GpuHostContext>,
    )
  })

const contents = () => [...container.querySelectorAll<HTMLElement>('[data-munari-reveal-content]')].map(el => ({
  text: el.textContent,
  inert: el.inert,
  hidden: el.style.visibility === 'hidden',
  waiting: el.hasAttribute('data-munari-reveal'),
}))

afterEach(() => act(() => root.render(null)))

it.each([true, false])('keeps the shown content when the key returns to it before the new content appears, with keepPrevious %s on the return', async (keepOnReturn) => {
  await show('flight')
  await act(frames)
  await show('materials')
  expect(contents()).toEqual([{ text: 'flight', inert: true, hidden: false, waiting: false }, { text: 'materials', inert: false, hidden: false, waiting: true }])
  await show('flight', keepOnReturn)
  await act(frames)
  expect(contents()).toEqual([{ text: 'flight', inert: false, hidden: false, waiting: false }])
})

it('replaces the shown content once the new content opens', async () => {
  await show('flight')
  await act(frames)
  await show('materials')
  await act(frames)
  expect(contents()).toEqual([{ text: 'materials', inert: false, hidden: false, waiting: false }])
})
