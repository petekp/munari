// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { uploadNewPaint } from './surfaceDom'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'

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
    const state = { lastPaint: -1, extraUploads: 0 }
    for (const readAt of [100, 200]) {
      capture.painted = true
      capture.paintCount += 1
      capture.readAt = readAt
      uploadNewPaint(source, texture, state, false)
      uploadNewPaint(source, texture, state, false)
    }
    return uploads
  }

  it('uploads a trailing draw’s paint again a frame later, dating both uploads by that paint', () => {
    expect(uploadsOf(true)).toEqual([100, 100, 200, 200])
  })

  it('dates each upload of a draw that does not trail by its own paint', () => {
    expect(uploadsOf(false)).toEqual([100, 200])
  })

  it('uploads a retouch once, not as a new paint, and only from the store its paint filled', () => {
    const { capture, engine } = makeCrossingTestCapture(() => {})
    let count = 0
    const retouches = { count: () => count, subscribe: () => () => {}, shown: () => {}, follow: () => () => {} }
    capture.painted = true
    capture.paintCount = 1
    capture.readAt = 100
    const source = { ...engine.createSource(document.createElement('div'), 200, 100), retouches }
    const { canvas } = source
    ;[canvas.width, canvas.height] = [200, 100]
    const uploads: (number | null)[] = []
    const texture = makeCrossingTestEngine({
      onUpload: (_generation, _read, readAt) => uploads.push(readAt),
      uploaded: () => uploads.length > 0,
      uploadedGen: () => 1,
      uploadedRead: () => 1,
    }).createGpuSurfaceTexture()
    const state = { lastPaint: -1, extraUploads: 0 }
    expect(uploadNewPaint(source, texture, state, false)).toBe(true)
    count += 1
    canvas.width = 260
    uploadNewPaint(source, texture, state, false)
    expect(uploads).toEqual([100])
    canvas.width = 200
    expect(uploadNewPaint(source, texture, state, false)).toBe(false)
    expect(uploadNewPaint(source, texture, state, false)).toBe(false)
    expect(uploads).toEqual([100, 100])
  })
})
