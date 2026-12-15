// Split Card — one Surface with a left and a right part, on the root fixture's canvas,
// for the checks of a Surface that returns to the page while one part stays drawn.
//
// `?split=1` adds it with a Surface.Mesh for each part; `?split=manual` presents the
// right part with a manual presenter instead. `splitRemoval.afterDraw()` takes the
// right part's presenter away in the frame's own task after its draw: it unmounts the
// mesh in a synchronous commit, with Removed Card's mesh before it under `?removed=1`,
// or releases the manual presenter outside React, so nothing but the page's return
// asks the canvas to draw the left part again. With `&behind=1` the canvas counts two
// frames in flight, plus one per draw outside a frame since the removal, so a draw
// before the paint has room for one, and a later callback of that frame records into
// `window.__splitRemoval` whether the canvas drew outside a frame after Split Card
// returned to the page. With `&behind=held` the count starts at the draw instead, so
// the next frame stops the canvas to wait for the GPU; the removal then runs in a task
// of its own, and the next frame's callbacks record, before that frame's paint.
import { useLayoutEffect, useMemo, useState } from 'react'
import { useFrame, useThree, flushSync as flushThree, type RootState } from '@react-three/fiber'
import { Surface, createSurface } from '@petepetrash/munari'
import { surfaceManualPresenter } from '@petepetrash/munari/advanced'

const SPLIT_PART: [number, number] = [150, 220]
const query = new URLSearchParams(location.search)
const splitPresenter = query.get('split')
export const withSplit = splitPresenter === '1' || splitPresenter === 'manual'
const behindMode = query.get('behind')
const split = createSurface('split')

declare global {
  interface Window {
    __splitRemoval?: { pageShown: boolean, drewAfterReturn: boolean, sameFrame: boolean, held: boolean }
  }
}

const pageShows = () => document.querySelector('.slot.split [data-munari-held]') === null

let unpresentSplitRight = () => {}
let drewAfterSplitReturn = false
let behind = false
let drawsSinceBehind = 0
// Two is MAX_FRAMES_IN_FLIGHT (decisions.md #116): a canvas whose frames have all
// queued. The served canvasFrame.ts asks this before a draw before the paint.
Object.assign(globalThis, {
  __liftCoverFramesInFlight: (framesInFlight: number | undefined) => behind ? 2 + drawsSinceBehind : framesInFlight,
})

/** Counts a scene draw outside a frame. */
export function noteSplitDraw() {
  if (behind) drawsSinceBehind += 1
  if (withSplit && pageShows()) drewAfterSplitReturn = true
}

export function SplitCard({ canvasId, inScene }: { canvasId: string; inScene: boolean }) {
  return (
    <div className="slot split">
      <Surface.Root surface={split} canvasId={canvasId} inScene={inScene}>
        {(['left', 'right'] as const).map((part) => (
          <Surface.HTML key={part} part={part} size={SPLIT_PART}>
            <div className={`card half ${part}`}>
              <strong>{part === 'left' ? 'Split Left' : 'Split Right'}</strong>
              <p>One part of a Surface with two.</p>
            </div>
          </Surface.HTML>
        ))}
      </Surface.Root>
    </div>
  )
}

function SplitRightMesh() {
  const [presented, setPresented] = useState(true)
  unpresentSplitRight = () => setPresented(false)
  if (!presented) return null
  return <Surface.Mesh surface={split} part="right" placement="match-dom" />
}

// Stands in for a scene's own draw of the right part. It reports draws it never makes,
// which these checks allow: they read only the left part's mesh and the page.
function SplitRightManual() {
  const presenter = useMemo(() => surfaceManualPresenter(split, 'split-right'), [])
  const [registered, setRegistered] = useState(true)
  useLayoutEffect(() => {
    if (!registered) return
    let release: (() => void) | null = presenter.register('right')
    const leave = () => {
      release?.()
      release = null
    }
    unpresentSplitRight = () => {
      leave()
      setRegistered(false)
    }
    return leave
  }, [presenter, registered])
  useFrame(() => {
    if (!registered) return
    presenter.prove()
    presenter.present()
  })
  return null
}

let rootState: (() => RootState) | null = null

export function SplitScene() {
  rootState = useThree((state) => state.get)
  return (
    <Surface.Scene surface={split}>
      <Surface.Mesh surface={split} part="left" placement="match-dom" />
      {splitPresenter === 'manual' ? <SplitRightManual /> : <SplitRightMesh />}
    </Surface.Scene>
  )
}

let splitRemovedAt: number | null = null
let heldAtRemoval = false
const frameTime = () => Number(document.timeline.currentTime)

// Read by a later callback of the frame that ran the removal, after its microtasks and
// before that frame's paint.
function readSplitRemoval() {
  if (splitRemovedAt === null) {
    requestAnimationFrame(readSplitRemoval)
    return
  }
  behind = false
  window.__splitRemoval = { pageShown: pageShows(), drewAfterReturn: drewAfterSplitReturn, sameFrame: splitRemovedAt === frameTime(), held: heldAtRemoval }
}

// A frame callback requested in a task runs in the next frame, before its paint.
function readAfterTask() {
  behind = false
  window.__splitRemoval = { pageShown: pageShows(), drewAfterReturn: drewAfterSplitReturn, sameFrame: true, held: heldAtRemoval }
}

interface SplitRemovalWiring {
  /** Runs `removal` in a microtask after the canvas's next frame draws. */
  armAfterDraw(removal: () => void): void
  requestFrame(): void
  unpresentRemoved(): void
  withRemoved: boolean
}

export function createSplitRemoval({ armAfterDraw, requestFrame, unpresentRemoved, withRemoved }: SplitRemovalWiring) {
  const remove = () => {
    drewAfterSplitReturn = false
    heldAtRemoval = rootState ? !rootState().internal.active : false
    // Removed Card's mesh comes first in the tree, so its removal draw is queued
    // before Split Card's presenter check.
    if (splitPresenter === 'manual') unpresentSplitRight()
    else flushThree(() => {
      if (withRemoved) unpresentRemoved()
      unpresentSplitRight()
    })
  }
  const afterHold = () => {
    behind = true
    drawsSinceBehind = 0
    requestFrame()
    requestAnimationFrame(() => setTimeout(() => {
      remove()
      requestAnimationFrame(readAfterTask)
    }))
  }
  const inFrame = () => {
    drawsSinceBehind = 0
    behind = behindMode === '1'
    splitRemovedAt = frameTime()
    remove()
  }
  return {
    afterDraw: () => {
      splitRemovedAt = null
      armAfterDraw(behindMode === 'held' ? afterHold : inFrame)
      requestFrame()
      if (behindMode !== 'held') requestAnimationFrame(readSplitRemoval)
    },
  }
}
