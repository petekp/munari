// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { TOUCH_AUTO, touchAllowanceOf, touchMoveAllowed } from './touchAction'

function tree(rootAction: string, middleAction: string, leafAction: string) {
  const root = document.createElement('div')
  const middle = document.createElement('div')
  const leaf = document.createElement('div')
  root.style.touchAction = rootAction
  middle.style.touchAction = middleAction
  leaf.style.touchAction = leafAction
  middle.append(leaf)
  root.append(middle)
  document.body.append(root)
  return { root, middle, leaf }
}

const allowanceOf = (action: string) => {
  const { root, leaf } = tree('auto', 'auto', action)
  return touchAllowanceOf(root, leaf)
}

const FINGER_DOWN = [0, 30] as const
const FINGER_UP = [0, -30] as const
const FINGER_RIGHT = [30, 0] as const
const FINGER_LEFT = [-30, 0] as const

describe('touch allowance of relayed content', () => {
  it('lets auto content keep every gesture', () => {
    const allowed = allowanceOf('auto')
    expect(allowed).toBe(TOUCH_AUTO)
    for (const [dx, dy] of [FINGER_DOWN, FINGER_UP, FINGER_RIGHT, FINGER_LEFT]) {
      expect(touchMoveAllowed(allowed, dx, dy, 1)).toBe(true)
    }
    expect(touchMoveAllowed(allowed, 0, 0, 2)).toBe(true)
  })

  it('takes every pan and pinch from none content', () => {
    const allowed = allowanceOf('none')
    for (const [dx, dy] of [FINGER_DOWN, FINGER_UP, FINGER_RIGHT, FINGER_LEFT]) {
      expect(touchMoveAllowed(allowed, dx, dy, 1)).toBe(false)
    }
    expect(touchMoveAllowed(allowed, 0, 0, 2)).toBe(false)
  })

  it('keeps vertical pans and takes horizontal ones from pan-y content', () => {
    const allowed = allowanceOf('pan-y')
    expect(touchMoveAllowed(allowed, ...FINGER_DOWN, 1)).toBe(true)
    expect(touchMoveAllowed(allowed, ...FINGER_UP, 1)).toBe(true)
    expect(touchMoveAllowed(allowed, ...FINGER_RIGHT, 1)).toBe(false)
    expect(touchMoveAllowed(allowed, ...FINGER_LEFT, 1)).toBe(false)
  })

  it('reads pan-up as a scroll up, which the finger starts by moving down', () => {
    const allowed = allowanceOf('pan-up')
    expect(touchMoveAllowed(allowed, ...FINGER_DOWN, 1)).toBe(true)
    expect(touchMoveAllowed(allowed, ...FINGER_UP, 1)).toBe(false)
  })

  it('reads pan-left as a scroll left, which the finger starts by moving right', () => {
    const allowed = allowanceOf('pan-left')
    expect(touchMoveAllowed(allowed, ...FINGER_RIGHT, 1)).toBe(true)
    expect(touchMoveAllowed(allowed, ...FINGER_LEFT, 1)).toBe(false)
  })

  it('decides a diagonal move by the axis it travelled further on', () => {
    const allowed = allowanceOf('pan-x')
    expect(touchMoveAllowed(allowed, 20, 12, 1)).toBe(true)
    expect(touchMoveAllowed(allowed, 12, 20, 1)).toBe(false)
  })

  it('pans a move along the diagonal if either axis may', () => {
    expect(touchMoveAllowed(allowanceOf('pan-y'), 20, 20, 1)).toBe(true)
    expect(touchMoveAllowed(allowanceOf('pan-up'), -20, -20, 1)).toBe(false)
  })

  it('keeps pans and pinch for manipulation content', () => {
    const allowed = allowanceOf('manipulation')
    expect(touchMoveAllowed(allowed, ...FINGER_DOWN, 1)).toBe(true)
    expect(touchMoveAllowed(allowed, ...FINGER_RIGHT, 1)).toBe(true)
    expect(touchMoveAllowed(allowed, 0, 0, 2)).toBe(true)
  })

  it('keeps a pinch only where pinch-zoom is allowed', () => {
    expect(touchMoveAllowed(allowanceOf('pan-x pan-y'), 0, 0, 2)).toBe(false)
    expect(touchMoveAllowed(allowanceOf('pan-y pinch-zoom'), 0, 0, 2)).toBe(true)
  })

  it('intersects the values from the pressed element up to the source root', () => {
    const { root, middle, leaf } = tree('pan-y pinch-zoom', 'pan-x pan-y', 'auto')
    const allowed = touchAllowanceOf(root, leaf)
    expect(touchMoveAllowed(allowed, ...FINGER_DOWN, 1)).toBe(true)
    expect(touchMoveAllowed(allowed, ...FINGER_RIGHT, 1)).toBe(false)
    expect(touchMoveAllowed(allowed, 0, 0, 2)).toBe(false)
    expect(touchAllowanceOf(middle, leaf)).not.toBe(allowed)
  })

  it('stops at the source root and ignores the page around it', () => {
    const page = document.createElement('div')
    page.style.touchAction = 'none'
    const { root, leaf } = tree('auto', 'auto', 'auto')
    page.append(root)
    document.body.append(page)
    expect(touchAllowanceOf(root, leaf)).toBe(TOUCH_AUTO)
  })

  it('ignores touch-action on a non-replaced inline element and a table row, as CSS does', () => {
    const { root, leaf } = tree('auto', 'auto', 'auto')
    const span = document.createElement('span')
    span.style.display = 'inline'
    span.style.touchAction = 'none'
    const row = document.createElement('div')
    row.style.display = 'table-row'
    row.style.touchAction = 'none'
    leaf.append(row)
    row.append(span)
    expect(touchAllowanceOf(root, span)).toBe(TOUCH_AUTO)
    const image = document.createElement('img')
    image.style.display = 'inline'
    image.style.touchAction = 'none'
    leaf.append(image)
    expect(touchAllowanceOf(root, image)).toBe(0)
  })

  it.each<[string, readonly [number, number], readonly [number, number]]>([
    ['horizontal-tb', FINGER_RIGHT, FINGER_DOWN],
    ['vertical-lr', FINGER_DOWN, FINGER_RIGHT],
  ])('takes the pan along a %s slider and keeps the one across it', (writingMode, along, across) => {
    const { root, leaf } = tree('auto', 'auto', 'auto')
    const slider = document.createElement('input')
    slider.type = 'range'
    slider.style.writingMode = writingMode
    leaf.append(slider)
    const allowed = touchAllowanceOf(root, slider)
    expect(touchMoveAllowed(allowed, ...along, 1)).toBe(false)
    expect(touchMoveAllowed(allowed, ...across, 1)).toBe(true)
    expect(touchMoveAllowed(allowed, 0, 0, 2)).toBe(true)
    slider.disabled = true
    expect(touchAllowanceOf(root, slider)).toBe(TOUCH_AUTO)
  })

  it('waits for a few px of travel before deciding content that allows some pans', () => {
    const allowed = allowanceOf('pan-y')
    expect(touchMoveAllowed(allowed, 2, 1, 1)).toBeNull()
    expect(touchMoveAllowed(allowed, 6, 1, 1)).toBe(false)
  })

  it('decides at once for content that allows no pan or every pan', () => {
    expect(touchMoveAllowed(allowanceOf('none'), 0, 0, 1)).toBe(false)
    expect(touchMoveAllowed(allowanceOf('pan-x pan-y'), 1, 0, 1)).toBe(true)
  })
})
