// Surface prewarm — the render pipelines of presenters that have not mounted
// yet, built while nothing waits on them.
//
// The law: a presenter's first draw waits until its pipelines are built
// (surfaceCompile.ts). Built at that moment, they cost the user the compile
// time, during which the page copy holds. Built here, at load, the same
// pipelines are already in three's cache when the presenter mounts, and its
// own compile resolves without a build.
//
// The fault, 2026-11-22 (instruments/genie-first-flight): with shaders no cache
// held, Genie's first flight blocked for 183-250 ms on pipeline builds. Built
// asynchronously at the flight, the window would instead wait that long
// before it moved.
//
// A pipeline is keyed by the shader and the draw state, never by the bound
// texture, so the meshes here wear the presenter's materials around
// stand-in textures: `useSurfaceTexture` and `useSurfaceNodes` read one,
// and `useFrameTexture` another. They must differ: a material sampling one
// texture through two nodes compiles to a shader with one binding, which is
// not the shader the presenter draws with. The material slot is a presenter's with no
// radius and the given alpha policy. Materials are held to the library's
// premultiplied blending, as Surface.Mesh holds its own (decisions.md #5).
//
// three also builds each material instance's node graph on the main thread
// the first time it compiles that instance, and a second instance made from
// new nodes builds again: about 10 ms for a logo letter on an M2 MacBook Pro
// (2026-12-08). A stand-in material saves its presenter the pipeline but not
// that build. Only a presenter that draws the instance built here skips both.
//
// Ownership: this component chooses what to build and says when it is
// built; surfaceCompile.ts builds it. The children are never drawn.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { uniform } from 'three/tsl'
import { useFrame, useThree } from '@react-three/fiber'
import { libraryFrame } from '../libraryFrame'
import { SurfaceContext, type SurfaceContextValue } from '../SurfaceContext'
import { SurfaceMaterialContext, SurfacePrewarmContext, type SurfaceMaterialValue } from './surfaceContext'
import { configureSurfaceMaterial } from './surfaceMaterials'
import { surfaceCompilerOf, type SurfaceCompilation } from './surfaceCompile'
import { drawableOf } from './surfaceCompileBuild'
import { useLatest } from '../useLatest'
import type { SurfaceFinish } from './surfaceFinish'
import { DeferredFinishMaterial } from './finishLoader'

export interface SurfacePrewarmProps {
  /**
   * Meshes with the materials that later Surfaces will use, on geometry with
   * the same attributes. They are never drawn.
   */
  children?: ReactNode
  /** The `alpha` of the `Surface.Mesh` these stand for. */
  alpha?: 'opaque' | 'source'
  /** Called once, when every pipeline is built. */
  onReady?: () => void
  /**
   * Finishes later Surfaces will wear on this canvas, on meshes of one cell.
   * Their first draws compile no new pipeline, though each mesh still builds
   * its own material.
   */
  finishes?: readonly SurfaceFinish[]
}

function standInTexture(colorSpace: THREE.ColorSpace): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  canvas.getContext('2d')
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = colorSpace
  texture.premultiplyAlpha = true
  return texture
}

const noDrawCallbacks = () => () => {}

function PrewarmFinish({ finish }: { readonly finish: SurfaceFinish }) {
  return (
    <mesh>
      <planeGeometry args={[1, 1]} />
      <DeferredFinishMaterial finish={finish} />
    </mesh>
  )
}

export function SurfacePrewarm({ children, alpha = 'source', onReady, finishes }: SurfacePrewarmProps) {
  const gl = useThree((state) => state.gl)
  const invalidate = useThree((state) => state.invalidate)
  // Each in its presenter's format, which is part of the pipeline: a DOM
  // capture is encoded (decisions.md #5), a frame decodes as sRGB.
  const [texture] = useState(() => standInTexture(THREE.NoColorSpace))
  const [frameTexture] = useState(() => standInTexture(THREE.SRGBColorSpace))
  useEffect(
    () => () => {
      texture.dispose()
      frameTexture.dispose()
    },
    [texture, frameTexture],
  )
  const frame = useMemo<SurfaceContextValue>(() => ({ texture: frameTexture }), [frameTexture])
  // A finish holds until the canvas's environment is baked, so the build
  // here waits for every hold to release.
  const [holds, setHolds] = useState(0)
  const slot = useMemo<SurfaceMaterialValue>(
    () => ({
      radii: uniform(new THREE.Vector4()),
      size: uniform(new THREE.Vector2(1, 1)),
      carried: uniform(0),
      transparent: alpha === 'source',
      beforeDraw: noDrawCallbacks,
      hold() {
        setHolds((count) => count + 1)
        return () => setHolds((count) => count - 1)
      },
      // Nothing here draws.
      holdDraw: () => () => {},
      fail: () => () => {},
      // A finish is built for a page-declared Surface.Mesh, which matches its
      // DOM box unless told otherwise.
      facesCamera: true,
      mesh: null,
      finish: null,
    }),
    [alpha],
  )
  const [group, setGroup] = useState<THREE.Group | null>(null)
  const compilations = useRef<SurfaceCompilation[] | null>(null)
  const unstarted = useRef<THREE.Mesh[] | null>(null)
  const allStarted = useRef(false)
  const onReadyRef = useLatest(onReady)

  // three builds a material's node graph synchronously when its compile
  // starts: about 10 ms per build for a logo letter on an M2 MacBook Pro. The
  // logo's six letters started in one frame held it for 157-194 ms
  // (instruments/logo-first-press, 2026-12-08), so each frame starts one,
  // and asks for the next frame itself because a demand canvas draws none.
  useFrame(libraryFrame(() => {
    if (!group || holds > 0) return
    if (!unstarted.current) {
      const meshes: THREE.Mesh[] = []
      group.traverse((object) => {
        if (object instanceof THREE.Mesh) meshes.push(object)
      })
      unstarted.current = meshes
      compilations.current = []
    }
    const started = compilations.current
    if (!started || allStarted.current) return
    const compiler = surfaceCompilerOf(gl)
    while (unstarted.current.length > 0) {
      const mesh = unstarted.current.shift()
      const drawable = mesh && compiler ? drawableOf(mesh) : null
      if (!mesh || !compiler || !drawable) continue
      configureSurfaceMaterial(drawable.material)
      started.push(compiler.prewarm(mesh, drawable.material))
      break
    }
    if (unstarted.current.length > 0) {
      invalidate()
      return
    }
    allStarted.current = true
    void Promise.all(started.map((compilation) => compilation.ready)).then(() => {
      if (compilations.current === started) onReadyRef.current?.()
    })
  }))

  useEffect(
    () => () => {
      for (const compilation of compilations.current ?? []) compilation.release()
      compilations.current = null
      unstarted.current = null
      allStarted.current = false
    },
    [],
  )

  return (
    <SurfacePrewarmContext value={texture}>
      <SurfaceMaterialContext value={slot}>
        <SurfaceContext value={frame}>
          <group ref={setGroup} visible={false}>
            {children}
            {finishes?.map((finish, index) => <PrewarmFinish key={index} finish={finish} />)}
          </group>
        </SurfaceContext>
      </SurfaceMaterialContext>
    </SurfacePrewarmContext>
  )
}
