import { expect, it } from 'vitest'
import { svgAtTexels } from './snapdomSvgSize'

const CONTENT = '<style>p{color:red}</style><div xmlns="http://www.w3.org/1999/xhtml" style="transform: initial;"><p style="left: 5px;">a</p></div>'
const dataUrl = (text: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`
const svg = (root: string, content = CONTENT) => dataUrl(`<svg xmlns="http://www.w3.org/2000/svg" ${root} font-size="16px"><foreignObject x="-1" y="0" width="342" height="214">${content}</foreignObject></svg>`)
const whole = svg('width="340" height="214" viewBox="0 0 340 214"')
const textOf = (url: string) => decodeURIComponent(url.split(',')[1] ?? '')

it('leaves a viewport that already draws at the scale', () => {
  expect(svgAtTexels(whole, [680, 428], [2, 2])).toBe(whole)
})

it('cuts the viewport to the texels', () => {
  const root = /^<svg[^>]*>/.exec(textOf(svgAtTexels(whole, [1020, 643], [3, 3])))?.[0]
  expect(root).toContain('width="1020" height="643" viewBox="0 0 1020 643"')
  expect(root).toContain('font-size="16px"')
})

it('scales the HTML and its box, on each axis', () => {
  const text = textOf(svgAtTexels(whole, [681, 643], [2, 3]))
  expect(text).toContain('<foreignObject x="-2" y="0" width="684" height="642">')
  expect(text).toContain('style="transform:scale(2,3)!important;transform-origin:0 0!important;transform: initial;"')
})

it('moves the origin of a viewBox with the scale', () => {
  expect(textOf(svgAtTexels(svg('width="340" height="214" viewBox="4 -2 340 214"'), [1020, 643], [3, 3]))).toContain('viewBox="12 -6 1020 643"')
})

it('keeps the content as it was', () => {
  expect(textOf(svgAtTexels(whole, [1020, 643], [3, 3]))).toMatch(/<p style="left: 5px;">a<\/p><\/div><\/foreignObject><\/svg>$/)
})

it('leaves an SVG that snapDOM did not lay out', () => {
  const noViewBox = svg('width="340" height="214"')
  const noWrapper = svg('width="340" height="214" viewBox="0 0 340 214"', '<p>a</p>')
  expect(svgAtTexels(noViewBox, [1020, 643], [3, 3])).toBe(noViewBox)
  expect(svgAtTexels(noWrapper, [1020, 643], [3, 3])).toBe(noWrapper)
})
