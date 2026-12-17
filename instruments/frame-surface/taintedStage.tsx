// Tainted stage — the frame-surface gate's check of a source canvas that
// turns cross-origin after it uploaded clean.
//
// The law: a FrameSurface issues no frame or presentation receipt for a
// tainted canvas, and after the taint names no frame it uploaded before it.
// The stage draws a cross-origin image into its source after the
// FrameSurface has uploaded and presented it clean, and after one more clean
// publish, so only a check at every publish catches it (decisions.md #70).
// The runner serves the image from a second port without CORS headers. Kept,
// the last clean generation earned a presentation receipt for a draw of the
// blank stand-in on WebGPU and WebGL 2 (m2, 2026-12-17).
//
// Ownership: this module drives the stage and reports its facts; main.tsx
// mounts it on its own canvas and folds the verdict into the gate.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useThree } from '@react-three/fiber'
import type { PresentationReceipt } from '@petepetrash/munari'
import { FrameSurface, type FrameDrawReceipt, type PresentationRequirement } from '@petepetrash/munari/advanced'
import type { RGB } from './frameSurfaceHelpers'
import { makeSource, withoutOrigin } from './testSource'
import { gateRenderer, isClearOnly, maxError, whenRendered } from './renderSamples'

const TAINTED_COLORS: readonly RGB[] = [
  [96, 160, 32],
  [32, 96, 160],
  [160, 32, 96],
  [208, 200, 64],
]
const RECOVERED_COLORS: readonly RGB[] = [
  [44, 212, 108],
  [212, 108, 44],
  [108, 44, 212],
  [188, 188, 188],
]
export const taintedSource = makeSource(TAINTED_COLORS)
const taintedFrame = withoutOrigin(taintedSource.source)
const crossOriginImage = new Image()
crossOriginImage.src = `http://127.0.0.1:${new URLSearchParams(location.search).get('imagePort')}/dot.png`
await crossOriginImage.decode()
// Creation is generation 0, a clean publish 1, the tainting publish 2, and
// the recovery publish 3.
const CLEAN_REQUIREMENT: PresentationRequirement = {
  transferId: 92,
  frame: { sourceId: taintedSource.source.currentFrame().sourceId, generation: 0 },
  presentationRevision: 1,
}
// Generation 0 again, asked for once the blank stand-in has replaced it: a
// receipt for it would present the stand-in as the clean frame.
const STAND_IN_REQUIREMENT: PresentationRequirement = { ...CLEAN_REQUIREMENT, presentationRevision: 2 }
const RECOVERED_REQUIREMENT: PresentationRequirement = {
  ...CLEAN_REQUIREMENT,
  frame: { ...CLEAN_REQUIREMENT.frame, generation: 3 },
  presentationRevision: 3,
}
const TAINTED_RENDERS = 3

export interface TaintedSourceEvidence {
  cleanGenerations: number[]
  cleanPresentationReceipts: number
  /** Renders while the source held cross-origin pixels. */
  taintedRenders: number
  taintedClear: boolean
  taintedFrameReceipts: number
  taintedPresentationReceipts: number
  recoveredGenerations: number[]
  recoveredRgbError: number
  recoveredPresentationReceipts: number
  passed: boolean
}

export function TaintedSourceScene({ onComplete }: { onComplete: (evidence: TaintedSourceEvidence) => void }) {
  const renderer = useThree(gateRenderer)
  const invalidate = useThree((state) => state.invalidate)
  const [requirement, setRequirement] = useState(CLEAN_REQUIREMENT)
  const frameReceipts = useRef<FrameDrawReceipt[]>([])
  const presentationReceipts = useRef<PresentationReceipt[]>([])
  const tainting = useRef(false)
  const taintedClear = useRef<boolean[]>([])
  const clean = useRef<{ generations: number[]; presentationReceipts: number }>({ generations: [], presentationReceipts: -1 })
  const tainted = useRef({ frameReceipts: -1, presentationReceipts: -1 })

  // Runs once the stand-in requirement is the FrameSurface's latest, so every
  // render the stage drives asks for generation 0.
  useEffect(() => {
    if (requirement !== STAND_IN_REQUIREMENT) return
    // A tainted source invalidates nothing, so this stage drives its renders.
    const observe = (renders: number) => {
      whenRendered(renderer, (sampled) => {
        taintedClear.current.push(isClearOnly(sampled))
        if (renders + 1 < TAINTED_RENDERS) {
          observe(renders + 1)
          invalidate()
          return
        }
        tainted.current = {
          frameReceipts: frameReceipts.current.length,
          presentationReceipts: presentationReceipts.current.length,
        }
        setRequirement(RECOVERED_REQUIREMENT)
      })
    }
    observe(0)
    invalidate()
  }, [requirement, renderer, invalidate])

  useEffect(() => {
    if (requirement !== RECOVERED_REQUIREMENT) return
    // A resize clears the canvas's taint and starts a new allocation.
    const canvas = taintedSource.source.canvas
    canvas.width = 128
    canvas.height = 32
    taintedSource.paint(RECOVERED_COLORS)
    taintedSource.source.publish()
  }, [requirement])

  const onFrameDrawn = useCallback(
    (receipt: FrameDrawReceipt) => {
      if (!tainting.current) {
        tainting.current = true
        // Counted after the host's frame tail, which delivers the presentation
        // receipt once the render call ends.
        whenRendered(renderer, () => setTimeout(() => {
          clean.current = {
            generations: [receipt.frame.generation],
            presentationReceipts: presentationReceipts.current.length,
          }
          presentationReceipts.current = []
          taintedSource.source.publish()
          taintedSource.source.canvas.getContext('2d')!.drawImage(crossOriginImage, 0, 0, 1, 1)
          taintedSource.source.publish()
          setRequirement(STAND_IN_REQUIREMENT)
        }, 0))
        return
      }
      frameReceipts.current.push(receipt)
      if (requirement !== RECOVERED_REQUIREMENT) return
      // Sampled when render() returns; counted after the host's frame tail.
      whenRendered(renderer, (sampled) => queueMicrotask(() => {
        const facts = {
          cleanGenerations: clean.current.generations,
          cleanPresentationReceipts: clean.current.presentationReceipts,
          taintedRenders: taintedClear.current.length,
          taintedClear: taintedClear.current.every(Boolean),
          taintedFrameReceipts: tainted.current.frameReceipts,
          taintedPresentationReceipts: tainted.current.presentationReceipts,
          recoveredGenerations: frameReceipts.current.map((entry) => entry.frame.generation),
          recoveredRgbError: maxError(sampled, RECOVERED_COLORS),
          recoveredPresentationReceipts: presentationReceipts.current.length - tainted.current.presentationReceipts,
        }
        onComplete({
          ...facts,
          passed:
            facts.cleanGenerations.length === 1 &&
            facts.cleanGenerations[0] === 0 &&
            facts.cleanPresentationReceipts === 1 &&
            facts.taintedRenders === TAINTED_RENDERS &&
            facts.taintedClear &&
            facts.taintedFrameReceipts === 0 &&
            facts.taintedPresentationReceipts === 0 &&
            facts.recoveredGenerations.length === 1 &&
            facts.recoveredGenerations[0] === 3 &&
            facts.recoveredRgbError <= 1 &&
            facts.recoveredPresentationReceipts === 1,
        })
      }))
    },
    [renderer, requirement, onComplete],
  )

  const onPresented = useCallback((receipt: PresentationReceipt) => {
    presentationReceipts.current.push(receipt)
  }, [])

  return (
    <FrameSurface
      name="frame-tainted-gate"
      frame={taintedFrame}
      raycast={() => {}}
      presentation={requirement}
      onFrameDrawn={onFrameDrawn}
      onPresented={onPresented}
    >
      <planeGeometry args={[4, 1]} />
    </FrameSurface>
  )
}
