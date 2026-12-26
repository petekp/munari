import { expect, it } from 'vitest'
import { svgAtTexels } from './snapdomSvgSize'

const svg = (root: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" ${root} font-size="16px"><rect width="5" height="5"/></svg>`)}`
const whole = svg('width="340" height="214" viewBox="0 0 340 214"')

it('leaves a viewport that already draws at the scale', () => {
  expect(svgAtTexels(whole, [680, 428], [2, 2])).toBe(whole)
})

it('cuts the viewport to the texels without stretching the content', () => {
  const root = /^<svg[^>]*>/.exec(decodeURIComponent(svgAtTexels(whole, [1020, 643], [3, 3]).split(',')[1] ?? ''))?.[0]
  const viewBox = /viewBox="([^"]*)"/.exec(root ?? '')?.[1]?.split(' ').map(Number)
  expect(root).toContain('width="1020" height="643"')
  expect(viewBox?.[2]).toBeCloseTo(340, 9)
  expect((viewBox?.[3] ?? 0) * 3).toBeCloseTo(643, 9)
  expect(root).toContain('font-size="16px"')
})

it('keeps the content after the root as it was', () => {
  expect(decodeURIComponent(svgAtTexels(whole, [1020, 643], [3, 3]))).toContain('<rect width="5" height="5"/></svg>')
})

it('leaves a URL whose root has no viewBox', () => {
  const bare = svg('width="340" height="214"')
  expect(svgAtTexels(bare, [1020, 643], [3, 3])).toBe(bare)
})
