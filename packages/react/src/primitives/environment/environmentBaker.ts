// Environment baker — one PMREM atlas that a source is baked into, again and
// again, with its pipelines built ahead and the renderer left as it was.
//
// The law: every source kind bakes through three's `fromScene`, so a face
// size gives the same atlas and the same blur per level whatever the source
// (decisions.md #134 frees it). A texture source is the background of a
// private scene, sampled by its kind rather than by `texture.mapping`, so an
// equirect with `UVMapping` bakes as an equirect. That background is also
// what keeps three from drawing its clear-colour box first
// (PMREMGenerator.js _sceneToCubeUV). Baking into the same atlas keeps the
// texture's identity, so no material rebuilds for a new source: decision
// #81 measured 13-14 frames to build one cold object.
//
// The faults it answers: Light disposed only the texture `fromScene`
// returned, so the atlas's depth attachment was never freed
// (lightRoomEnvironment.ts, 2026-12-16). And in the draw-slot spike (m2
// Chrome, 2026-12-16), an atlas sampled before its first bake drew black
// with "Destroyed texture used in a submit": three created it as a sampled
// texture and the first bake re-created it as a render target. Clearing it
// as a render target once, at creation, fixed it.
//
// three draws each face with a 90° camera, but its reader samples a face's
// inner size - 2 texels as the 90° and the ring outside them as the
// neighbouring faces (PMREMUtils.js textureCubeUV; PMREMGenerator.js
// _createPlanes overshoots its own texture faces by a texel to match). It
// also sets that camera's near and far without applying them. The camera is
// shared, and three rebuilds its projection only at its first render, when
// it sets the coordinate system (Renderer.js _updateCamera). So every later
// bake clipped at the first bake's near and far, and on the WebGL 2
// fallback every bake clipped at 0.1 and 2000. Against three's own texture path a texture
// baked through `fromScene` was off by up to a texel at each face's edge
// (probe:environment-bake atlas, m2, 2026-12-16: ΔE2000 mean 0.25, max 2.4
// at face 64). So each face is drawn with the field of view the reader
// expects and the source's near and far.
//
// three restores the render target from module variables that a nested
// generator call overwrites (PMREMGenerator.js fromScene, _cleanup), and
// restores nothing when a render throws. So each bake saves and restores
// its own copy in a `finally`. The generator sets the viewport and scissor
// on its own target, not on the renderer, and only reads the clear colour.
//
// Ownership: the baker owns its generator, atlas and private scene, and
// borrows its source. useBakedEnvironment and bakeEnvironment drive it.

import * as THREE from 'three'
import { PMREMGenerator, type CubeTextureNode, type TextureNode, type WebGPURenderer } from 'three/webgpu'
import { cubeTexture, equirectUV, normalWorldGeometry, texture as textureNode } from 'three/tsl'
import { withinBakeScope } from '../surface/surfaceBakeScope'
import { bakeRenderKey, prebuildPipelines } from '../surface/surfaceDrawPipelines'
import { bakeObjectKey } from '../surface/surfacePipelineKey'
import { releaseWhenUndrawn } from '../surface/surfaceCompiled'
import { checkSceneClip, type EnvironmentFaceSize, type EnvironmentSource } from './environmentSource'

// Built keys a baker remembers, so a scene that toggles between known
// states never waits for a prebuild. A guess, unmeasured: Chrome hand's
// page moves through a handful of capture states.
const BUILT_KEYS_KEPT = 32
// Attempts in a row that each found a new unbuilt key before the baker
// bakes without waiting. It counts attempts, not time: a prebuild can take
// longer than any window (617-767 ms of blocking builds on Light's cold
// load, decisions.md #81), and a scene whose key is new at every bake would
// otherwise never bake (decisions.md #135).
const NEW_KEYS_BEFORE_BYPASS = 3

/** three's own atlas for a face size (PMREMGenerator.js _allocateTarget, _createRenderTarget). */
export function createEnvironmentAtlas(faceSize: EnvironmentFaceSize, depthBuffer: boolean): THREE.RenderTarget {
  const atlas = new THREE.RenderTarget(3 * Math.max(faceSize, 16 * 7), 4 * faceSize, {
    magFilter: THREE.LinearFilter,
    minFilter: THREE.LinearFilter,
    generateMipmaps: false,
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    colorSpace: THREE.LinearSRGBColorSpace,
    depthBuffer,
  })
  atlas.texture.mapping = THREE.CubeUVReflectionMapping
  atlas.texture.name = 'PMREM.cubeUv'
  // three's PMREM reader checks this flag (PMREMGenerator.js _createRenderTarget); RenderTarget's texture type omits it.
  Object.assign(atlas.texture, { isPMREMTexture: true })
  atlas.scissorTest = true
  return atlas
}

/**
 * Runs `draw`, a PMREM bake of `scene` at `faceSize`, with each render of
 * `scene` through a perspective camera set to the face three's reader
 * expects and to `near` and `far`, and puts the camera back, projection
 * included, after each. three's own renders, such as the unit box it paints
 * a solid background with before the faces, keep its camera: a near plane
 * past the box's 0.5 would clip it away.
 */
export function withReaderFaces(renderer: WebGPURenderer, scene: THREE.Object3D, faceSize: EnvironmentFaceSize, near: number, far: number, draw: () => void): void {
  // The field of view whose face spans the reader's size - 2 texels at 90°.
  const fov = THREE.MathUtils.radToDeg(2 * Math.atan(faceSize / (faceSize - 2)))
  const { render } = renderer
  const projection = new THREE.Matrix4()
  const inverse = new THREE.Matrix4()
  renderer.render = function (object, camera) {
    if (object !== scene || !(camera instanceof THREE.PerspectiveCamera)) return render.call(this, object, camera)
    const own = { fov: camera.fov, near: camera.near, far: camera.far }
    projection.copy(camera.projectionMatrix)
    inverse.copy(camera.projectionMatrixInverse)
    Object.assign(camera, { fov, near, far })
    camera.updateProjectionMatrix()
    try {
      return render.call(this, object, camera)
    } finally {
      Object.assign(camera, own)
      camera.projectionMatrix.copy(projection)
      camera.projectionMatrixInverse.copy(inverse)
    }
  }
  try {
    draw()
  } finally {
    renderer.render = render
  }
}

interface RendererState {
  readonly target: THREE.RenderTarget | null
  readonly cubeFace: number
  readonly mipmapLevel: number
  readonly autoClear: boolean
}

function saveRenderer(renderer: WebGPURenderer): RendererState {
  return {
    target: renderer.getRenderTarget(),
    cubeFace: renderer.getActiveCubeFace(),
    mipmapLevel: renderer.getActiveMipmapLevel(),
    autoClear: renderer.autoClear,
  }
}

function restoreRenderer(renderer: WebGPURenderer, state: RendererState): void {
  renderer.setRenderTarget(state.target, state.cubeFace, state.mipmapLevel)
  renderer.autoClear = state.autoClear
}

/** The private scene a texture source is drawn as, as its background. */
interface TextureStage {
  readonly scene: THREE.Scene
  readonly nodes: Map<string, TextureNode | CubeTextureNode>
}

type TextureSource = Exclude<EnvironmentSource, { kind: 'scene' }>

// three fixes some of a texture node's shader from the first texture it
// builds with, and keeps it for any later `value`: a cube render target's
// orientation on WebGL 2 (CubeTextureNode.js setupUV) and a video's colour
// decode (GLSLNodeBuilder.js needsToWorkingColorSpace). On the WebGL 2
// fallback, a node shared by a cube texture and a cube render target drew
// one of them mirrored (probe:environment-bake variants:webgl, m2,
// 2026-12-16). So each variant draws through a node of its own.
function variantOf(source: TextureSource): string {
  const { texture } = source
  const target = texture.isRenderTargetTexture ? 'target' : 'image'
  const video = texture instanceof THREE.VideoTexture ? ` video ${texture.colorSpace}` : ''
  // A texture WebGPU cannot filter samples through another shader and binding (WGSLNodeBuilder.js isUnfilterable).
  const nearest = texture.minFilter === THREE.NearestFilter && texture.magFilter === THREE.NearestFilter
  return `${source.kind} ${target}${video} t${texture.type}${'normalized' in texture && texture.normalized === true ? 'n' : ''}${nearest ? ' nearest' : ''}`
}

function nodeFor(stage: TextureStage, source: TextureSource): TextureNode | CubeTextureNode {
  const variant = variantOf(source)
  let node = stage.nodes.get(variant)
  if (!node) {
    // three's background sphere is the only thing the scene draws, and its
    // geometry normal is the direction. three's own equirect pass samples
    // level 0 the same way (PMREMGenerator.js _getEquirectMaterial).
    node = source.kind === 'equirect'
      ? textureNode(source.texture, equirectUV(normalWorldGeometry), 0)
      : cubeTexture(source.texture, normalWorldGeometry)
    stage.nodes.set(variant, node)
  }
  node.value = source.texture
  return node
}

export interface EnvironmentBaker {
  readonly atlas: THREE.RenderTarget
  readonly faceSize: EnvironmentFaceSize
  /** Whether the atlas has a depth attachment: a scene source's has, a texture source's has not. */
  readonly depth: boolean
  /** The key of a bake of `source` now: what it would build pipelines for. */
  keyOf(source: EnvironmentSource, blurRadians: number): string
  /** Whether `key`'s pipelines are built, or the baker bakes without waiting. Counts a new key toward the bypass. */
  ready(key: string): boolean
  /** Build a bake's pipelines ahead. Resolves once they are built; rejects with the first failure after all settle. */
  prebuild(source: EnvironmentSource, blurRadians: number, key: string): Promise<void>
  /** The prebuild still running, if any. */
  readonly building: Promise<void> | null
  /** Bake `source` into the atlas now, outside the canvas's wrappers. */
  bake(source: EnvironmentSource, blurRadians: number): void
  /** Free the generator and its ping-pong atlas once any prebuild settles. The next bake makes a new one. */
  freeGenerator(): void
  /** Free everything once any prebuild settles; the atlas once the canvas stops drawing it. */
  dispose(): void
}

export function createEnvironmentBaker(renderer: WebGPURenderer, faceSize: EnvironmentFaceSize, depth: boolean): EnvironmentBaker {
  const atlas = createEnvironmentAtlas(faceSize, depth)
  let generator: PMREMGenerator | null = null
  let stage: TextureStage | null = null
  let building: Promise<void> | null = null
  let disposed = false
  const built = new Set<string>()
  const origin = new THREE.Vector3()
  let newKeysInARow = 0
  let bypassing = false

  // Cleared once as a render target before anything samples it, to black:
  // the canvas's clear colour would light the scene with it until the bake.
  try {
    withinBakeScope(renderer, () => {
      const saved = saveRenderer(renderer)
      const clearColor = renderer.getClearColor(new THREE.Color())
      const clearAlpha = renderer.getClearAlpha()
      try {
        renderer.setRenderTarget(atlas)
        renderer.setClearColor(0x000000, 1)
        renderer.clear()
      } finally {
        renderer.setClearColor(clearColor, clearAlpha)
        restoreRenderer(renderer, saved)
      }
    })
  } catch (error) {
    atlas.dispose()
    throw error
  }

  const sceneOf = (source: EnvironmentSource): THREE.Scene => {
    if (source.kind === 'scene') return source.scene
    stage ??= { scene: new THREE.Scene(), nodes: new Map() }
    stage.scene.background = source.texture
    stage.scene.backgroundNode = nodeFor(stage, source)
    return stage.scene
  }

  const unstage = () => {
    if (!stage || building) return
    stage.scene.background = null
    stage.scene.backgroundNode = null
  }

  const draw = (source: EnvironmentSource, blurRadians: number) => {
    const scene = sceneOf(source)
    const { near, far } = checkSceneClip(source)
    const position = source.kind === 'scene' ? source.position : undefined
    const pmrem = (generator ??= new PMREMGenerator(renderer))
    const saved = saveRenderer(renderer)
    const { background } = scene
    try {
      withReaderFaces(renderer, scene, faceSize, near, far, () => {
        pmrem.fromScene(scene, blurRadians, near, far, { size: faceSize, renderTarget: atlas, position: position ?? origin })
      })
    } finally {
      scene.background = background
      restoreRenderer(renderer, saved)
    }
  }

  const settled = (then: () => void) => {
    if (building) void building.then(then, then)
    else then()
  }

  return {
    atlas,
    faceSize,
    depth,
    get building() {
      return building
    },
    keyOf(source, blurRadians) {
      const scene = sceneOf(source)
      if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld()
      // The background is not a child of the scene, so its variant is named here.
      const kind = source.kind === 'scene' ? 'scene' : variantOf(source)
      return `${bakeRenderKey(renderer, scene, bakeObjectKey, atlas)} ${kind} b${blurRadians > 0 ? 1 : 0}`
    },
    ready(key) {
      if (built.has(key)) {
        newKeysInARow = 0
        bypassing = false
        return true
      }
      if (bypassing) {
        remember(key)
        return true
      }
      newKeysInARow++
      if (newKeysInARow < NEW_KEYS_BEFORE_BYPASS) return false
      bypassing = true
      remember(key)
      return true
    },
    prebuild(source, blurRadians, key) {
      const run = prebuildPipelines(renderer, () => draw(source, blurRadians)).then(
        () => {
          remember(key)
        },
      )
      const tracked = run.finally(() => {
        if (building !== tracked) return
        building = null
        unstage()
      })
      building = tracked
      return tracked
    },
    bake(source, blurRadians) {
      try {
        withinBakeScope(renderer, () => draw(source, blurRadians))
      } finally {
        unstage()
      }
    },
    freeGenerator() {
      settled(() => {
        if (building) return
        generator?.dispose()
        generator = null
        // three frees a pipeline with the last material drawing it, so the
        // keys built for this generator's materials no longer hold.
        built.clear()
        unstage()
      })
    },
    dispose() {
      if (disposed) return
      disposed = true
      settled(() => {
        generator?.dispose()
        generator = null
        if (stage) {
          stage.scene.background = null
          stage.scene.backgroundNode = null
          // three frees the sphere it draws a node background with when the
          // node it was made for is disposed (Background.js), and never otherwise.
          for (const node of stage.nodes.values()) node.dispose()
          stage = null
        }
        releaseWhenUndrawn(renderer, { texture: atlas.texture, free: () => atlas.dispose() })
      })
    },
  }

  function remember(key: string) {
    built.delete(key)
    built.add(key)
    if (built.size > BUILT_KEYS_KEPT) {
      const oldest = built.values().next().value
      if (oldest !== undefined) built.delete(oldest)
    }
  }
}
