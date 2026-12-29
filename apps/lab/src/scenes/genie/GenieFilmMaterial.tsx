// Genie's film material — the film composite as a component a flight's mesh
// wears. It points the film window's one material (genieSheets.ts) at this
// flight's textures and writes the uniforms each commit sets.
//
// The node graph and its blend rule live in genieNodes.ts.

import { useLayoutEffect } from 'react'
import type * as THREE from 'three'
import type { MeshBasicNodeMaterial } from 'three/webgpu'
import type { SourceUvRect } from '@petepetrash/munari'
import { useFrameTexture } from '@petepetrash/munari/advanced'
import type { GenieFilmSheet } from './genieSheets'

interface FilmCompositeMaterialProps {
  sheet: GenieFilmSheet
  chromeTexture: THREE.Texture
  filmRadius: number
  /** The film's box in the outer capture, once the anchor set is whole. */
  uv: SourceUvRect | null
  shade: [number, number]
  width: number
  height: number
  ref: React.RefObject<MeshBasicNodeMaterial | null>
}

export function FilmCompositeMaterial({
  sheet,
  chromeTexture,
  filmRadius,
  uv,
  shade,
  width,
  height,
  ref,
}: FilmCompositeMaterialProps) {
  // The first child render has no FrameSurface texture. FrameSurface
  // suppresses the mesh until it exists.
  const filmTexture = useFrameTexture()
  const [fadeStart, fadeEnd] = shade
  useLayoutEffect(() => {
    if (!filmTexture) return
    sheet.chrome.value = chromeTexture
    sheet.film.value = filmTexture
  }, [sheet, chromeTexture, filmTexture])
  useLayoutEffect(() => {
    sheet.placement.size.value.set(width, height)
    sheet.shade.edge.value.set(fadeStart, fadeEnd)
    if (uv) sheet.placement.rect.value.set(uv.uMin, 1 - uv.vMax, uv.uMax - uv.uMin, uv.vMax - uv.vMin)
    sheet.placement.radius.value = filmRadius
  }, [sheet, width, height, fadeStart, fadeEnd, uv, filmRadius])
  useLayoutEffect(() => {
    // Off again for this flight, whose frame loop turns it on (Flight).
    sheet.material.colorWrite = false
    ref.current = sheet.material
    return () => {
      ref.current = null
    }
  }, [ref, sheet])
  if (!filmTexture) return null
  return <primitive object={sheet.material} attach="material" />
}
