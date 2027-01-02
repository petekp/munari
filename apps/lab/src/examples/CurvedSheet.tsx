import { useEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import type { PlaneGeometry } from 'three'
import { Surface, deformSurfaceGeometry, useCanvasFrame } from '@petepetrash/munari'

// Render inside Surface.Scene. The app supplies the bend in CSS pixels.
export function CurvedSheet({ width, height, bend }: {
  width: number, height: number, bend: number
}) {
  const geoRef = useRef<PlaneGeometry>(null)
  const invalidate = useThree(state => state.invalidate)
  useEffect(() => invalidate(), [invalidate, width, height, bend])

  useCanvasFrame(() => {
    const geometry = geoRef.current
    if (!geometry) return
    deformSurfaceGeometry(geometry, [width, height], (x, y) => ({
      x,
      y,
      z: Math.sin((x / width) * Math.PI) * bend,
    }))
  })

  return (
    <group scale={1 / 120}>
      <Surface.Mesh
        placement="manual"
        geometry={<planeGeometry ref={geoRef} args={[width, height, 48, 24]} />}
      />
    </group>
  )
}
