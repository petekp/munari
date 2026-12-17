import { describe, expect, it } from 'vitest'
import { WebGPURenderer } from 'three/webgpu'
import { buildWithBuildsInFlight } from './surfacePipelineBuilds'

function deferred() {
  let resolve = () => {}
  let reject = (_cause: Error) => {}
  const promise = new Promise<void>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

const newRenderer = () => Object.create(WebGPURenderer.prototype)
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('buildWithBuildsInFlight', () => {
  it('holds a finished build until the builds still in flight on its renderer settle, whichever started first', async () => {
    const renderer = newRenderer()
    const earlier = deferred()
    const later = deferred()
    const mine = deferred()
    const events: string[] = []
    void buildWithBuildsInFlight(renderer, () => earlier.promise)
    const result = buildWithBuildsInFlight(renderer, () => mine.promise).then(() => events.push('mine resolved'))
    const theirs = buildWithBuildsInFlight(renderer, () => later.promise).catch((error: Error) => error.message)
    mine.resolve()
    await flush()
    earlier.resolve()
    await flush()
    expect(events).toEqual([])
    later.reject(new Error('their failure'))
    await result
    expect(events).toEqual(['mine resolved'])
    expect(await theirs).toBe('their failure')
  })

  it('rejects with its own failure only after the others settle, and ignores other renderers', async () => {
    const renderer = newRenderer()
    const other = deferred()
    const elsewhere = deferred()
    const mine = deferred()
    let settled = false
    void buildWithBuildsInFlight(renderer, () => other.promise)
    void buildWithBuildsInFlight(newRenderer(), () => elsewhere.promise)
    const result = buildWithBuildsInFlight(renderer, () => mine.promise).catch((error: Error) => {
      settled = true
      return error.message
    })
    mine.reject(new Error('my failure'))
    await flush()
    expect(settled).toBe(false)
    other.resolve()
    expect(await result).toBe('my failure')
  })
})
