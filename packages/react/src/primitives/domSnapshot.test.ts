// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest'
import { cloneVisualSnapshot } from './domSnapshot'
import { buildElementCopy } from './elementCopy'
import { placeholderCopy } from './surface/surfacePageSnapshot'

function liveField(inputAttributes = '') {
  const form = document.createElement('form')
  form.id = 'signup'
  const root = document.createElement('section')
  root.innerHTML = `<label for="name">To</label><input id="name" name="name" ${inputAttributes}><output for="name">0</output>`
  root.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 320, height: 180 })
  document.body.append(form, root)
  const input = root.querySelector('input')
  const label = root.querySelector('label')
  if (!input || !label) throw new Error('fixture has no input or label')
  return { form, root, input, label }
}

async function twoCopies(root: HTMLElement, copy: (root: HTMLElement) => Promise<HTMLElement>) {
  const copies = [await copy(root), await copy(root)]
  document.body.append(...copies)
  for (const landed of copies) {
    expect(landed.querySelectorAll('label, input')).toHaveLength(2)
    expect(landed.querySelectorAll('[id]:not([id=""]), [for]:not([for=""]), [form]:not([form=""])')).toHaveLength(0)
  }
}

afterEach(() => { document.body.replaceChildren() })

function snapshotNode(root: HTMLElement) {
  const snapshot = cloneVisualSnapshot(root)
  if (!snapshot) throw new Error('the /gpu snapshot refused a plain subtree')
  return snapshot.node
}

const placeholderPath: [string, (root: HTMLElement) => Promise<HTMLElement>] = ['a Three.js page copy', async root => placeholderCopy(root).node]
const gpuPath: [string, (root: HTMLElement) => Promise<HTMLElement>] = ['a /gpu snapshot', async root => snapshotNode(root)]
const elementPath: [string, (root: HTMLElement) => Promise<HTMLElement>] = ['an element copy', async root => (await buildElementCopy(root)).root]

test.each([placeholderPath, gpuPath, elementPath])('%s leaves the live input its one label', async (_, copy) => {
  const { root, input, label } = liveField()
  await twoCopies(root, copy)
  expect([...(input.labels ?? [])]).toEqual([label])
})

test.each([elementPath])('%s adds no control to the live form', async (_, copy) => {
  const { form, root, input } = liveField('form="signup"')
  await twoCopies(root, copy)
  expect([...form.elements]).toEqual([input])
})
