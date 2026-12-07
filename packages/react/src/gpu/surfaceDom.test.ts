// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { ACTIVE_ATTR, HOVER_ATTR } from '@munari/core'
import { makeCaptureRoot, observeSurfaceMutations, uploadNewPaint, writeCaptureBodyColor } from './surfaceDom'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'

describe('surfaceDom capture container helpers', () => {
  it('mirrors --munari-body across scene and page transitions without clobbering backgroundColor', () => {
    const captureRoot = makeCaptureRoot()
    const repaint = vi.fn()
    const source = { repaint }

    writeCaptureBodyColor(captureRoot, '#6a0a16', false, source)
    expect(captureRoot.style.getPropertyValue('--munari-body')).toBe('transparent')
    expect(captureRoot.style.backgroundColor).toBe('')
    expect(repaint).toHaveBeenCalledTimes(1)

    writeCaptureBodyColor(captureRoot, '#6a0a16', false, source)
    expect(repaint).toHaveBeenCalledTimes(1)

    writeCaptureBodyColor(captureRoot, '#6a0a16', true, source)
    expect(captureRoot.style.getPropertyValue('--munari-body')).toBe('#6a0a16')
    expect(captureRoot.style.backgroundColor).toBe('')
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

describe('uploading a new paint', () => {
  const uploadsOf = (drawTrailsPaint: boolean) => {
    const { capture, engine } = makeCrossingTestCapture(() => {})
    capture.drawTrailsPaint = drawTrailsPaint
    const source = engine.createSource(document.createElement('div'), 200, 100)
    const uploads: (number | null)[] = []
    const texture = makeCrossingTestEngine({
      onUpload: (_generation, _read, readAt) => uploads.push(readAt),
      uploaded: () => uploads.length > 0,
      uploadedGen: () => 1,
      uploadedRead: () => 1,
    }).createGpuSurfaceTexture()
    const state = { lastPaint: -1, extraUploads: 0, paintReadAt: null }
    for (const readAt of [100, 200]) {
      capture.painted = true
      capture.paintCount += 1
      capture.readAt = readAt
      uploadNewPaint(source, texture, state, false)
      uploadNewPaint(source, texture, state, false)
    }
    return uploads
  }

  it('dates a trailing draw’s first upload by the paint before it, and its repeat a frame later by its own paint', () => {
    expect(uploadsOf(true)).toEqual([null, 100, 100, 200])
  })

  it('dates each upload of a draw that does not trail by its own paint', () => {
    expect(uploadsOf(false)).toEqual([100, 200])
  })
})
