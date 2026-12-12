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

it('places the root with className and style, and lays out the children with contentClassName and contentStyle', async () => {
  await act(async () => {
    root.render(
      <GpuHostContext value={host}>
        <SurfaceReveal id="toolbar" className="toolbar" style={{ flex: 1 }} contentClassName="row" contentStyle={{ display: 'flex', gap: 8, minWidth: 40 }}>
          <button type="button">a</button>
          <button type="button">b</button>
        </SurfaceReveal>
      </GpuHostContext>,
    )
  })
  const section = container.querySelector<HTMLElement>('#toolbar')
  const holder = container.querySelector('button')?.parentElement
  expect(section?.className).toBe('toolbar')
  expect(section?.style.flex).toContain('1')
  expect(section?.style.display).toBe('grid')
  expect(holder?.parentElement).toBe(section)
  expect(holder?.className).toBe('row')
  expect(holder?.style.display).toBe('flex')
  expect(holder?.style.gap).toBe('8px')
  expect(holder?.style.minWidth).toBe('40px')
  expect(holder?.style.gridArea).toContain('1 / 1')
})

it('keeps the layout a replaced content was shown with while the new content waits', async () => {
  const showWith = (tab: string, layout: string) => act(async () => {
    root.render(
      <GpuHostContext value={host}>
        <SurfaceReveal contentKey={tab} keepPrevious contentClassName={layout}>
          <p>{tab}</p>
        </SurfaceReveal>
      </GpuHostContext>,
    )
  })
  await showWith('flight', 'stack')
  await act(frames)
  await showWith('materials', 'grid')
  const layouts = [...container.querySelectorAll<HTMLElement>('[data-munari-reveal-content]')].map(el => ({ text: el.textContent, layout: el.className }))
  expect(layouts).toEqual([{ text: 'flight', layout: 'stack' }, { text: 'materials', layout: 'grid' }])
})
