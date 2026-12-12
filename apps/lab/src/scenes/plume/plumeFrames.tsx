// Plume's frame claim — the scene asks for each next frame while its
// particles move, on a canvas that otherwise draws only on demand.
//
// Ownership: the claim. The particle clock and buffers are `Plume.tsx`.

import { useEffect } from 'react'
import { useFrame, useThree } from '@react-three/fiber'

/** A scene-local animation claim for a demand canvas.
 *
 * SurfaceCanvas claims frames for capture and handoff work. Particle time is
 * scene work, so the scene invalidates the next frame until its last word is
 * gone. Keeping the Canvas prop at `demand` avoids a prop-change race across
 * r3f's separate reconciler: the active child arrives, invalidates once, and
 * every frame schedules its successor. */
export function PlumeFrames({ active }: { readonly active: boolean }) {
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => {
    // Restore updates the particle buffer while stopping the animation.
    // Draw that final buffer even when no successor frame is scheduled.
    invalidate()
  }, [active, invalidate])
  useFrame(() => {
    if (active) invalidate()
  })
  return null
}
