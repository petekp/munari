// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { ACTIVE_ATTR, HOVER_ATTR } from '@munari/core'
import { observeSurfaceMutations } from './surfaceMutations'

describe('surfaceDom capture container helpers', () => {
  it('observes DOM mutations while ignoring hover/active twins and respecting shouldRepaint', async () => {
    const root = document.createElement('div')
    const button = document.createElement('button')
    root.append(button)
    document.body.append(root)

    let active = true
    const repaint = vi.fn()
    const stop = observeSurfaceMutations(root, () => active, repaint)

    button.setAttribute(HOVER_ATTR, '')
    button.setAttribute(ACTIVE_ATTR, '')
    await Promise.resolve()
    expect(repaint).not.toHaveBeenCalled()

    button.setAttribute('aria-valuenow', '4')
    await Promise.resolve()
    expect(repaint).not.toHaveBeenCalled()

    button.textContent = 'Updated'
    await Promise.resolve()
    expect(repaint).toHaveBeenCalledTimes(1)

    active = false
    button.setAttribute('data-theme', 'dark')
    await Promise.resolve()
    expect(repaint).toHaveBeenCalledTimes(1)

    stop?.()
    active = true
    button.textContent = 'After disconnect'
    await Promise.resolve()
    expect(repaint).toHaveBeenCalledTimes(1)

    root.remove()
  })
})
