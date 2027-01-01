// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { followElementCopy, type ElementCopyFollow } from './elementCopyFollow'

let follow: ElementCopyFollow | null = null

interface CopyBuilds {
  count: number
  failure: Error | null
}

afterEach(() => {
  follow?.stop()
  follow = null
  document.body.innerHTML = ''
})

const frames = (count: number) => new Promise<void>((resolve) => {
  const step = (left: number) => (left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1)))
  step(count)
})

const pause = () => new Promise((resolve) => setTimeout(resolve, 10))

async function followed(columnStyle = '', onBehind?: (behind: boolean, builds: number) => void, exclude?: string) {
  const column = document.createElement('div')
  column.setAttribute('style', columnStyle)
  const element = document.createElement('div')
  element.textContent = 'A card'
  element.getBoundingClientRect = () => DOMRect.fromRect({ x: 10, y: 10, width: 120, height: 40 })
  column.append(element)
  document.body.append(column)
  const builds: CopyBuilds = { count: 0, failure: null }
  follow = followElementCopy(element, {
    exclude,
    following: () => 'input',
    onCopy: () => { builds.count++ },
    onFailure: (error) => { builds.failure = error },
    onBehind: (behind) => onBehind?.(behind, builds.count),
  })
  for (let waited = 0; waited < 200 && builds.count === 0 && !builds.failure; waited++) await pause()
  if (builds.failure) throw builds.failure
  if (builds.count === 0) throw new Error('the first copy was never built')
  return { column, builds }
}

it('keeps the copy while an ancestor moves by its inline transform and opacity', async () => {
  const { column, builds } = await followed('transform: translateY(0px); opacity: 0.9')
  for (let step = 1; step <= 5; step++) {
    column.style.transform = `translateY(${step * 4.5}px)`
    column.style.opacity = String(0.9 - step / 10)
    await frames(2)
  }
  for (let waited = 0; waited < 30; waited++) await pause()
  expect(builds.count).toBe(1)
})

it('rebuilds the copy when an ancestor inline style changes what the element inherits', async () => {
  const { column, builds } = await followed()
  column.style.transform = 'translateY(3px)'
  column.style.color = 'rgb(200, 30, 30)'
  for (let waited = 0; waited < 200 && builds.count === 1; waited++) await pause()
  expect(builds.count).toBe(2)
})

it('rebuilds the copy when an ancestor class changes', async () => {
  const { column, builds } = await followed()
  column.className = 'dark'
  for (let waited = 0; waited < 200 && builds.count === 1; waited++) await pause()
  expect(builds.count).toBe(2)
})

it('rebuilds the copy for an ancestor data attribute only when something reads it', async () => {
  const { column, builds } = await followed('', undefined, '[data-private] *')
  column.setAttribute('data-step', '1')
  for (let waited = 0; waited < 30; waited++) await pause()
  expect(builds.count).toBe(1)
  column.setAttribute('data-private', '')
  for (let waited = 0; waited < 200 && builds.count === 1; waited++) await pause()
  expect(builds.count).toBe(2)
})

it('rebuilds the copy when an ancestor transform starts from none', async () => {
  const { column, builds } = await followed()
  column.style.transform = 'translateY(3px)'
  for (let waited = 0; waited < 200 && builds.count === 1; waited++) await pause()
  expect(builds.count).toBe(2)
})

it('marks the copy behind from a change whose build never restarts until the copy built after it is shown', async () => {
  const reports: { behind: boolean; builds: number }[] = []
  const { column, builds } = await followed('', (behind, count) => reports.push({ behind, builds: count }))
  column.className = 'dark'
  for (let waited = 0; waited < 200 && builds.count === 1; waited++) await pause()
  expect(reports).toEqual([{ behind: true, builds: 1 }, { behind: false, builds: 2 }])
})
