// Capture transitions — an app update that waits behind a capture of the content it changes.
//
// The law: each update runs once, in request order. While an effect is
// connected, an update waits until the effect has drawn a capture of the
// outgoing state on screen, so the new state never shows before the effect
// starts. Every wait is bounded: a request the effect has not accepted within
// QUEUED_REQUEST_LIMIT_MS ends every transition and applies every waiting
// update in order (decisions.md #77). With no effect connected, for a
// disconnected target, or under reduced motion unless the transition was
// created to play, the update runs at once.
//
// The fault, 2026-11-15: an update that threw inside a drain stopped the
// drain, so every update queued behind it was lost (8ba5c01). A throw now
// ends only its own run. The fault, 2026-12-16: an update that a layout effect
// started inside finish()'s flushSync joined the drained list after its loop
// had ended, and never ran. The fault, 2026-12-31: a throwing renderer.finish()
// or dispose() aborted settle() after pending had been spliced, losing every
// queued update; and effect.accept() calling finish() left the runner holding
// a stale head reference that ran the drained update a second time.
//
// Ownership: the app owns the update and its state. This queue owns order and
// the fallback. An effect (captureTransitionEffect.ts) owns admission, the
// captures and drawing.
import { useInsertionEffect, useState } from 'react'
import { flushSync } from 'react-dom'

/** A waiting request may wait this long for its effect (decisions.md #77). */
export const QUEUED_REQUEST_LIMIT_MS = 1000

/** What an effect reads when it decides whether to accept a request. */
export interface CaptureTransitionRequest<Options> {
  readonly target: HTMLElement
  readonly options: Options
}

export interface QueuedCaptureTransition<Options> extends CaptureTransitionRequest<Options> {
  /** Runs the app's update once. False when it threw. */
  readonly update: () => boolean
  readonly queuedAt: number
}

export interface CaptureTransitionRenderer {
  wake(): void
  finish(): void
  dispose(): void
}

export interface CaptureTransitionQueue<Options> {
  peek(): QueuedCaptureTransition<Options> | undefined
  take(): QueuedCaptureTransition<Options> | undefined
  connect(renderer: CaptureTransitionRenderer): () => void
  finish(): void
  /** True when prefers-reduced-motion applies updates at once, with no effect. */
  skipsEffect(): boolean
  setReducedMotion(reducedMotion: CaptureTransitionOptions['reducedMotion']): void
}

export const captureTransitionQueue: unique symbol = Symbol('munari.captureTransitionQueue')

export interface CaptureTransition<Options = void> {
  /**
   * Runs `update` once. When a connected effect can draw `target`, the update
   * waits until a capture of the outgoing state covers it on screen. Call it
   * from an event handler or an effect, never during render. The update must
   * be synchronous.
   */
  start(target: HTMLElement | null, update: () => void, ...options: Options extends void ? [] : [options: Options]): void
  /** Applies every waiting update in order and ends running effects. */
  finish(): void
  readonly [captureTransitionQueue]: CaptureTransitionQueue<Options>
}

/** How a capture transition treats prefers-reduced-motion. */
export interface CaptureTransitionOptions {
  /**
   * Under prefers-reduced-motion each update applies at once, with no effect,
   * unless this is `play`. Default `skip`. Use `play` only for a short effect
   * confined to the changed content that moves nothing, such as a crossfade
   * or a wipe; an effect that moves or warps content keeps `skip`.
   */
  reducedMotion?: 'skip' | 'play'
}

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function createCaptureTransition<Options = void>(options: CaptureTransitionOptions = {}): CaptureTransition<Options> {
  let plays = options.reducedMotion === 'play'
  const skipsEffect = () => !plays && prefersReducedMotion()
  const pending: QueuedCaptureTransition<Options>[] = []
  let renderer: CaptureTransitionRenderer | null = null
  let settling: Array<() => boolean> | null = null
  let limit: ReturnType<typeof setTimeout> | undefined
  let limitFor: QueuedCaptureTransition<Options> | undefined

  const armLimit = () => {
    const head = pending[0]
    if (head === limitFor) return
    clearTimeout(limit)
    limit = undefined
    limitFor = head
    if (!head) return
    const remaining = Math.max(0, QUEUED_REQUEST_LIMIT_MS - (performance.now() - head.queuedAt))
    limit = setTimeout(() => {
      if (pending[0] === head) finish()
    }, remaining)
  }

  const settle = (stop: (() => void) | undefined, flush: boolean, update?: () => boolean) => {
    const older = pending.splice(0).map(request => request.update)
    armLimit()
    if (update) older.push(update)
    const runStop = () => {
      if (!stop) return
      try {
        stop()
      } catch (error) {
        queueMicrotask(() => reportError(error))
      }
    }
    if (settling) {
      settling.push(...older)
      runStop()
      return
    }

    settling = older
    let next = 0
    const drain = () => {
      while (next < older.length) older[next++]?.()
    }
    try {
      runStop()
      // A commit inside flushSync runs layout effects after drain returns, and
      // an update they start joins `older` then. Drain again until none is left.
      while (next < older.length) {
        if (flush) flushSync(drain)
        else drain()
      }
    } finally {
      settling = null
    }
  }

  const finish = () => {
    if (!settling) settle(renderer?.finish, true)
  }

  const queue: CaptureTransitionQueue<Options> = {
    peek: () => pending[0],
    take() {
      const request = pending.shift()
      armLimit()
      return request
    },
    connect(next) {
      if (renderer) throw new Error('munari: a capture transition has one effect. Create a second transition for a second effect.')
      renderer = next
      return () => {
        if (renderer !== next) return
        renderer = null
        settle(next.dispose, false)
      }
    },
    finish,
    skipsEffect,
    setReducedMotion(reducedMotion) {
      plays = reducedMotion === 'play'
    },
  }

  function start(target: HTMLElement | null, update: () => void, ...rest: [options?: Options]) {
    const apply = () => {
      try {
        update()
        return true
      } catch (error) {
        queueMicrotask(() => reportError(error))
        return false
      }
    }
    if (settling) {
      settling.push(apply)
      return
    }
    if (!renderer) {
      apply()
      return
    }
    if (skipsEffect() || !target?.isConnected) {
      settle(renderer.finish, true, apply)
      return
    }
    // SAFETY: `start`'s public signature requires the options argument unless
    // Options is void, and undefined is the void value.
    const options = rest[0] as Options
    pending.push({ target, options, update: apply, queuedAt: performance.now() })
    armLimit()
    renderer.wake()
  }

  return { start, finish, [captureTransitionQueue]: queue }
}

/**
 * A capture transition owned by this component. Pass it to the effect that
 * draws it. The handle stays the same across renders; a changed option
 * applies from the commit that changes it.
 */
export function useCaptureTransition<Options = void>(options?: CaptureTransitionOptions): CaptureTransition<Options> {
  const [transition] = useState(() => createCaptureTransition<Options>(options))
  const reducedMotion = options?.reducedMotion
  useInsertionEffect(() => {
    transition[captureTransitionQueue].setReducedMotion(reducedMotion)
  }, [transition, reducedMotion])
  return transition
}
