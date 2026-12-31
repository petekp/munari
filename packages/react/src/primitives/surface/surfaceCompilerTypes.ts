// Surface compiler types — what a SurfaceCanvas's pipeline compiler offers
// the presenters it gates and the canvas draws it holds (surfaceCompile.ts).

import type * as THREE from 'three'
import type { SceneState } from './surfaceHold'

export interface SurfaceCompilation {
  /**
   * Resolves when every build has finished. A build that fails is logged in
   * development and still resolves: the presenter then draws as three
   * builds its pipeline, which blocks a frame but shows the content.
   */
  readonly ready: Promise<void>
  /** Release the clones that hold the pipelines in three's cache. */
  release(): void
}

/** A texture the canvas may still draw, and how to free it once it cannot. */
export interface TextureRelease {
  readonly texture: THREE.Texture
  readonly free: () => void
}

export interface SurfaceCompiler {
  /** Build a presenter's pipelines. It counts as held back until `adopt`. */
  compile(mesh: THREE.Mesh, material: THREE.Material): SurfaceCompilation
  /** Build pipelines for a stand-in that is never drawn, keeping them in three's cache until released. */
  prewarm(mesh: THREE.Mesh, material: THREE.Material): SurfaceCompilation
  /** Start every queued compilation whose mesh is in `scene`, under the renderer state of this draw. A canvas draw's `hold` starts them itself. */
  start(scene: THREE.Object3D, camera: THREE.Camera): void
  /**
   * Hold back, for one canvas draw of `scene`, every object whose pipelines
   * are not built, starting their builds and the queued compilations. Returns the undo, to run after the draw.
   */
  hold(scene: THREE.Object3D, camera: THREE.Camera): () => void
  /** A presenter now draws with `compilation`'s pipelines; the canvas holds its later looks. */
  adopt(mesh: THREE.Mesh, compilation: SurfaceCompilation): void
  /** Objects the latest draw of each scene held back or replayed from a stale bundle, and presenters not yet adopted. */
  holding(): number
  /** Run one canvas draw with the renderer's own output settings. */
  draw(render: () => void): void
  /** Free a texture once nothing the canvas draws, holds or replays reaches it (decisions.md #134). */
  releaseTexture(release: TextureRelease): void
  /** The end of a frame: free the released textures this frame's draws let go. */
  frameEnded(): void
  /** Whether a draw of `scene`, to the screen or into a target, has included an object. */
  drewObjects(scene: THREE.Scene): boolean
  /** The environment `scene`'s latest screen draw was held against, which a rollback keeps (decisions.md #81); undefined before one. */
  heldEnvironment(scene: THREE.Scene): THREE.Texture | null | undefined
  /** Drop every look, build and queue; returns the releases still waiting. */
  dispose(): TextureRelease[]
}

// ── the compiler's records ─────────────────────────────────────────────
// What a presenter's compilation was built for, read when its builds start.
// The presenter can mirror or change material before the builds finish, and
// a record keyed by its state at adoption would claim pipelines nobody built.
export type BuiltFor = { readonly drawnIn: THREE.Scene; readonly scene: SceneState; readonly key: string; readonly objectStateKey: string }
// `materialKey` is read with the clones (materialPipelineKey says why).
// `settled` turns true once every one of its builds has finished.
export type CompilationRecord = { readonly materialKey: string; readonly materials: THREE.Material[]; adopted: boolean; built: BuiltFor | null; settled: boolean }

export interface QueuedCompilation {
  readonly mesh: THREE.Mesh
  readonly materials: THREE.Material[]
  readonly resolve: () => void
  readonly owned: CompilationRecord
}
