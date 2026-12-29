// Logo prewarm — the letters' own materials and the blur pass behind them,
// built at load instead of at the first press of 3D.
//
// The law: a Surface.Mesh first draws once its material is built
// (surfaceCompile.ts), and three builds each material instance's shader
// synchronously, inside the frame that starts the build (logoLetterInputs).
// The letters mount when their Surface lifts, so without this every
// letter's build lands in the frame of the press.
//
// The fault, 2026-12-08 (headless Chrome 159 on an M2 MacBook Pro, DPR 2,
// 4 loads): the first press of 3D dropped one frame for 150-167 ms, and a
// CPU profile put 122 ms of it in three's builds: twelve of them, two for
// each of the six letters.
//
// The blur pass (logoFields) draws into targets, where no Surface.Mesh waits
// for its build. So the word lifts only once `onFieldsReady` has run.
//
// Ownership: LogoScene owns the material sets; this module mounts them on
// meshes Surface.Prewarm builds and never draws. LogoApp holds the lift.

import { useEffect, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { WebGPURenderer } from 'three/webgpu'
import { Surface } from '@petepetrash/munari'
import { prebuildFieldPass } from './logoFields'
import { buildLetterMesh } from './logoSlab'
import type { LetterMaterialSet } from './logoLetterInputs'

export function LogoPrewarm({ sets, onFieldsReady }: {
  sets: readonly LetterMaterialSet[]
  /** The blur pass is built, or its build failed and the first blur builds it. */
  onFieldsReady: () => void
}) {
  const gl = useThree((state) => state.gl)
  useEffect(() => {
    const [first] = sets
    if (!first) return
    if (!(gl instanceof WebGPURenderer)) return onFieldsReady()
    let current = true
    const settled = () => {
      if (current) onFieldsReady()
    }
    void prebuildFieldPass(gl, first.textures.map.value).then(settled, settled)
    return () => {
      current = false
    }
  }, [gl, sets, onFieldsReady])
  const [sheet] = useState(() => buildLetterMesh(16, 16, 8, 8, null))
  useEffect(() => () => sheet.dispose(), [sheet])
  return (
    <Surface.Prewarm>
      {sets.map((set, i) => (
        <mesh key={i} geometry={sheet}>
          <primitive object={set.material} attach="material" />
        </mesh>
      ))}
    </Surface.Prewarm>
  )
}
