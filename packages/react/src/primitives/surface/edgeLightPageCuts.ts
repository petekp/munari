// Edge light page cuts — the texture that tells the three.js outer glow where
// cards on the page stop it, and the nodes that read it.
//
// The law: the cuts are read in the glow's own `onBeforeRender`, after the
// canvas has settled which cards this draw lifts. A row of the texture holds
// one cut. A texture that is outgrown is freed through the canvas's compiler,
// which knows when nothing still draws it (decisions.md #134).
//
// Ownership: SurfaceEdgeLightMeshes.tsx keeps one per glow and calls `update`
// before each draw. pageCardCuts.ts decides what is cut. The twin on /gpu is
// gpu/edgeLightPageCuts.ts.

import * as THREE from 'three'
import type { Node, WebGPURenderer } from 'three/webgpu'
import { float, int, ivec2, Loop, max, screenCoordinate, texture as textureNode, uniform } from 'three/tsl'

import { EDGE_LOOK, projectedCover, type ClipCorner } from '@munari/core'
import type { PageCard } from '../../lib/pageCards'
import { cardOutline } from './cardOutline'
import { CUT_FLOATS, createPageCardCuts, type PageCardDrawFrame } from './pageCardCuts'
import type { releaseWhenUndrawn } from './surfaceCompiled'
import { isShown } from './surfaceCulling'
import type { SurfaceHost } from './surfaceHostTypes'
import type { MeshLanding } from './surfaceMeshLanding'

export interface PageCutSources {
  readonly landing: MeshLanding
  /** The canvas's host; null outside one. */
  readonly host: SurfaceHost | null
  /** Draws the canvas before the browser next paints. */
  readonly redraw: () => void
  readonly release: typeof releaseWhenUndrawn
}

interface GlowPass {
  readonly renderer: THREE.WebGLRenderer | WebGPURenderer
  readonly camera: THREE.Camera
  readonly glow: THREE.Mesh
  /** The lit content's mesh. */
  readonly content: THREE.Mesh
  /** The card's size, CSS px. */
  readonly size: THREE.Vector2
}

const TEXELS = CUT_FLOATS / 4
const FEWEST_ROWS = 8
const renderFrames = new WeakMap<GlowPass['renderer'], { renderFrame: number; token: PageCardDrawFrame }>()

/** Shared draw-frame token for every lit glow rendered in one Three.js `render()` call. */
function drawFrameToken(renderer: GlowPass['renderer']): PageCardDrawFrame {
  const render = renderer.info.render
  const renderFrame = 'frame' in render ? render.frame : render.timestamp
  const known = renderFrames.get(renderer)
  if (known && known.renderFrame === renderFrame) return known.token
  const token = { length: 1 }
  renderFrames.set(renderer, { renderFrame, token })
  return token
}

function cutTexture(rows: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Float32Array(rows * CUT_FLOATS), TEXELS, rows, THREE.RGBAFormat, THREE.FloatType)
  texture.needsUpdate = true
  return texture
}

/** Does this draw show `card` in the scene for the first time? */
function isLifting(host: SurfaceHost, { owner }: PageCard): boolean {
  if (host.pageHolds().some((hold) => hold.surface === owner && hold.parts().length > 0)) return false
  const landings = host.landings().filter((landing) => landing.surface === owner)
  return landings.length > 0 && landings.every((landing) => {
    const mesh = landing.mesh()
    const material = mesh && [mesh.material].flat()[0]
    const writes = landing.lifting() && landing.writesColor() && !landing.failed() && !landing.drawWriteFree
    // The compiler puts an invisible stand-in on a mesh whose pipelines are not built.
    return writes && mesh !== null && isShown(mesh) && material?.visible === true
  })
}

const _corner = new THREE.Vector4()
const _projection = new THREE.Matrix4()
const _buffer = new THREE.Vector2()

/** The glow plane's corners in clip space. The mesh is the card's unit plane, which its material grows. */
function glowCorners(glow: THREE.Mesh, camera: THREE.Camera, size: THREE.Vector2): ClipCorner[] {
  _projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(glow.matrixWorld)
  const x = 0.5 + EDGE_LOOK.outerReach / Math.max(size.x, 1)
  const y = 0.5 + EDGE_LOOK.outerReach / Math.max(size.y, 1)
  return [[-x, -y], [x, -y], [-x, y], [x, y]].map(([cornerX = 0, cornerY = 0]): ClipCorner => {
    _corner.set(cornerX, cornerY, 0, 1).applyMatrix4(_projection)
    return [_corner.x, _corner.y, _corner.w]
  })
}

export function createEdgeLightPageCuts({ landing, host, redraw, release }: PageCutSources) {
  const cuts = createPageCardCuts(redraw)
  let texture = cutTexture(FEWEST_ROWS)
  let drawnBy: GlowPass['renderer'] | null = null
  const map = textureNode(texture)
  const count = uniform(0, 'int')

  const free = (old: THREE.DataTexture) => {
    if (drawnBy) release(drawnBy, { texture: old, free: () => old.dispose() })
    else old.dispose()
  }
  const write = (next: Float32Array) => {
    count.value = next.length / CUT_FLOATS
    if (next.length === 0) return
    const { data } = texture.image
    if (data && next.length <= data.length) {
      if (next.every((value, i) => value === data[i])) return
      data.set(next)
      texture.needsUpdate = true
      return
    }
    const outgrown = texture
    texture = cutTexture(Math.max(next.length / CUT_FLOATS, outgrown.image.height * 2))
    texture.image.data?.set(next)
    map.value = texture
    free(outgrown)
  }

  return {
    /** The share of the glow the page cards leave at this pixel. Builds a loop, so it runs inside an `Fn`. */
    left(): Node<'float'> {
      const at = screenCoordinate.xy
      const left = float(1).toVar()
      Loop({ start: int(0), end: count, type: 'int' }, ({ i }) => {
        // SAFETY: a texel load is a vec4; three's types return a bare Node.
        const texel = (column: number) => (map.load(ivec2(column, i)) as Node<'vec4'>).toVar()
        const [box, radii, clip, alpha] = [texel(0), texel(1), texel(2), texel(3)]
        const { distance } = cardOutline(at.sub(box.xy), box.zw, radii, float(0))
        const pastClip = max(max(clip.x.sub(at.x), at.x.sub(clip.z)), max(clip.y.sub(at.y), at.y.sub(clip.w)))
        // A box edge lies between pixels, so half a pixel each way is its antialiasing.
        const inBox = float(0.5).sub(distance).clamp(0, 1)
        const inClip = float(0.5).sub(pastClip).clamp(0, 1)
        left.mulAssign(inBox.mul(inClip).mul(alpha.x).oneMinus())
      })
      return left
    },
    update({ renderer, camera, glow, content, size }: GlowPass) {
      drawnBy = renderer
      const target = renderer.getRenderTarget()
      if (!target) renderer.getDrawingBufferSize(_buffer)
      const material = [content.material].flat()[0]
      write(cuts.read({
        frame: drawFrameToken(renderer),
        owner: landing.surface,
        element: landing.pageBox(),
        // three draws an opaque card's glow with the opaque objects, so every translucent card covers it.
        renderOrder: material?.transparent === false ? -Infinity : content.renderOrder,
        canvas: renderer.domElement,
        target: target ? [target.width, target.height] : [_buffer.x, _buffer.y],
        reach: (width, height) => projectedCover(glowCorners(glow, camera, size), width, height),
        isLifting: (card) => host !== null && isLifting(host, card),
      }))
    },
    /** Draw the whole glow, as under a camera that does not line the scene up with the page. */
    clear() { count.value = 0 },
    rest: cuts.rest,
    dispose() {
      cuts.rest()
      free(texture)
    },
  }
}

export type EdgeLightPageCuts = ReturnType<typeof createEdgeLightPageCuts>
