// Renderer start — the boundary that keeps a renderer that could not start
// at the Canvas.
//
// The law: a renderer that could not start is a refusal, reported once with
// the code its error carries, under every `softwareRendering` value.
//
// The faults: Fiber 9.8.1 throws the renderer factory's rejection while
// rendering the Canvas, so a browser with no GPU unmounted the caller's
// whole tree, page HTML included. Then, until 2026-12-19, only a skipped
// software renderer was reported: under `softwareRendering="allow"` a start
// with no WebGPU adapter and no WebGL 2 told no one, so its <Loading> waited
// on the renderer until the lab's 4 s late notice and the page named no
// reason (Chrome with --disable-gpu, M2, instruments/no-gpu).
//
// Ownership: SurfaceCanvas throws RendererStartError from its factory, wraps
// its Canvas in the boundary and keeps the refusal it reports; nothing else
// here.

import { Component, type ReactNode } from 'react'
import { SOFTWARE_RENDERING_SKIPPED_REASON } from './surfaceSupport'
import type { SurfaceRefusalCode } from './surfaceStatus'

export class RendererStartError extends Error {
  readonly reason: SurfaceRefusalCode = 'renderer-unavailable'
}

export class SoftwareRendererSkippedError extends RendererStartError {
  override readonly reason: SurfaceRefusalCode = 'software-rendering'
  constructor() {
    super(SOFTWARE_RENDERING_SKIPPED_REASON)
  }
}

/**
 * Keeps a renderer that could not start at the Canvas.
 *
 * Fiber 9.8.1 throws the factory's rejection while rendering the Canvas, so
 * without this a browser with no GPU unmounts the caller's whole tree, page
 * HTML included. A start failure goes to `onRefused` with its code, and to
 * the window's error handlers unless it skipped a software renderer; the
 * Canvas renders nothing, which leaves `fallback` showing. Any other error
 * goes on to the caller's boundaries.
 */
interface RendererStartState {
  readonly error: Error | null
}

interface RendererStartProps {
  readonly children: ReactNode
  readonly onRefused: (reason: SurfaceRefusalCode) => void
}

export class RendererStartBoundary extends Component<RendererStartProps, RendererStartState> {
  state: RendererStartState = { error: null }

  static getDerivedStateFromError(error: Error): RendererStartState {
    return { error }
  }

  componentDidCatch(error: Error) {
    if (!(error instanceof RendererStartError)) return
    this.props.onRefused(error.reason)
    if (!(error instanceof SoftwareRendererSkippedError)) reportError(error)
    else if (process.env.NODE_ENV !== 'production') console.warn(`[munari] ${error.message}`)
  }

  render() {
    const { error } = this.state
    if (error === null) return this.props.children
    if (error instanceof RendererStartError) return null
    throw error
  }
}
