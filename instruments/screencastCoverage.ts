// Screencast coverage — which page frames a recording shows.
//
// The law: a visual verdict covers an interval only when every frame the page
// produced in it appears in at least one recorded image. A page frame nobody
// recorded is missing evidence, even when the recorded pictures agree.
//
// The fault, measured 2026-09-28: coverage was a 20 ms limit on the time
// between recorded images. On hosted Ubuntu runners all 18 restore recordings
// showed every page frame, and the limit refused 14 of them for gaps of
// 20.0-35.8 ms. The page made 5-7 frames in 150 ms while the recorder sent an
// image about every 17 ms, so the gaps were recorder jitter (decisions.md #2).
//
// Limit: a change the compositor makes between page frames, such as an
// animated transform, is judged only in the images that happen to show it.
export interface RecordedFrame {
  t: number
  /** The page frame this image shows, or null when the strip was unreadable. */
  pageFrame: number | null
}

export class IncompleteScreencastError extends Error {
  override name = 'IncompleteScreencastError'
}

export interface ScreencastClockScope {
  read(context: CanvasRenderingContext2D, scaleX: number, scaleY: number): number | null
  /** The page frame the strip shows now, or null before its first frame. */
  current(): number | null
  /** The `document.timeline` time of a page frame this clock numbered, or null. */
  timeOf(frame: number): number | null
  dispose(): void
}

declare global {
  interface Window {
    __screencastClock?: ScreencastClockScope
    /** The first frame number the page's next clock may use; above every number an earlier clock wrote. */
    __screencastClockNextFrame?: number
  }
}

// Chrome need not send unchanged frames. A marker outside the sampled region
// makes quiet intervals observable without changing the content under test.
//
// A second strip writes the page's animation-frame number into pixels, so each
// recorded image names the page frame it shows.
//
// A cell at the viewport's bottom-right corner changes with every frame too.
// With only the strip changing, the macOS screencast sent no image for 250-267
// ms after the logo scene's full-viewport canvas went to opacity 0 at a return
// (platform.md item 13), while Chrome presented and copied a frame every 16 ms:
// scene/logo-still in gate:handoff-fidelity was refused in 12 of 12 attempts.
// With the cell, 4 of 4 recordings were complete on the first attempt. The same
// cell beside the strip did not help (refused in 3 of 3), and why the corner
// matters is not known (m2, Chrome 159, 2026-12-07). Both run inside the page:
// this function is serialized, and must not read module scope.
//
// Each clock on a page numbers its frames above every number an earlier clock
// wrote, and reads any lower number as unreadable. A recording's first image can
// still show the previous recording's strip; measured 2026-12-01 on hosted
// SwiftShader, image 0 of a Flight landing read frame 10 of the disposed liftoff
// clock before image 2 read frame 1 of its own, and frame 10 later named a real frame.
export function installScreencastClock(paint: 'canvas' | 'dom' = 'canvas'): ScreencastClockScope {
  if (Object.hasOwn(window, '__screencastClock')) throw new Error('A screencast clock already owns this page')
  const marker = document.createElement('div')
  marker.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;background:#000;z-index:2147483647;pointer-events:none'
  marker.dataset.screencastClock = 'marker'
  let animation: Animation | null = null
  let callback = 0
  let disposed = false

  const cell = 4
  const left = 2
  const top = 10
  const preamble = [1, 0, 1, 0, 1, 1, 0, 0]
  const bitCount = preamble.length + 24 + 8
  const checksum = (frame: number) => (frame ^ (frame >>> 8) ^ (frame >>> 16) ^ 165) & 255
  // A GPU process crash can clear the clock's own 2D context, even with
  // willReadFrequently. Loss probes paint the same bits as ordinary page boxes.
  const strip = paint === 'dom' ? document.createElement('div') : document.createElement('canvas')
  strip.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${bitCount * cell}px;height:${cell}px;z-index:2147483647;pointer-events:none`
  strip.dataset.screencastClock = 'strip'
  const corner = document.createElement('div')
  corner.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;z-index:2147483647;pointer-events:none'
  corner.dataset.screencastClock = 'corner'
  const color = (bit: number | undefined) => bit ? '#fff' : '#000'
  let paintBits: (bits: number[]) => void
  if (strip instanceof HTMLCanvasElement) {
    strip.width = bitCount * cell
    strip.height = cell
    const ink = strip.getContext('2d')
    if (!ink) throw new Error('The screencast clock needs a 2D context')
    paintBits = bits => bits.forEach((bit, i) => {
      ink.fillStyle = color(bit)
      ink.fillRect(i * cell, 0, cell, cell)
    })
  } else {
    strip.style.display = 'flex'
    const cells = Array.from({ length: bitCount }, () => {
      const box = strip.appendChild(document.createElement('span'))
      box.style.cssText = `width:${cell}px;height:${cell}px;flex:none`
      return box
    })
    paintBits = bits => cells.forEach((box, i) => { box.style.background = color(bits[i]) })
  }
  const firstFrame = window.__screencastClockNextFrame ?? 1
  let frame = firstFrame - 1
  // Read from document.timeline, not the callback's argument, which a page
  // may hold still (handoff-fidelity/holdMarker.ts).
  const times = new Map<number, number>()
  const tick = () => {
    if (disposed) return
    frame = (frame + 1) & 0xffffff
    const bits = [...preamble]
    for (let i = 0; i < 24; i++) bits.push((frame >>> i) & 1)
    const check = checksum(frame)
    for (let i = 0; i < 8; i++) bits.push((check >>> i) & 1)
    paintBits(bits)
    corner.style.background = frame % 2 ? '#fff' : '#000'
    times.set(frame, Number(document.timeline.currentTime))
    callback = requestAnimationFrame(tick)
  }

  // Returns null for an image recorded before this clock's first frame.
  const read = (context: CanvasRenderingContext2D, scaleX: number, scaleY: number): number | null => {
    const bits: number[] = []
    for (let i = 0; i < bitCount; i++) {
      const x = Math.round((left + i * cell + cell / 2) * scaleX)
      const y = Math.round((top + cell / 2) * scaleY)
      bits.push(context.getImageData(x, y, 1, 1).data[0]! > 127 ? 1 : 0)
    }
    if (preamble.some((bit, i) => bits[i] !== bit)) return null
    let value = 0
    for (let i = 0; i < 24; i++) value |= bits[i + 8]! << i
    let check = 0
    for (let i = 0; i < 8; i++) check |= bits[i + 32]! << i
    return check === checksum(value) && value >= firstFrame ? value : null
  }
  const scope: ScreencastClockScope = {
    read,
    current: () => (frame < firstFrame ? null : frame),
    timeOf: (shown) => times.get(shown) ?? null,
    dispose() {
      if (disposed) return
      disposed = true
      window.__screencastClockNextFrame = frame + 1
      const cleanupErrors: unknown[] = []
      try { cancelAnimationFrame(callback) } catch (error) { cleanupErrors.push(error) }
      try { animation?.cancel() } catch (error) { cleanupErrors.push(error) }
      try { marker.remove() } catch (error) { cleanupErrors.push(error) }
      try { strip.remove() } catch (error) { cleanupErrors.push(error) }
      try { corner.remove() } catch (error) { cleanupErrors.push(error) }
      try {
        if (window.__screencastClock === scope) delete window.__screencastClock
      } catch (error) { cleanupErrors.push(error) }
      if (cleanupErrors.length > 0) {
        throw new AggregateError(cleanupErrors, `Clock cleanup failed: ${cleanupErrors.map(error => String(error)).join('; ')}`, { cause: cleanupErrors[0] })
      }
    },
  }
  try {
    document.body.append(marker, strip, corner)
    animation = marker.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 80, iterations: Infinity })
    Object.defineProperty(window, '__screencastClock', { value: scope, configurable: true })
    callback = requestAnimationFrame(tick)
    return scope
  } catch (cause) {
    try {
      scope.dispose()
    } catch (cleanupError) {
      throw new AggregateError([cause, cleanupError], `${String(cause)}; cleanup failed: ${String(cleanupError)}`, { cause })
    }
    throw cause
  }
}

// Missing evidence throws IncompleteScreencastError, which a caller may retry.
// An unreadable or backward page frame is a broken instrument and throws Error.
export function requirePageFrameCoverage(
  frames: readonly RecordedFrame[],
  start: number,
  end: number,
): void {
  if (![start, end].every(Number.isFinite) || end <= start) {
    throw new Error('Invalid screencast observation interval')
  }
  let first = -1
  let last = -1
  for (let i = 0; i < frames.length; i++) {
    const time = frames[i]!.t
    if (!Number.isFinite(time) || (i > 0 && time <= frames[i - 1]!.t)) {
      throw new Error('Screencast timestamps must increase')
    }
    if (time <= start) first = i
    if (time >= end && last < 0) last = i
  }
  if (first < 0 || last < 0) throw new IncompleteScreencastError('Screencast does not cover both ends of the observation')
  requireConsecutivePageFrames(frames.slice(first, last + 1).map((frame) => frame.pageFrame))
}

// The coverage law for an interval named by page frames, which no image
// timestamp can shift: from the last image showing startFrame or earlier to
// the first image showing endFrame or later, no page frame is skipped.
// Hosted image timestamps ran 80+ ms ahead of their frames (2026-12-01), so a
// time interval can end before the frames it was meant to cover.
export function requirePageFrameSpan(
  shownFrames: readonly (number | null)[],
  startFrame: number,
  endFrame: number,
): void {
  if (!Number.isInteger(startFrame) || !Number.isInteger(endFrame) || endFrame <= startFrame) {
    throw new Error('Invalid screencast page-frame interval')
  }
  const first = shownFrames.map((shown) => shown !== null && shown <= startFrame).lastIndexOf(true)
  const last = shownFrames.findIndex((shown) => shown !== null && shown >= endFrame)
  if (first < 0 || last < 0 || last < first) {
    throw new IncompleteScreencastError(`Screencast does not show page frames ${startFrame} and ${endFrame}`)
  }
  requireConsecutivePageFrames(shownFrames.slice(first, last + 1))
}

// A recording begins at its first image that shows its own clock. Images before
// it were composited before the recording started and show no frame of this
// clock. Returns how many leading images to drop: 0 when the recording never
// shows its clock, so the gate that judges it fails instead of seeing no images.
// An unreadable image after the first readable one is not a leftover, and the
// coverage laws below still refuse it.
export function leadingLeftoverCount(shownFrames: readonly (number | null)[]): number {
  const first = shownFrames.findIndex((shown) => shown !== null)
  return first < 0 ? 0 : first
}

// The coverage law for a span chosen by image order instead of time: the page
// frames the images show, in recording order, leave no gap.
export function requireConsecutivePageFrames(shownFrames: readonly (number | null)[]): void {
  let before: number | null = null
  for (const shown of shownFrames) {
    if (shown === null || !Number.isInteger(shown)) throw new Error('A recorded image has no readable page frame')
    if (before !== null) {
      if (shown < before) throw new Error('Recorded page frames must not go backward')
      const skipped = shown - before - 1
      if (skipped > 0) {
        throw new IncompleteScreencastError(`Screencast skipped ${skipped} page frame${skipped === 1 ? '' : 's'} after frame ${before}; visual result is unverified`)
      }
    }
    before = shown
  }
}
