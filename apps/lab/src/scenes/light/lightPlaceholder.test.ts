import { expect, test } from 'vitest'
import { fillSlot, textureSlot } from './lightPlaceholder'
import { maskTexture } from './lightShadowMaterial'

test('an emptied slot returns to a placeholder no other slot holds', () => {
  const slots = [textureSlot(), textureSlot(), textureSlot()]
  const filled = maskTexture({ data: new Uint8Array(4), width: 1, height: 1, rect: { x: 0, y: 0, width: 1, height: 1 } })
  for (const slot of slots) fillSlot(slot, filled)
  for (const slot of slots) expect(slot.value).toBe(filled)
  for (const slot of slots) fillSlot(slot, null)
  expect(new Set(slots.map(slot => slot.value.uuid)).size).toBe(3)
  for (const slot of slots) expect([slot.value.minFilter, slot.value.magFilter]).toEqual([filled.minFilter, filled.magFilter])
})
