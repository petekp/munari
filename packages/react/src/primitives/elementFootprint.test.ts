import { expect, it } from 'vitest'
import { copyFootprint } from './elementFootprint'

it('rounds a box whose bottom edge ends partway through a pixel out to that whole pixel', () => {
  const box = { x: 1, y: 1.25, width: 200, height: 111.5 }
  expect(copyFootprint({ box, paintShift: [0, 0] }, 1)).toEqual({ x: 1, y: 1, width: 200, height: 112, element: box })
})

it('keeps a box that lies on whole device pixels at its own size', () => {
  const box = { x: 1.5, y: 1, width: 100.5, height: 50 }
  expect(copyFootprint({ box, paintShift: [0, 0] }, 2)).toEqual({ x: 1.5, y: 1, width: 100.5, height: 50, element: box })
})
