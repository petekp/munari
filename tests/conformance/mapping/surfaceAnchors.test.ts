// @vitest-environment happy-dom
//
// The anchor transaction — all of a paint's anchors, or none of them.
//
// Real elements, not stubs: the attribute selector is half of what this
// pins, and a stub answering every query with the same list would pass
// whatever selector the code drifted to.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRasterizedSource, surfaceAnchorSet, fitSurfaceView, surfaceViewRegion, type DomPaintReceipt, type SourceUvRect, type SurfaceAnchorReading } from '@munari/core'
import { handCranked, installRasterContext } from '../paint/captureEngineHarnesses'

const paint = (
  anchors: SurfaceAnchorReading,
  width = 200,
  height = 100,
): DomPaintReceipt =>
  Object.freeze({
    frame: Object.freeze({ sourceId: 7, generation: 1 }),
    paintedSize: Object.freeze([width, height] as const),
    anchors,
    storeSize: Object.freeze([width * 2, height * 2] as const),
    boxStore: Object.freeze([width * 2, height * 2] as const),
    changesDuringPaint: 0,
    readAt: null,
    read: 1,
  })

const measured = (boxes: Readonly<Record<string, SourceUvRect>>): SurfaceAnchorReading => ({ status: 'measured', boxes })
const UNMEASURED: SurfaceAnchorReading = { status: 'unmeasured' }
const INVALID: SurfaceAnchorReading = { status: 'invalid' }

const node = (key: string, rect: DOMRect) => {
  const el = document.createElement('div')
  el.dataset.munariAnchor = key
  el.getBoundingClientRect = () => rect
  return el
}

const root = (nodes: HTMLElement[], rect = new DOMRect(10, 20, 200, 100), layout = [rect.width, rect.height]) => {
  const el = document.createElement('div')
  el.append(...nodes)
  el.getBoundingClientRect = () => rect
  Object.defineProperty(el, 'offsetWidth', { value: layout[0] })
  Object.defineProperty(el, 'offsetHeight', { value: layout[1] })
  return el
}

const rect = (uMin: number): SourceUvRect =>
  Object.freeze({ uMin, vMin: 0.2, uMax: uMin + 0.1, vMax: 0.4, cssWidth: 20, cssHeight: 20 })

describe('the anchors a paint measures', () => {
  let restoreContext = () => {}
  beforeEach(() => {
    restoreContext = installRasterContext()
  })
  afterEach(() => {
    restoreContext()
    document.body.replaceChildren()
    document.body.style.transform = ''
    document.body.style.zoom = ''
  })

  const painted = async (content: HTMLElement, width = 200, height = 100) => {
    const source = createRasterizedSource(
      () => Promise.resolve(document.createElement('canvas')),
      'test',
      content,
      width,
      height,
      {},
      handCranked().clock,
    )
    for (let i = 0; i < 8; i++) await Promise.resolve()
    const reading = source.currentPaint()?.anchors
    source.dispose()
    if (!reading) throw new Error('the source published no paint')
    return reading
  }

  const boxesOf = (reading: SurfaceAnchorReading) => {
    if (reading.status !== 'measured') throw new Error(`expected measured anchors, read ${reading.status}`)
    return reading.boxes
  }

  it('publishes bottom-left normalized source UVs and keeps CSS size physical', async () => {
    const meter = boxesOf(await painted(root([node('meter', new DOMRect(60, 45, 80, 40))]))).meter
    // Left edge 50px into a 200px paint; the v axis runs up from the bottom,
    // so the DOM's TOP edge is the larger v.
    expect(meter?.uMin).toBeCloseTo(0.25, 12)
    expect(meter?.uMax).toBeCloseTo(0.65, 12)
    expect(meter?.vMin).toBeCloseTo(1 - 65 / 100, 12)
    expect(meter?.vMax).toBeCloseTo(1 - 25 / 100, 12)
    expect(meter?.cssWidth).toBe(80)
    expect(meter?.cssHeight).toBe(40)
  })

  it('freezes the record and every box in it', async () => {
    const anchors = boxesOf(await painted(root([node('meter', new DOMRect(60, 45, 80, 40))])))
    expect(Object.isFrozen(anchors)).toBe(true)
    expect(Object.isFrozen(anchors.meter)).toBe(true)
  })

  it('normalizes to the painted size, not to the root\'s own layout box', async () => {
    // A root laid out wider than the box the paint holds: the pixels span
    // 200 px, so a box 50 px in sits a quarter of the way across.
    const content = root([node('meter', new DOMRect(60, 45, 80, 40))], new DOMRect(10, 20, 260, 100))
    expect(boxesOf(await painted(content)).meter?.uMin).toBeCloseTo(0.25, 12)
  })

  it('rejects a duplicate key', async () => {
    // Two boxes claiming one name: whichever the selector reaches second
    // would silently win, and an object on the first would move to the
    // second's place with nothing reporting a change.
    const content = root([node('meter', new DOMRect(0, 0, 10, 10)), node('meter', new DOMRect(50, 0, 10, 10))])
    expect((await painted(content)).status).toBe('invalid')
  })

  it('rejects an anchor left without a name', async () => {
    const content = root([node('', new DOMRect(0, 0, 10, 10))])
    expect((await painted(content)).status).toBe('invalid')
  })

  const under = (transform: string, content: HTMLElement) => {
    document.body.style.transform = transform
    return content
  }

  it('undoes an ancestor\'s translation and positive scale exactly', async () => {
    const content = under(
      'matrix3d(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 30, 40, 7, 1)',
      root([node('meter', new DOMRect(110, 90, 160, 80))], new DOMRect(10, 20, 400, 200), [200, 100]),
    )
    const meter = boxesOf(await painted(content)).meter
    expect(meter?.uMin).toBeCloseTo(0.25, 12)
    expect(meter?.vMax).toBeCloseTo(1 - 35 / 100, 12)
    expect(meter?.cssWidth).toBe(80)
    expect(meter?.cssHeight).toBe(40)
  })

  it('cannot place boxes under a rotation, whose client rects bound a turned box', async () => {
    const content = under('matrix(0.966, 0.259, -0.259, 0.966, 0, 0)', root([node('meter', new DOMRect(60, 45, 80, 40))]))
    expect((await painted(content)).status).toBe('unmeasured')
  })

  it('cannot place boxes under a mirror', async () => {
    const content = under('matrix(-1, 0, 0, 1, 0, 0)', root([node('meter', new DOMRect(60, 45, 80, 40))]))
    expect((await painted(content)).status).toBe('unmeasured')
  })

  it('cannot place boxes in a paint with no area', async () => {
    expect((await painted(root([node('meter', new DOMRect(60, 45, 80, 40))]), 0, 100)).status).toBe('unmeasured')
  })

  it('rejects a key named twice under a rotation as it does flat', async () => {
    const content = under(
      'matrix(0.966, 0.259, -0.259, 0.966, 0, 0)',
      root([node('meter', new DOMRect(0, 0, 10, 10)), node('meter', new DOMRect(50, 0, 10, 10))]),
    )
    expect((await painted(content)).status).toBe('invalid')
  })

  it('cannot place boxes whose client size its transforms do not explain', async () => {
    const content = root([node('meter', new DOMRect(60, 45, 80, 40))], new DOMRect(10, 20, 240, 120), [200, 100])
    expect((await painted(content)).status).toBe('unmeasured')
  })

  it('rejects zoomed content flat and under a rotation', async () => {
    document.body.style.zoom = '1.2'
    expect((await painted(root([node('meter', new DOMRect(60, 45, 80, 40))]))).status).toBe('invalid')
    const tilted = under('matrix(0.966, 0.259, -0.259, 0.966, 0, 0)', root([node('meter', new DOMRect(60, 45, 80, 40))]))
    expect((await painted(tilted)).status).toBe('invalid')
  })

  it('keeps a key named like an Object member as the record\'s own entry', async () => {
    const anchors = boxesOf(await painted(root([node('__proto__', new DOMRect(60, 45, 80, 40))])))
    expect(Object.hasOwn(anchors, '__proto__')).toBe(true)
    expect(surfaceAnchorSet(paint(measured({})), ['toString'])).toBeNull()
  })

  it('answers content that names no anchors with an empty record', async () => {
    expect(await painted(root([]))).toEqual({ status: 'measured', boxes: {} })
  })

  // A capture takes tens of milliseconds, and the content keeps laying out
  // while it runs. The anchors on a receipt must be where the boxes stood
  // when the capture read the DOM, beside the painted size read at the same
  // instant, or an object placed from them stands where the pixels are not.
  it('stamps each receipt with the anchors its capture read, not where they stood at completion', async () => {
    let finish = () => {}
    const rasterize = () =>
      new Promise<HTMLCanvasElement>((resolve) => {
        finish = () => resolve(document.createElement('canvas'))
      })
    let meterLeft = 10
    const meter = document.createElement('i')
    meter.dataset.munariAnchor = 'meter'
    meter.getBoundingClientRect = () => new DOMRect(meterLeft, 0, 20, 10)
    const content = root([meter], new DOMRect(0, 0, 100, 50))
    const time = handCranked()
    const source = createRasterizedSource(rasterize, 'test', content, 100, 50, {}, time.clock)
    const drain = async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve()
    }
    const stamped = (reading: SurfaceAnchorReading | undefined) =>
      reading?.status === 'measured' ? reading.boxes.meter?.uMin : undefined
    await drain()

    meterLeft = 60
    finish()
    await drain()
    expect(stamped(source.currentPaint()?.anchors)).toBeCloseTo(0.1, 12)

    source.repaint()
    time.pass(1000)
    await drain()
    finish()
    await drain()
    expect(stamped(source.currentPaint()?.anchors)).toBeCloseTo(0.6, 12)
    source.dispose()
  })
})

describe('an anchor set is one paint\'s, whole or not at all', () => {
  it('pairs the listed anchors with the painted size of the same paint', () => {
    const painted = paint(measured({ meter: rect(0.1), readout: rect(0.5) }), 288, 122)
    const set = surfaceAnchorSet(painted, ['meter'] as const)
    expect(set?.anchors).toEqual({ meter: rect(0.1) })
    expect(set?.paintedSize).toBe(painted.paintedSize)
  })

  it('rejects a paint missing a listed key, keeping none of the ones it holds', () => {
    expect(surfaceAnchorSet(paint(measured({ meter: rect(0.1) })), ['meter', 'readout'] as const)).toBeNull()
  })

  it('yields no set from a paint that could not place its boxes or whose content is invalid', () => {
    expect(surfaceAnchorSet(paint(UNMEASURED), [] as const)).toBeNull()
    expect(surfaceAnchorSet(paint(INVALID), [] as const)).toBeNull()
  })
})

describe('a view of one paint', () => {
  const a = { uMin: 0.125, uMax: 0.375, vMin: 0.75, vMax: 1, cssWidth: 50, cssHeight: 25 }
  const b = { uMin: 0.5, uMax: 0.875, vMin: 0.25, vMax: 0.5, cssWidth: 75, cssHeight: 25 }
  const receipt = paint(measured({ a, b }))

  it('includes both endpoints in either order, measured in CSS pixels even at double density', () => {
    const span = { uMin: 0.125, uMax: 0.875, vMin: 0.25, vMax: 1, cssWidth: 150, cssHeight: 75 }
    expect(surfaceViewRegion(receipt, 'b', 'a')).toEqual(span)
    expect(surfaceViewRegion(receipt, 'a', 'b')).toEqual(span)
    expect(surfaceViewRegion(receipt, 'b')).toEqual(b)
  })

  it('never substitutes the whole surface for a missing, collapsed or unmeasured anchor', () => {
    expect(surfaceViewRegion(receipt, 'a', 'gone')).toBeNull()
    expect(surfaceViewRegion(receipt, 'a', 'toString')).toBeNull()
    expect(surfaceViewRegion(paint(measured({ a, b: { ...b, cssWidth: 0 } })), 'a', 'b')).toBeNull()
    expect(surfaceViewRegion(paint(UNMEASURED), 'b')).toBeNull()
    expect(surfaceViewRegion(paint(INVALID))).toEqual({ uMin: 0, uMax: 1, vMin: 0, vMax: 1, cssWidth: 200, cssHeight: 100 })
  })

  it('omits letterbox space from hits and clips the visible source for cover in each direction', () => {
    expect(fitSurfaceView(a, 120, 120, 'contain')).toEqual({ width: 120, height: 60, uMin: 0.125, uMax: 0.375, vMin: 0.75, vMax: 1 })
    expect(fitSurfaceView(a, 120, 120, 'cover')).toEqual({ width: 120, height: 120, uMin: 0.1875, uMax: 0.3125, vMin: 0.75, vMax: 1 })
    expect(fitSurfaceView(a, 120, 30, 'cover')).toEqual({ width: 120, height: 30, uMin: 0.125, uMax: 0.375, vMin: 0.8125, vMax: 0.9375 })
    expect(fitSurfaceView(a, 120, 0, 'cover')).toBeNull()
  })
})
