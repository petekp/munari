// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest'
import { exclusiveContentRefusal, observeExclusiveContent } from './surfaceContent'
import { createSurfaceHoldState } from './surfaceResources'

afterEach(() => {
  document.body.replaceChildren()
})

test.each(['onabort', 'onerror', 'onresize', 'onscroll', 'onunload'])('an exclusive Surface refuses its content once an svg inside it gains %s', async name => {
  const root = document.createElement('div')
  root.innerHTML = '<p>text</p><svg width="8" height="8"></svg>'
  document.body.append(root)
  const state = createSurfaceHoldState()
  const props = { exclusive: true, resolution: 'auto', size: [320, 180], placeEl: null } as const
  let refusal = exclusiveContentRefusal(root, state, false, props)
  const stop = observeExclusiveContent(root, state, () => {
    refusal = exclusiveContentRefusal(root, state, false, props)
  }, () => undefined)
  expect(refusal).toBeNull()
  root.querySelector('svg')?.setAttribute(name, 'void 0')
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(refusal).toBe('unsupported-content')
  stop()
})
