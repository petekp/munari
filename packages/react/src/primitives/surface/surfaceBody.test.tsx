// @vitest-environment happy-dom
import type { ReactElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it } from 'vitest'
import { Surface as GpuSurface } from '../../gpu/Surface'
import { Surface } from '../Surface'
import { bodyProperties, writeBodyProperties } from './surfaceBody'
import type { SurfaceFinish } from './surfaceFinish'
import { resetSurfaceHosts } from './surfaceHostRegistry'

const LOOK = { image: 'linear-gradient(#fff, #000)', shadow: '0 1px 2px #000' }
const LOOKED: SurfaceFinish = { color: '#6a0a16', pageLook: LOOK }
const PLAIN: SurfaceFinish = { color: '#6a0a16' }

afterEach(() => {
  resetSurfaceHosts()
  document.body.innerHTML = ''
})

const bindings = {
  root: { page: '[data-munari-page]', render: (finish: SurfaceFinish) => <Surface inScene={false} finish={finish}>Card</Surface> },
  gpu: { page: '[data-gpu-page-slot]', render: (finish: SurfaceFinish) => <GpuSurface inScene={false} finish={finish}>Card</GpuSurface> },
} satisfies Record<string, { page: string; render: (finish: SurfaceFinish) => ReactElement }>

function pageProperties(binding: keyof typeof bindings, finish: SurfaceFinish) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  flushSync(() => root.render(bindings[binding].render(finish)))
  const page = container.querySelector<HTMLElement>(bindings[binding].page)
  if (!page) throw new Error(`The ${binding} Surface rendered no page copy`)
  const read = (property: string) => page.style.getPropertyValue(property)
  const properties = { body: read('--munari-body'), image: read('--munari-body-image'), shadow: read('--munari-body-shadow') }
  flushSync(() => root.unmount())
  return properties
}

it.each(['root', 'gpu'] as const)('the %s binding writes the finish body and page look on its page copy', binding => {
  expect(pageProperties(binding, LOOKED)).toEqual({ body: '#6a0a16', image: LOOK.image, shadow: LOOK.shadow })
  expect(pageProperties(binding, PLAIN)).toEqual({ body: '#6a0a16', image: '', shadow: '' })
  expect(pageProperties(binding, {})).toEqual({ body: '', image: '', shadow: '' })
})

it('the capture holds a transparent body and no page look, so the lit scene is the same with or without one', () => {
  expect(bodyProperties({ color: '#6a0a16', look: LOOK }, false)).toEqual({ '--munari-body': 'transparent', '--munari-body-image': 'none', '--munari-body-shadow': 'none' })
  expect(bodyProperties({ color: '#6a0a16', look: null }, false)).toEqual({ '--munari-body': 'transparent', '--munari-body-image': '', '--munari-body-shadow': '' })
  expect(bodyProperties({ color: null, look: LOOK }, false)).toEqual({ '--munari-body': '', '--munari-body-image': '', '--munari-body-shadow': '' })
})

it('writing the same body twice reports no change, so the capture is not repainted for nothing', () => {
  const capture = document.createElement('div')
  const body = { color: '#6a0a16', look: LOOK }
  expect(writeBodyProperties(capture, body, false)).toBe(true)
  expect(writeBodyProperties(capture, body, false)).toBe(false)
  expect(writeBodyProperties(capture, body, true)).toBe(true)
  expect(capture.style.getPropertyValue('--munari-body-image')).toBe(LOOK.image)
  expect(writeBodyProperties(capture, { color: null, look: null }, false)).toBe(true)
  expect(capture.getAttribute('style') ?? '').toBe('')
})
