// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest'
import { cloneVisualSnapshot } from './domSnapshot'
import { placeholderCopy } from './surface/surfacePageSnapshot'

function labelledField() {
  const root = document.createElement('section')
  root.innerHTML = '<label for="name">To</label><input id="name"><output for="name">0</output>'
  document.body.append(root)
  const input = root.querySelector('input')
  if (!input) throw new Error('fixture has no input')
  return { root, input }
}

afterEach(() => { document.body.replaceChildren() })

test('a Three.js page copy leaves the live input with its one label', () => {
  const { root, input } = labelledField()
  root.after(placeholderCopy(root), placeholderCopy(root))
  expect([...input.labels ?? []]).toEqual([root.querySelector('label')])
  expect(document.querySelectorAll('[for="name"]')).toHaveLength(2)
})

test('a /gpu snapshot leaves the live input with its one label', () => {
  const { root, input } = labelledField()
  const snapshot = cloneVisualSnapshot(root)
  if (!snapshot) throw new Error('snapshot refused a plain subtree')
  root.after(snapshot.node)
  expect([...input.labels ?? []]).toEqual([root.querySelector('label')])
  expect(document.querySelectorAll('[for="name"]')).toHaveLength(2)
})
