// Surface compiled — the compiler each SurfaceCanvas renderer runs, and
// the gate that keeps a presenter's first draw until its pipelines are built.
//
// The law: a Surface presenter draws only once every pipeline its first
// material draws with is built (decisions.md #76 and #81). Outside a
// SurfaceCanvas there is no compiler and it draws at once.
//
// Ownership: this module finds the compiler for a renderer and passes it
// each texture released on that renderer; holding, building and freeing are
// surfaceCompile.ts's.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { useFrame, useThree, type RootState } from '@react-three/fiber'
import { libraryFrame } from '../libraryFrame'
import type { WebGPURenderer } from 'three/webgpu'
import { type SurfaceCompilation, type SurfaceCompiler } from './surfaceCompile'
import type { TextureRelease } from './surfaceCompilerTypes'
import { drawableOf } from './surfaceCompileBuild'

const compilers = new WeakMap<RootState['gl'] | WebGPURenderer, SurfaceCompiler>()

/**
 * Install the compiler SurfaceCanvas runs for its renderer. Returns the
 * uninstall. three reports no event for its own `dispose()`, so an
 * uninstall that no new compiler follows by the end of the microtask means
 * the renderer is going away, and its waiting releases are freed then.
 */
export function installSurfaceCompiler(renderer: WebGPURenderer, compiler: SurfaceCompiler): () => void {
  compilers.set(renderer, compiler)
  return () => {
    if (compilers.get(renderer) === compiler) compilers.delete(renderer)
    const waiting = compiler.dispose()
    if (waiting.length === 0) return
    queueMicrotask(() => {
      for (const release of waiting) releaseWhenUndrawn(renderer, release)
    })
  }
}

/**
 * Free a texture once `renderer` can no longer draw it: on a SurfaceCanvas
 * renderer when its compiler says so (decisions.md #134), on any other at
 * once. WebGPU keeps a destroyed texture alive for the work already
 * submitted with it (draw-slot spike, m2, 2026-12-16).
 */
export function releaseWhenUndrawn(renderer: RootState['gl'] | WebGPURenderer, release: TextureRelease): void {
  const compiler = compilers.get(renderer)
  if (compiler) compiler.releaseTexture(release)
  else release.free()
}

/** The compiler for a renderer a SurfaceCanvas created; null for any other. */
export function surfaceCompilerOf(renderer: RootState['gl'] | WebGPURenderer): SurfaceCompiler | null {
  return compilers.get(renderer) ?? null
}

/**
 * Whether `mesh` may draw: false until every pipeline its current material
 * draws with is built. Outside a SurfaceCanvas there is no compiler and the
 * answer is true at once. With `wait` false the mesh draws at once too.
 *
 * Only a presenter's first material is held back here, and only when `wait`
 * held at its first frame. Once it draws, the canvas hold keeps its later
 * looks: a material replaced after that draws with the last built one until
 * its own pipelines are built, because hiding a mesh that has drawn would
 * take pixels off a screen the page no longer covers.
 */
export function useSurfaceCompiled(mesh: THREE.Mesh | null, wait = true): boolean {
  const gl = useThree((state) => state.gl)
  const [compiledMesh, setCompiledMesh] = useState<THREE.Mesh | null>(null)
  const pending = useRef<{ readonly mesh: THREE.Mesh; readonly material: THREE.Material; readonly version: number; readonly compilation: SurfaceCompilation; readonly compiler: SurfaceCompiler; built: boolean } | null>(null)
  const compiled = mesh !== null && compiledMesh === mesh

  useFrame(libraryFrame(() => {
    if (!mesh || compiled) return
    const material = mesh.material
    const current = pending.current
    if (current?.mesh === mesh && current.built) return
    // A version bump while the build runs (a texture or envMap assigned at
    // commit) can change the shader the clones were built with.
    if (current?.mesh === mesh && current.material === material && !Array.isArray(material) && current.version === material.version) return
    current?.compilation.release()
    pending.current = null
    const compiler = surfaceCompilerOf(gl)
    const drawable = drawableOf(mesh)
    if (!wait || !compiler || !drawable) {
      setCompiledMesh(mesh)
      return
    }
    const compilation = compiler.compile(mesh, drawable.material)
    const record = { mesh, material: drawable.material, version: drawable.material.version, compilation, compiler, built: false }
    pending.current = record
    void compilation.ready.then(() => {
      if (pending.current !== record) return
      record.built = true
      setCompiledMesh(mesh)
    })
  }))

  // The compiler counts an unadopted presenter as held back, so adopting
  // before the commit that shows the mesh lets a draw without it count as
  // complete (decisions.md #81).
  useLayoutEffect(() => {
    const current = pending.current
    if (!compiled || current?.mesh !== mesh || !current.built) return
    pending.current = null
    current.compiler.adopt(current.mesh, current.compilation)
  }, [compiled, mesh])

  useEffect(
    () => () => {
      pending.current?.compilation.release()
      pending.current = null
    },
    [],
  )
  return compiled || !wait
}
