// Surface compiler types — what a SurfaceCanvas's pipeline compiler offers
// the presenters it gates and the canvas draws it holds (surfaceCompile.ts).

import type * as THREE from 'three'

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

export interface SurfaceCompiler {
  /** Build a presenter's pipelines. It counts as held back until `adopt`. */
  compile(mesh: THREE.Mesh, material: THREE.Material): SurfaceCompilation
  /** Build pipelines for a stand-in that is never drawn, keeping them in three's cache until released. */
  prewarm(mesh: THREE.Mesh, material: THREE.Material): SurfaceCompilation
  /** Start every queued compilation whose mesh is in `scene`, under the renderer state of this draw. */
  start(scene: THREE.Object3D, camera: THREE.Camera): void
  /**
   * Hold back, for one canvas draw of `scene`, every object whose pipelines
   * are not built, starting their builds. Returns the undo, to run after the draw.
   */
  hold(scene: THREE.Object3D, camera: THREE.Camera): () => void
  /** A presenter now draws with `compilation`'s pipelines; the canvas holds its later looks. */
  adopt(mesh: THREE.Mesh, compilation: SurfaceCompilation): void
  /** Objects the latest draw of each scene held back or replayed from a stale bundle, and presenters not yet adopted. */
  holding(): number
  /** Run one canvas draw with the renderer's own output settings. */
  draw(render: () => void): void
  dispose(): void
}
