// The marble page capture — the native sheet's paint, published for the hand.
//
// The law: the reflection shows the actual native page, type and controls
// included, while the visible page keeps its node and its input. On
// 2026-08-30 a colour-field model reflected four swatches and no type.
// `useElementCapture` keeps the copy; the sheet's shader field is excluded
// from it because the reflection scene draws that field itself, at the
// page's published second (marbleHandBackgroundClock.ts).
//
// Ownership: MarbleHand attaches the capture to the sheet. This module only
// hands its latest frame to the environment, which owns the filtered
// reflection targets.

import { useLayoutEffect, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { useCaptureFrame, type CaptureHandle } from '@petepetrash/munari'
import type * as THREE from 'three'

export interface MarblePageCaptureState {
  texture: THREE.Texture | null
  width: number
  height: number
  revision: number
  ready: boolean
}

export function createMarblePageCaptureState(): MarblePageCaptureState {
  return { texture: null, width: 0, height: 0, revision: 0, ready: false }
}

/** The sheet's subtree the copy leaves out: a canvas has no faithful copy. */
export const MARBLE_PAGE_CAPTURE_EXCLUDE = '.mh-atmosphere'

export function PublishPageCapture({ capture, target }: {
  capture: CaptureHandle
  target: MarblePageCaptureState
}) {
  const frames = useCaptureFrame(capture)
  const last = useRef('')

  useLayoutEffect(() => () => {
    last.current = ''
    target.texture = null
    target.ready = false
  }, [target])

  useFrame(() => {
    const frame = frames.get()
    if (!frame) {
      target.ready = false
      target.texture = null
      return
    }
    const key = `${frame.sourceId}:${frame.revision}`
    if (last.current === key) return
    last.current = key
    const { texture, width, height } = frame
    texture.name = 'marble-hand-native-page'
    target.texture = texture
    target.width = width
    target.height = height
    target.revision += 1
    target.ready = true
  })
  return null
}
