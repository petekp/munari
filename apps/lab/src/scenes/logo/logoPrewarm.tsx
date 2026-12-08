// Logo prewarm — the letters' own materials, built at load instead of at
// the first press of 3D.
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
// Ownership: LogoScene owns the material sets; this module mounts them on
// meshes Surface.Prewarm builds and never draws.

import { useEffect, useState } from 'react'
import { Surface } from '@petepetrash/munari'
import { buildLetterMesh } from './logoSlab'
import type { LetterMaterialSet } from './logoLetterInputs'

export function LogoPrewarm({ sets }: { sets: readonly LetterMaterialSet[] }) {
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
