import { afterEach, describe, expect, it } from 'vitest'
import { installPassTimer } from './passTimer.mjs'

type Interval = [bigint, bigint]

interface PendingRead {
  resolve: () => void
  reject: (err?: Error) => void
  destroyed: number
}

interface PassTimerState {
  frames: number
  passMs: number
  passes: number
  untimed: number
  pending: number
  timed: boolean
  paused: boolean
  onSample: ((ms: number | null, passDurations: number[] | null) => void) | null
}

interface FakeWindow {
  passTimer?: PassTimerState
}

interface FakeDescriptor {
  requiredFeatures?: string[]
}

const MS = 1_000_000n

const restoreKeys = ['window', 'requestAnimationFrame', 'GPUAdapter', 'GPUDevice', 'GPUCommandEncoder', 'GPUQueue', 'GPUBufferUsage', 'GPUMapMode'] as const

function setupHarness() {
  const saved = new Map<string, PropertyDescriptor | undefined>()
  for (const key of restoreKeys) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key))

  const rafQueue: FrameRequestCallback[] = []
  const reads: PendingRead[] = []
  const destroyed = { count: 0 }
  const bufferData = new WeakMap<object, BigUint64Array>()
  const bufferReads = new WeakMap<object, PendingRead>()

  class FakeAdapter {
    features = new Set(['timestamp-query'])
    requestDevice(_descriptor?: FakeDescriptor) {
      return new FakeDevice()
    }
  }
  class FakeBuffer {
    readonly size: number
    constructor(size: number) {
      this.size = size
    }
    mapAsync(_mode: number) {
      return new Promise<void>((resolve, reject) => {
        const entry: PendingRead = { resolve, reject, destroyed: 0 }
        bufferReads.set(this, entry)
        reads.push(entry)
      })
    }
    getMappedRange() {
      const data = bufferData.get(this)
      if (!data) throw new Error('missing mapped timestamp buffer')
      return data.buffer
    }
    destroy() {
      destroyed.count++
      const entry = bufferReads.get(this)
      if (entry) entry.destroyed++
    }
  }
  class FakeQuerySet {
    destroy() {
      destroyed.count++
    }
  }
  class FakeCommandEncoder {
    private nextIntervals: Interval[] = []
    private readBuffer: FakeBuffer | null = null
    setIntervals(intervals: Interval[]) {
      this.nextIntervals = intervals
    }
    beginRenderPass(descriptor: FakeDescriptor) {
      return descriptor
    }
    resolveQuerySet() {}
    copyBufferToBuffer(_src: FakeBuffer, _srcOffset: number, dst: FakeBuffer) {
      this.readBuffer = dst
    }
    finish() {
      const data = new BigUint64Array(this.nextIntervals.length * 2)
      for (let i = 0; i < this.nextIntervals.length; i++) {
        const pair = this.nextIntervals[i]
        if (!pair) continue
        data[i * 2] = pair[0]
        data[i * 2 + 1] = pair[1]
      }
      if (this.readBuffer) bufferData.set(this.readBuffer, data)
      return {}
    }
  }
  class FakeDevice {
    createCommandEncoder() {
      return new FakeCommandEncoder()
    }
    createQuerySet() {
      return new FakeQuerySet()
    }
    createBuffer({ size }: { size: number }) {
      return new FakeBuffer(size)
    }
  }
  class FakeQueue {
    submit(_buffers: object[]) {}
  }

  const fakeWindow: FakeWindow = {}
  const raf = (cb: FrameRequestCallback) => {
    rafQueue.push(cb)
    return rafQueue.length
  }

  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: fakeWindow })
  Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, writable: true, value: raf })
  Object.defineProperty(globalThis, 'GPUAdapter', { configurable: true, writable: true, value: FakeAdapter })
  Object.defineProperty(globalThis, 'GPUDevice', { configurable: true, writable: true, value: FakeDevice })
  Object.defineProperty(globalThis, 'GPUCommandEncoder', { configurable: true, writable: true, value: FakeCommandEncoder })
  Object.defineProperty(globalThis, 'GPUQueue', { configurable: true, writable: true, value: FakeQueue })
  Object.defineProperty(globalThis, 'GPUBufferUsage', {
    configurable: true,
    writable: true,
    value: { QUERY_RESOLVE: 1, COPY_SRC: 2, MAP_READ: 4, COPY_DST: 8 },
  })
  Object.defineProperty(globalThis, 'GPUMapMode', { configurable: true, writable: true, value: { READ: 1 } })

  // SAFETY: evaluates installPassTimer via Function to verify evaluateOnNewDocument self-containment.
  const install = new Function(`return (${installPassTimer.toString()})`)() as () => void
  install()

  const adapter = new FakeAdapter()
  const device = adapter.requestDevice({})
  const queue = new FakeQueue()
  const timer = fakeWindow.passTimer
  if (!timer) throw new Error('installPassTimer did not attach window.passTimer')

  const record = (intervals: Interval[]) => {
    const encoder = device.createCommandEncoder()
    encoder.setIntervals(intervals)
    for (let i = 0; i < intervals.length; i++) encoder.beginRenderPass({})
    return encoder.finish()
  }

  const submit = (batches: Interval[][]) => {
    const commands = batches.map((intervals) => record(intervals))
    queue.submit(commands)
  }

  const closeRaf = () => {
    const batch = rafQueue.splice(0, rafQueue.length)
    for (const cb of batch) cb(0)
  }

  const flushReads = async (order?: number[]) => {
    const pending = order ? order.map((index) => reads[index]).filter((entry): entry is PendingRead => Boolean(entry)) : reads.splice(0, reads.length)
    if (order) reads.length = 0
    for (const entry of pending) entry.resolve()
    for (let i = 0; i < 6; i++) await Promise.resolve()
  }

  const restore = () => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }

  return { timer, device, queue, record, submit, closeRaf, flushReads, reads, destroyed, restore }
}

let activeRestore: (() => void) | null = null

afterEach(() => {
  activeRestore?.()
  activeRestore = null
})

function start() {
  const harness = setupHarness()
  activeRestore = harness.restore
  return harness
}

describe('passTimer', () => {
  it('sums separate passes without counting the idle gap between them', async () => {
    const h = start()
    const samples: Array<number | null> = []
    h.timer.onSample = (ms) => samples.push(ms)

    h.submit([[[1n * MS, 3n * MS], [8n * MS, 11n * MS]]])
    h.closeRaf()
    await h.flushReads()

    expect(h.timer.frames).toBe(1)
    expect(h.timer.passes).toBe(2)
    expect(h.timer.untimed).toBe(0)
    expect(h.timer.pending).toBe(0)
    expect(h.timer.passMs).toBeCloseTo(5, 6)
    expect(samples).toEqual([5])
  })

  it('counts touching passes once each with no gap', async () => {
    const h = start()
    h.submit([[[1n * MS, 3n * MS], [3n * MS, 6n * MS]]])
    h.closeRaf()
    await h.flushReads()

    expect(h.timer.passMs).toBeCloseTo(5, 6)
    expect(h.timer.untimed).toBe(0)
  })

  it('counts nested passes by their outer active interval only', async () => {
    const h = start()
    h.submit([[[1n * MS, 10n * MS], [3n * MS, 6n * MS]]])
    h.closeRaf()
    await h.flushReads()

    expect(h.timer.passMs).toBeCloseTo(9, 6)
    expect(h.timer.untimed).toBe(0)
  })

  it('merges unsorted partly overlapping passes and overlapping tile clusters', async () => {
    const h = start()
    const samples: Array<number | null> = []
    h.timer.onSample = (ms) => samples.push(ms)

    h.submit([[[3n * MS, 8n * MS], [1n * MS, 5n * MS]]])
    h.closeRaf()
    await h.flushReads()
    expect(h.timer.passMs).toBeCloseTo(7, 6)

    h.submit([[
      [10n * MS, 16n * MS],
      [10n * MS, 15n * MS],
      [11n * MS, 16n * MS],
      [11n * MS, 15n * MS],
      [12n * MS, 16n * MS],
      [13n * MS, 16n * MS],
      [12n * MS, 15n * MS],
      [14n * MS, 16n * MS],
    ]])
    h.closeRaf()
    await h.flushReads()

    expect(h.timer.frames).toBe(2)
    expect(h.timer.passes).toBe(10)
    expect(h.timer.passMs).toBeCloseTo(13, 6)
    expect(samples).toEqual([7, 6])
  })

  it('unions overlapping submissions within one frame even when readbacks resolve out of order', async () => {
    const h = start()
    const samples: Array<number | null> = []
    const perPass: Array<number[] | null> = []
    h.timer.onSample = (ms, durations) => {
      samples.push(ms)
      perPass.push(durations)
    }

    h.submit([[[1n * MS, 5n * MS]]])
    h.submit([[[3n * MS, 8n * MS]]])
    expect(h.timer.frames).toBe(1)
    expect(h.timer.passes).toBe(2)
    expect(h.timer.pending).toBe(1)

    h.closeRaf()
    await h.flushReads([1, 0])

    expect(h.timer.pending).toBe(0)
    expect(h.timer.untimed).toBe(0)
    expect(h.timer.passMs).toBeCloseTo(7, 6)
    expect(samples).toEqual([7])
    expect(perPass).toEqual([[4, 5]])
    const durations = perPass[0] ?? []
    expect(samples[0] ?? Infinity).toBeLessThan(durations.reduce((a, b) => a + b, 0))
  })

  it('leaves out idle gaps between two submissions in the same frame', async () => {
    const h = start()
    h.submit([[[1n * MS, 3n * MS]]])
    h.submit([[[10n * MS, 12n * MS]]])
    h.closeRaf()
    await h.flushReads()

    expect(h.timer.frames).toBe(1)
    expect(h.timer.passMs).toBeCloseTo(4, 6)
    expect(h.timer.untimed).toBe(0)
  })

  it('keeps submissions in consecutive animation frames separate', async () => {
    const h = start()
    const samples: Array<number | null> = []
    h.timer.onSample = (ms) => samples.push(ms)

    h.submit([[[1n * MS, 4n * MS]]])
    h.closeRaf()
    h.submit([[[2n * MS, 6n * MS]]])
    h.closeRaf()
    await h.flushReads()

    expect(h.timer.frames).toBe(2)
    expect(h.timer.passes).toBe(2)
    expect(h.timer.passMs).toBeCloseTo(7, 6)
    expect(samples).toEqual([3, 4])
  })

  it('drops a submission with a reversed timestamp pair and counts its passes as untimed', async () => {
    const h = start()
    const samples: Array<number | null> = []
    h.timer.onSample = (ms) => samples.push(ms)

    h.submit([[[1n * MS, 3n * MS], [5n * MS, 4n * MS]]])
    h.closeRaf()
    await h.flushReads()

    expect(h.timer.passMs).toBe(0)
    expect(h.timer.untimed).toBe(2)
    expect(h.timer.pending).toBe(0)
    expect(samples).toEqual([null])
  })

  it('drops the whole frame when the second submission contains a reversed pair', async () => {
    const h = start()
    const samples: Array<number | null> = []
    const perPass: Array<number[] | null> = []
    h.timer.onSample = (ms, durations) => {
      samples.push(ms)
      perPass.push(durations)
    }

    h.submit([[[1n * MS, 4n * MS]]])
    h.submit([[[6n * MS, 5n * MS], [7n * MS, 9n * MS]]])
    h.closeRaf()
    await h.flushReads()

    expect(h.timer.passMs).toBe(0)
    expect(h.timer.untimed).toBe(3)
    expect(h.timer.pending).toBe(0)
    expect(samples).toEqual([null])
    expect(perPass).toEqual([null])
  })

  it('drops a frame whose union is at or above 1000 ms', async () => {
    const h = start()
    const samples: Array<number | null> = []
    h.timer.onSample = (ms) => samples.push(ms)

    h.submit([[[0n, 1000n * MS]]])
    h.closeRaf()
    await h.flushReads()

    expect(h.timer.passMs).toBe(0)
    expect(h.timer.untimed).toBe(1)
    expect(samples).toEqual([null])
  })

  it('preserves precision for 64-bit timestamps above Number.MAX_SAFE_INTEGER', async () => {
    const h = start()
    const base = 10_000_000_000_000_000n
    h.submit([[[base + 1_250_000n, base + 4_500_000n], [base + 3_000_000n, base + 6_750_000n]]])
    h.closeRaf()
    await h.flushReads()

    expect(h.timer.passMs).toBeCloseTo(5.5, 6)
    expect(h.timer.untimed).toBe(0)
  })

  it('closes and counts an open frame on pause, ignores paused work, and skips empty submissions', async () => {
    const h = start()
    const samples: Array<number | null> = []
    h.timer.onSample = (ms) => samples.push(ms)

    h.queue.submit([h.device.createCommandEncoder().finish()])
    expect(h.timer.frames).toBe(0)
    expect(h.timer.pending).toBe(0)

    h.submit([[[1n * MS, 4n * MS]]])
    h.timer.paused = true
    expect({ ...h.timer }.paused).toBe(true)

    h.submit([[[5n * MS, 9n * MS]]])
    expect(h.timer.frames).toBe(1)
    expect(h.timer.passes).toBe(1)

    await h.flushReads()
    expect(h.timer.pending).toBe(0)
    expect(h.timer.passMs).toBeCloseTo(3, 6)
    expect(samples).toEqual([3])
  })

  it('marks a frame untimed when its readback rejects and still drains pending', async () => {
    const h = start()
    const samples: Array<number | null> = []
    h.timer.onSample = (ms) => samples.push(ms)

    h.submit([[[1n * MS, 4n * MS]]])
    h.closeRaf()
    h.reads.splice(0, 1)[0]?.reject(new Error('device lost'))
    for (let i = 0; i < 6; i++) await Promise.resolve()

    expect(h.timer.pending).toBe(0)
    expect(h.timer.passMs).toBe(0)
    expect(h.timer.untimed).toBe(1)
    expect(samples).toEqual([null])
  })
})
