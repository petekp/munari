// SurfaceRendererFrames — a SurfaceCanvas runs its renderer's frame step at
// the start of each frame it draws, instead of three's animation-frame loop.
//
// The law and the measurements behind it are in rendererFrames.ts. Here: the
// step runs before every scene callback, so each one reads this frame's node
// time, and it attaches in a layout effect, so it is in place before the
// Canvas's first frame.

import { useLayoutEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { libraryFrame } from '../libraryFrame'
import { WebGPURenderer } from 'three/webgpu'
import { takeRendererFrames, type RendererFrames } from './rendererFrames'

const BEFORE_SCENE_CALLBACKS = Number.MIN_SAFE_INTEGER

/** Runs the renderer's frame step at the start of each frame this Canvas draws. */
export function SurfaceRendererFrames(): null {
  const gl = useThree((state) => state.gl)
  const frames = useRef<RendererFrames | null>(null)
  useLayoutEffect(() => {
    const taken = gl instanceof WebGPURenderer ? takeRendererFrames(gl) : null
    frames.current = taken
    return () => {
      frames.current = null
      taken?.release()
    }
  }, [gl])
  useFrame(libraryFrame(() => frames.current?.step()), BEFORE_SCENE_CALLBACKS)
  return null
}
