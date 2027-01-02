// @vitest-environment happy-dom
//
// Verifies GpuHost balances GPU frame depth, frame clock, and deferred queues
// across reentrant beginRenderFrame/endRenderFrame (e.g. manual step() inside onFrame).

import { describe, expect, it } from 'vitest'
import { beginGpuFrame, endGpuFrame, retireGpuResource } from './gpuRetire'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { createGpuHost, hostInternals } from './host'

describe('host frame stack', () => {
  it('balances GPU frame depth and deferred queues across reentrant beginRenderFrame/endRenderFrame', () => {
    const stub = stubRenderer()
    const { device } = stub.renderer
    const host = createGpuHost('reentrant-frame')
    const internal = hostInternals.get(host)!
    host.renderer = stub.renderer
    let depth = 0
    internal.setEngine(asGpu<NonNullable<Parameters<typeof internal.setEngine>[0]>>({
      createProximityTracker: () => asGpu({ observe: () => () => {}, sleep() {}, dispose() {} }),
      beginGpuFrame(d) {
        depth += 1
        beginGpuFrame(d)
      },
      endGpuFrame(d) {
        depth -= 1
        endGpuFrame(d)
      },
    }))

    const buf = device.createBuffer({ size: 16, usage: 0 })
    const deferred: string[] = []
    internal.beginRenderFrame(10)
    retireGpuResource(device, buf)
    internal.deferDispose(() => deferred.push('dispose'))

    internal.beginRenderFrame(20)
    expect(internal.frameClockMs()).toBe(20)
    expect(depth).toBe(2)
    internal.endRenderFrame()

    expect(depth).toBe(1)
    expect(internal.frameClockMs()).toBe(10)
    expect(stub.resources.destroyedBuffers.has(buf)).toBe(false)
    expect(deferred).toEqual([])

    internal.endRenderFrame()
    expect(depth).toBe(0)
    expect(stub.resources.destroyedBuffers.has(buf)).toBe(true)
    expect(deferred).toEqual(['dispose'])
  })
})
