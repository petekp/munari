// GPU loss on the display — pair Chrome's trace with WindowServer pixels.
// A frame counter in the page identifies images even when Chrome's GPU and
// its clocked screencast disappear together. Time only aligns trace events.

import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

export function displayRecorder(output) {
  if (process.platform !== 'darwin') throw new Error('--display requires macOS and ScreenCaptureKit')
  const executable = path.join(output, 'lossDisplay')
  execFileSync('clang', ['-fobjc-arc', '-framework', 'AppKit', '-framework', 'ScreenCaptureKit', '-framework', 'CoreVideo',
    '-framework', 'CoreMedia', '-framework', 'ImageIO', '-framework', 'CoreGraphics', path.join(import.meta.dirname, 'lossDisplay.m'), '-o', executable])
  const scale = Number(execFileSync(executable, { encoding: 'utf8' }))
  if (scale !== 1 && scale !== 2) throw new Error('Expected a 1× or 2× main display')
  return { executable, scale, output }
}

async function startTrace(page) {
  const cdp = await page.browser().target().createCDPSession()
  const events = []
  cdp.on('Tracing.dataCollected', ({ value }) => events.push(...value))
  const sync = async syncId => {
    const time = () => Number(process.hrtime.bigint()) / 1000
    const earliest = time()
    await cdp.send('Tracing.recordClockSyncMarker', { syncId })
    return { syncId, earliest, latest: time() }
  }
  let begin
  try {
    await cdp.send('Tracing.start', { traceConfig: { recordMode: 'recordUntilFull', includedCategories: [
      'blink.user_timing', 'viz', 'benchmark', 'cc', 'gpu', 'disabled-by-default-devtools.timeline.frame',
      'disabled-by-default-display.framedisplayed',
    ] } })
    begin = await sync('munari-start')
  } catch (error) {
    await cdp.detach()
    throw error
  }
  return async () => {
    try {
      const end = await sync('munari-end')
      const complete = once(cdp, 'Tracing.tracingComplete', { signal: AbortSignal.timeout(30000) })
      await cdp.send('Tracing.end')
      const [result] = await complete
      return { events, lost: result.dataLossOccurred, sync: [begin, end] }
    } finally {
      await cdp.detach()
    }
  }
}

export async function startDisplay(page, { executable, scale, output }, engine) {
  const directory = await mkdtemp(path.join(output, engine + '-'))
  const viewport = await page.evaluate(() => {
    if (!document.hasFocus() || document.hidden) throw new Error('The test tab must be in front')
    const motion = window.lossMotion
    const bar = motion.calibration = document.createElement('div')
    bar.style.cssText = 'position:fixed;left:2px;top:20px;z-index:2147483647;display:flex;pointer-events:none'
    document.body.append(bar)
    motion.swatches = motion.colors.map(color => {
      const cell = document.createElement('div')
      cell.style.cssText = 'width:8px;height:8px;background:' + color
      bar.append(cell)
      const { x, y } = cell.getBoundingClientRect()
      return { x: x + 4, y: y + 4 }
    })
    return [screenX, screenY + outerHeight - innerHeight, innerWidth, innerHeight]
  })
  const pid = page.browser().process()?.pid
  if (!pid) throw new Error('No browser process for the screen capture')
  const child = spawn(executable, [directory, pid, ...viewport, scale].map(String), {
    stdio: ['pipe', 'pipe', 'inherit'], timeout: 120000,
  })
  const exited = once(child, 'exit')
  const ready = once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) })
  try {
    const [message] = await Promise.race([ready, exited])
    if (String(message).trim() !== 'ready') throw new Error('Display capture failed to start')
    const finishTrace = await startTrace(page)
    let done
    const stop = async () => {
      if (child.stdin.writable) child.stdin.end('x')
      const [trace, [code]] = await Promise.all([finishTrace(), exited])
      if (code !== 0) throw new Error('Display capture exited ' + code)
      await writeFile(path.join(directory, 'trace.json'), JSON.stringify(trace))
      const samples = JSON.parse(await readFile(path.join(directory, 'samples.json'), 'utf8'))
      const frames = []
      for (const { image, time } of samples) {
        if (image === undefined) continue
        const data = await readFile(path.join(directory, image + '.png'), 'base64')
        frames.push({ index: image, t: time, data })
      }
      return { frames, trace, samples, viewport, directory }
    }
    return () => (done ??= stop())
  } catch (error) {
    child.kill()
    throw error
  }
}
