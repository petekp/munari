// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { HIT_AREA_ATTRIBUTE, createHitArea } from '@munari/core'

afterEach(() => document.body.replaceChildren())

function mountArea() {
  const wrapper = document.createElement('div')
  const canvas = document.createElement('canvas')
  wrapper.append(canvas)
  document.body.append(wrapper)
  const area = createHitArea(canvas)
  area.take(null)
  const element = wrapper.querySelector(`[${HIT_AREA_ATTRIBUTE}]`)
  if (!element) throw new Error('The hit area is not in the page')
  const press = () => {
    const event = new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
    element.dispatchEvent(event)
    return event
  }
  return { wrapper, canvas, area, press }
}

it('gives an ancestor one press, after the canvas has heard it', () => {
  const { wrapper, canvas, press } = mountArea()
  const heard: string[] = []
  canvas.addEventListener('pointerdown', () => { heard.push('canvas') })
  wrapper.addEventListener('pointerdown', () => { heard.push('ancestor') })
  press()
  expect(heard).toEqual(['canvas', 'ancestor'])
})

it('lets a listener on the canvas stop and prevent the press', () => {
  const { wrapper, canvas, press } = mountArea()
  const heard: string[] = []
  canvas.addEventListener('pointerdown', (event) => { event.stopPropagation(); event.preventDefault() })
  wrapper.addEventListener('pointerdown', () => { heard.push('ancestor') })
  expect(press().defaultPrevented).toBe(true)
  expect(heard).toEqual([])
})

it('stays out of the page once it is disposed', () => {
  const { wrapper, canvas, area } = mountArea()
  area.dispose()
  area.take(null)
  expect(Array.from(wrapper.children)).toEqual([canvas])
})
