// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createRasterizedSource,
  captureWritesFilter,
  openCaptureWrites,
  type CaptureClock,
  type RasterImage,
} from '@munari/core'

function handCranked() {
  let now = 0
  const waits: { at: number; run: () => void }[] = []
  const clock: CaptureClock = {
    now: () => now,
    wait: (run, ms) => {
      const entry = { at: now + ms, run }
      waits.push(entry)
      return () => {
        const at = waits.indexOf(entry)
        if (at >= 0) waits.splice(at, 1)
      }
    },
    afterFrame: (run) => {
      let isCancelled = false
      queueMicrotask(() => { if (!isCancelled) run() })
      return () => { isCancelled = true }
    },
  }
  return {
    clock,
    pass(ms: number) {
      now += ms
      for (const entry of [...waits]) {
        if (entry.at > now) continue
        waits.splice(waits.indexOf(entry), 1)
        entry.run()
      }
    },
  }
}

const drain = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

function watched(root: Node, followed = true) {
  const delivered: MutationRecord[] = []
  let lateChanges = 0
  const withoutCaptureWrites = captureWritesFilter(() => { lateChanges++ })
  const observer = new MutationObserver((records) => {
    delivered.push(...withoutCaptureWrites(records, followed))
  })
  observer.observe(root, { subtree: true, attributes: true, attributeOldValue: true, characterData: true, characterDataOldValue: true })
  return { delivered, lateChanges: () => lateChanges, stop: () => observer.disconnect() }
}

function titled(text: string) {
  const root = document.createElement('div')
  const title = document.createElement('p')
  title.textContent = text
  root.append(title)
  document.body.append(root)
  const node = title.firstChild
  if (!(node instanceof Text)) throw new Error('the title has no text node')
  return { root, title, text: node }
}

describe('capture writes', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('drops text a capture writes and restores', async () => {
    const { root, text } = titled('The Starry Night.webp')
    const watch = watched(root)
    const end = openCaptureWrites(root)
    text.data = 'X'
    text.data = 'The Starry Night.webp'
    await drain()
    text.data = 'The Starry Ni…'
    await drain()
    text.data = 'The Starry Night.webp'
    await drain()
    end()
    await drain()
    expect(watch.delivered).toEqual([])
    expect(watch.lateChanges()).toBe(0)
    watch.stop()
  })

  it('drops an inline style a capture forces and restores', async () => {
    const { root, title } = titled('Title')
    title.style.color = 'red'
    const watch = watched(root)
    const end = openCaptureWrites(root)
    title.style.setProperty('display', 'block', 'important')
    await drain()
    title.style.cssText = 'color: red;'
    await drain()
    end()
    await drain()
    expect(watch.delivered).toEqual([])
    expect(watch.lateChanges()).toBe(0)
    watch.stop()
  })

  it('drops a style forced on an element that had no style attribute', async () => {
    const { root, title } = titled('Title')
    const watch = watched(root)
    const end = openCaptureWrites(root)
    title.style.setProperty('display', 'block', 'important')
    await drain()
    title.style.cssText = ''
    end()
    await drain()
    expect(watch.delivered).toEqual([])
    expect(watch.lateChanges()).toBe(0)
    watch.stop()
  })

  it('holds a write made in the same task that ends the capture', async () => {
    const { root, text } = titled('Draft')
    const watch = watched(root)
    const end = openCaptureWrites(root)
    text.data = 'X'
    text.data = 'Draft'
    end()
    await drain()
    expect(watch.delivered).toEqual([])
    expect(watch.lateChanges()).toBe(0)
    watch.stop()
  })

  it('reports nothing for a change that arrived while the observer was not following', async () => {
    const { root, text } = titled('Draft')
    const watch = watched(root, false)
    const end = openCaptureWrites(root)
    text.data = 'Saved'
    await drain()
    end()
    await drain()
    expect(watch.delivered).toEqual([])
    expect(watch.lateChanges()).toBe(0)
    watch.stop()
  })

  it('reports a text change that outlasts the capture once, when the capture ends', async () => {
    const { root, text } = titled('Draft')
    const watch = watched(root)
    const end = openCaptureWrites(root)
    text.data = 'Saved'
    await drain()
    text.data = 'Saved again'
    await drain()
    expect(watch.lateChanges()).toBe(0)
    end()
    await drain()
    expect(watch.delivered).toEqual([])
    expect(watch.lateChanges()).toBe(1)
    watch.stop()
  })

  it('delivers changes outside an open capture as they happen', async () => {
    const { text } = titled('Draft')
    const other = titled('Other')
    const watch = watched(document.body)
    const end = openCaptureWrites(other.root)
    text.data = 'Saved'
    await drain()
    end()
    expect(watch.delivered.map((record) => record.target)).toEqual([text])
    watch.stop()
  })
})

describe('a live rasterized source', () => {
  const realGetContext = HTMLCanvasElement.prototype.getContext

  beforeEach(() => {
    const context = { drawImage() {}, setTransform() {}, clearRect() {} }
    // SAFETY: test stub supplies the three 2D canvas operations the rasterizer uses.
    HTMLCanvasElement.prototype.getContext = ((id: string) =>
      id === '2d' ? context : null) as typeof realGetContext
  })

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = realGetContext
    document.body.innerHTML = ''
  })

  function clampingSource(time: ReturnType<typeof handCranked>, edit?: (text: Text) => void) {
    let captures = 0
    const source = createRasterizedSource(
      async (element): Promise<RasterImage> => {
        captures++
        const text = element.querySelector('p')?.firstChild
        if (!(text instanceof Text)) throw new Error('the content has no title text')
        const original = text.data
        text.data = 'X'
        text.data = original.slice(0, 4) + '…'
        await Promise.resolve()
        edit?.(text)
        if (text.data === original.slice(0, 4) + '…') text.data = original
        return new Image(100, 100)
      },
      'test',
      '<div><p>The Starry Night.webp</p></div>',
      100,
      100,
      { live: true },
      time.clock,
    )
    return { source, captures: () => captures }
  }

  it('does not capture again for its own rasterizer writes', async () => {
    const time = handCranked()
    const { captures } = clampingSource(time)
    await drain()
    for (let i = 0; i < 10; i++) {
      time.pass(1000)
      await drain()
    }
    expect(captures()).toBe(1)
  })

  it('captures again for an edit made during a capture', async () => {
    const time = handCranked()
    let edited = false
    const { captures } = clampingSource(time, (text) => {
      if (edited) return
      edited = true
      text.data = 'Edited'
    })
    await drain()
    for (let i = 0; i < 10; i++) {
      time.pass(1000)
      await drain()
    }
    expect(captures()).toBe(2)
  })
})
