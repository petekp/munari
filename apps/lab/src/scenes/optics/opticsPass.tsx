// The optics pass — the second render of the bench that the glass samples,
// and the build of what a first take draws.
//
// Ownership: this file runs the pass each frame, draws the scene after it,
// and builds the pass and the lens ahead. `Optics.tsx` owns the target, the
// lens material and the kit the pass hides.

import { useCallback, useMemo, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { Surface, useLoadingStatus } from '@petepetrash/munari'
import { usePrebuiltDraw } from '../../lib/usePrebuiltDraw'
import type { Disc, LensSpec } from './opticsLaw'
import { BENCH } from './opticsSheet'

/**
 * One extra scene render per frame, framed to the disc the instrument can
 * see, at the instrument's own tier — so a 3× loupe over 3×-pinned blocks
 * collects a 3× raster and magnifies nothing. The kit is hidden for the
 * pass, which is the difference between a lens and a feedback loop.
 *
 * The pass is built once the bench has loaded, or at a take that comes
 * first. The glass stays clear until the build ends, and bends no pointer.
 */
export function Pass({
  hand,
  kit,
  glass,
  lens,
  rt,
  active,
}: {
  hand: React.RefObject<{ disc: Disc | null; spec: LensSpec | null }>
  kit: React.RefObject<THREE.Group | null>
  glass: React.RefObject<THREE.Group | null>
  lens: THREE.Material
  rt: THREE.RenderTarget
  active: boolean
}) {
  const gl = useThree((s) => s.gl)
  // Fiber types the renderer as WebGLRenderer; SurfaceCanvas supplies a
  // WebGPURenderer, which is what takes a RenderTarget.
  if (!(gl instanceof WebGPURenderer)) throw new Error('The optics pass needs the WebGPURenderer from SurfaceCanvas')
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const rtCam = useMemo(() => new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 4000), [])
  const bench = useMemo(() => new THREE.Color(BENCH), [])
  const keep = useMemo(() => new THREE.Color(), [])

  const draw = useCallback(() => {
    if (!kit.current) return
    gl.getClearColor(keep)
    const keepAlpha = gl.getClearAlpha()
    kit.current.visible = false
    gl.setClearColor(bench, 1)
    gl.setRenderTarget(rt)
    gl.render(scene, rtCam)
    gl.setRenderTarget(null)
    gl.setClearColor(keep, keepAlpha)
    kit.current.visible = true
  }, [gl, scene, kit, rt, rtCam, bench, keep])
  const loading = useLoadingStatus()
  // A sheet outside a narrow window waits for a camera to turn to it, which
  // this one never does. The bench is loaded when nothing else waits.
  const onlyUnseenSheetsWait = loading.entries.length > 0
    && loading.entries.every((entry) => entry.status !== 'waiting' || entry.waitingFor === 'view')
  const benchLoaded = loading.status === 'loaded' || onlyUnseenSheetsWait
  const built = usePrebuiltDraw(gl, draw, benchLoaded || active)
  // The lens is built next, for the first take. A take that comes before this
  // builds the lens itself, and a prewarm would add a pipeline to its wait.
  const [lensBuild, setLensBuild] = useState<'waiting' | 'prewarm' | 'take'>('waiting')
  if (lensBuild === 'waiting' && (active || built)) setLensBuild(active ? 'take' : 'prewarm')

  useFrame(() => {
    const disc = hand.current?.disc
    // Shrunk to nothing, not hidden: the canvas builds the lens only once it is drawn.
    glass.current?.scale.setScalar(built ? 1 : 0)
    // The bench sets the spec each frame before this one runs.
    if (!built && hand.current) hand.current.spec = null
    if (built && active && disc) {
      const half = disc.r + 2
      rtCam.left = -half
      rtCam.right = half
      rtCam.top = half
      rtCam.bottom = -half
      rtCam.position.set(disc.x, disc.y, 1200)
      rtCam.updateProjectionMatrix()
      rtCam.updateMatrixWorld()
      draw()
    }
    gl.render(scene, camera)
  }, 1)
  if (lensBuild !== 'prewarm') return null
  return (
    <Surface.Prewarm>
      <mesh>
        <circleGeometry args={[1, 3]} />
        <primitive object={lens} attach="material" />
      </mesh>
    </Surface.Prewarm>
  )
}
