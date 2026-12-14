// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { readMotionNow } from './elementCopyMotion'

it('reads a paused animated element and its time when the build starts, so moving the stopped motion later does not reach the copy', () => {
  const root = document.createElement('div')
  const bar = root.appendChild(document.createElement('span'))
  const paused = { effect: new KeyframeEffect(bar, null), timeline: document.timeline, playState: 'paused', currentTime: 300 }
  Object.defineProperty(root, 'getAnimations', { value: () => [paused] })
  const [animation] = root.getAnimations()
  if (!animation) throw new Error('The root has no animation')
  let left = '10px'
  const motion = readMotionNow(root, { own: () => left, pseudo: () => null }, () => false)
  left = '74px'
  paused.currentTime = 600
  expect(motion.ownLook(bar, () => left)).toBe('10px')
  expect(motion.poses.get(animation)).toBe(300)
})
