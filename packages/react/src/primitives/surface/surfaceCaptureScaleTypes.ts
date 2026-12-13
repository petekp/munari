// Surface capture scale type — shared by the root hook and /gpu's
// SurfaceTexture, in a module that imports nothing, so the /gpu entry reaches
// no three.js module through it (tests/boundary.test.ts).

/** Texels per CSS pixel on each axis. */
export type SurfaceCaptureScale = readonly [x: number, y: number]
