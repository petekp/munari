// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { ACTIVE_ATTR, HOVER_ATTR } from '@munari/core'
import { makeCaptureRoot, observeSurfaceMutations, writeCaptureBodyColor } from './surfaceDom'

describe('surfaceDom capture container helpers', () => {
  it('creates transparent .ui-root capture containers so host backgrounds never bleed behind surfaces', () => {
    const captureRoot = makeCaptureRoot()
    expect(captureRoot.className).toBe('ui-root')
    expect(captureRoot.style.backgroundColor).toBe('transparent')
  })

  it('mirrors --munari-body across scene and page transitions without clobbering backgroundColor', () => {
    const captureRoot = makeCaptureRoot()
    const repaint = vi.fn()
    const source = { repaint }

    writeCaptureBodyColor(captureRoot, '#6a0a16', false, source)
    expect(captureRoot.style.getPropertyValue('--munari-body')).toBe('transparent')
    expect(captureRoot.style.backgroundColor).toBe('transparent')
    expect(repaint).toHaveBeenCalledTimes(1)

    writeCaptureBodyColor(captureRoot, '#6a0a16', false, source)
    expect(repaint).toHaveBeenCalledTimes(1)

    writeCaptureBodyColor(captureRoot, '#6a0a16', true, source)
    expect(captureRoot.style.getPropertyValue('--munari-body')).toBe('#6a0a16')
    expect(captureRoot.style.backgroundColor).toBe('transparent')
    expect(repaint).toHaveBeenCalledTimes(2)

    writeCaptureBodyColor(captureRoot, null, false, source)
    expect(captureRoot.style.getPropertyValue('--munari-body')).toBe('')
    expect(repaint).toHaveBeenCalledTimes(3)
  })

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
