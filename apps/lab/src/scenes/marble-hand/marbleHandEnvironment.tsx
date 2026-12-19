// Marble-hand environment — the native page supplies the reflected room.
//
// The law: HTML remains the only visible page. A full-page capture appears
// only in a private reflection scene, never as a page presenter. The native
// colour fields still supply room bounce and one page light per theme swatch.
//
// The fault, 2026-08-30: lighting the old page-sized mesh changed the page
// itself. This environment reads layout only at DOM change boundaries and
// captures the full page from the moving hand at a separate update rate. The
// initial field-only reflection omitted all headings and labels; those now
// come from the browser's actual paint through useElementCapture.
//
// The second fault, 2026-08-31: the page's colour now comes from a canvas,
// and a copied canvas paints nothing, so the page copy leaves the field's
// layer out and carries transparent pixels there. This scene draws that field itself, from the
// same node graph and the same published second as the page canvas, on a plane
// directly behind the captured page.
//
// Ownership: native DOM owns text, input and paint. This module owns the
// room model, the private reflection scene, the reflected copy of the
// background field, and swatch lights. useBakedEnvironment bakes that scene
// from the hand and frees the result. Surface owns the borrowed full-page
// texture, including its type and other content.

import { useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { MeshBasicNodeMaterial, type TextureNode } from 'three/webgpu'
import { texture as textureNode } from 'three/tsl'
import { decodeSurfaceColor } from '@petepetrash/munari'
import { useBakedEnvironment } from '@petepetrash/munari/advanced'
import {
  marbleEnvironmentRays,
  paintMarbleEnvironment,
  type MarblePageField,
} from './marbleHandEnvironmentLaw'
import { marbleBackgroundClock } from './marbleHandRest'
import {
  createMarbleBackgroundMaterial,
  marbleBackgroundTuningStamp,
  setMarbleBackgroundFrame,
  type MarbleBackgroundMaterial,
} from './marbleHandBackgroundNodes'
import { MARBLE_HAND_THEMES, type MarbleHandThemeId } from './marbleHandThemes'
import type { MarbleHandTuning } from './marbleHandTuning'
import type { MarblePageCaptureState } from './marbleHandPageCapture'
import { measureField, paintField, type PaintField } from './marbleHandPageField'

// Knobs' 256×128 room resolves broad material reflections.
// The flat 128×80 raster remains CPU-backed and never becomes a GPU texture.
const ENV_WIDTH = 256
const ENV_HEIGHT = 128
const FLAT_WIDTH = 128
const FLAT_HEIGHT = 80
// A 256px face preserves heading strokes on polished Chrome, whose
// roughness slider reaches 0.
const REFLECTION_FACE_SIZE = 256
const ROOM_RADIUS = 10000
// The paper colour is painted by `.mh-atmosphere`, not the sheet (marbleHandCataloguePage.tsx).
const FIELDS = '.mh-atmosphere, .mh-themes, .mh-theme-button, .mh-theme-preview'
const BOUNDARIES = ['pointerover', 'pointerout', 'pointerdown', 'pointerup', 'pointercancel', 'focusin', 'focusout']

interface EnvironmentState {
  flat: CanvasRenderingContext2D
  field: MarblePageField
  room: Uint8ClampedArray
  rays: Float32Array
  texture: THREE.DataTexture
  weights: number[]
  revision: number
  signature: number
  bakes: number
  modelKey: string
  bakeKey: string
  reflectionScene: THREE.Scene
  pageMesh: THREE.Mesh<THREE.PlaneGeometry, MeshBasicNodeMaterial>
  pageMap: TextureNode
  roomMesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>
  backgroundMesh: THREE.Mesh<THREE.PlaneGeometry, MarbleBackgroundMaterial>
  backgroundMaterials: Map<MarbleHandThemeId, MarbleBackgroundMaterial>
  backgroundTime: number
}

function cpuContext(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const result = canvas.getContext('2d', { willReadFrequently: true })
  if (!result) throw new Error('The marble environment needs a 2D canvas.')
  return result
}

function backgroundMaterialFor(state: EnvironmentState, theme: MarbleHandThemeId): MarbleBackgroundMaterial {
  const existing = state.backgroundMaterials.get(theme)
  if (existing) return existing
  const created = createMarbleBackgroundMaterial(theme)
  state.backgroundMaterials.set(theme, created)
  return created
}

function createEnvironmentState(): EnvironmentState {
  // A DataTexture uploads from this array with writeTexture. A 2D canvas
  // would be read back behind the GPU work still queued before each upload
  // (decisions.md #74).
  const room = new Uint8ClampedArray(ENV_WIDTH * ENV_HEIGHT * 4)
  const texture = new THREE.DataTexture(new Uint8Array(room.buffer), ENV_WIDTH, ENV_HEIGHT, THREE.RGBAFormat, THREE.UnsignedByteType)
  texture.colorSpace = THREE.SRGBColorSpace
  // CanvasTexture's sampling, which this room had before.
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  const reflectionScene = new THREE.Scene()
  const pageMap = textureNode()
  const pageMaterial = new MeshBasicNodeMaterial({ premultipliedAlpha: true })
  pageMaterial.colorNode = decodeSurfaceColor(pageMap)
  const pageMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), pageMaterial)
  pageMesh.name = 'marble-hand-reflection-page'
  pageMesh.visible = false
  // The capture is transparent where the page's canvas stood, so the page
  // has to blend rather than paint the field out.
  pageMesh.material.transparent = true
  pageMesh.renderOrder = 2
  const backgroundMaterial = createMarbleBackgroundMaterial('waves')
  const backgroundMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), backgroundMaterial)
  backgroundMesh.name = 'marble-hand-reflection-background'
  backgroundMesh.visible = false
  // Coincident with the page plane, so the field shows no parallax against
  // the type it sits behind. Order decides which wins, not depth.
  backgroundMesh.renderOrder = 1
  const roomMesh = new THREE.Mesh(new THREE.SphereGeometry(ROOM_RADIUS, 32, 16), new THREE.MeshBasicMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    map: texture,
  }))
  roomMesh.name = 'marble-hand-reflection-room'
  roomMesh.renderOrder = 0
  reflectionScene.add(roomMesh, backgroundMesh, pageMesh)
  const field: MarblePageField = {
    pixels: new Uint8ClampedArray(FLAT_WIDTH * FLAT_HEIGHT * 4),
    width: FLAT_WIDTH,
    height: FLAT_HEIGHT,
    viewportWidth: 0,
    viewportHeight: 0,
  }
  return {
    flat: cpuContext(FLAT_WIDTH, FLAT_HEIGHT), field, room,
    rays: marbleEnvironmentRays(ENV_WIDTH, ENV_HEIGHT),
    texture,
    weights: MARBLE_HAND_THEMES.map(() => 0), revision: 0, signature: 0, bakes: 0,
    modelKey: '', bakeKey: '',
    reflectionScene, pageMesh, pageMap, roomMesh, backgroundMesh,
    backgroundMaterials: new Map([['waves', backgroundMaterial]]),
    backgroundTime: 0,
  }
}

function disposeEnvironmentState(state: EnvironmentState): void {
  state.texture.dispose()
  state.pageMesh.geometry.dispose()
  state.pageMesh.material.dispose()
  state.backgroundMesh.geometry.dispose()
  for (const material of state.backgroundMaterials.values()) material.dispose()
  state.backgroundMaterials.clear()
  state.roomMesh.geometry.dispose()
  state.roomMesh.material.dispose()
}

interface ReflectionInputs {
  readonly origin: THREE.Vector3
  readonly tuning: MarbleHandTuning
  readonly capture: MarblePageCaptureState
}

// Only the room is approximated. The page's headings, glyphs, images,
// backgrounds and borders come from the full captured texture below.
function stageReflection(state: EnvironmentState, { origin, tuning, capture }: ReflectionInputs): void {
  paintMarbleEnvironment(state.field, origin, tuning.roomBounce, state.rays, state.room)
  state.texture.needsUpdate = true
  state.pageMesh.visible = capture.ready && capture.texture !== null
  if (capture.texture !== null && state.pageMap.value !== capture.texture) {
    state.pageMap.value = capture.texture
  }
  state.pageMesh.scale.set(capture.width || 1, capture.height || 1, 1)
  // Without HTML-in-canvas there is no capture to size against, and the
  // measured viewport is the same rectangle the page canvas fills.
  const fieldWidth = capture.width || state.field.viewportWidth
  const fieldHeight = capture.height || state.field.viewportHeight
  state.backgroundMesh.visible = fieldWidth > 0 && fieldHeight > 0
  state.backgroundMesh.scale.set(fieldWidth || 1, fieldHeight || 1, 1)
  setMarbleBackgroundFrame(state.backgroundMesh.material, state.backgroundTime, fieldWidth, fieldHeight, tuning)
}

export function MarbleHandEnvironment({ page, origin, tuning, capture, theme }: {
  page: RefObject<HTMLElement | null>
  origin: THREE.Vector3
  tuning: MarbleHandTuning
  capture: MarblePageCaptureState
  theme: MarbleHandThemeId
}) {
  const gl = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  // The overlay draws on demand. A new page model and a new background
  // second at the bake rate each ask for a frame; the hook paces the bakes.
  const invalidate = useThree((state) => state.invalidate)
  const lights = useMemo(() => MARBLE_HAND_THEMES.map(() => new THREE.PointLight(0xffffff, 0, 0, 2)), [])
  const [state] = useState(createEnvironmentState)

  // The private scene is never mounted in the page overlay. Its plane
  // cannot replace, cover, or receive input meant for the native HTML.
  const { markChanged } = useBakedEnvironment(
    { kind: 'scene', scene: state.reflectionScene, position: origin, near: 1, far: ROOM_RADIUS * 2 },
    {
      faceSize: REFLECTION_FACE_SIZE,
      live: { maxBakesPerSecond: tuning.reflectionFps },
      beforeBake: () => stageReflection(state, { origin, tuning, capture }),
      afterBake: (texture) => {
        texture.name = 'marble-hand-page-environment'
        texture.userData.captureKind = state.pageMesh.visible ? 'full-page' : 'room-only'
        texture.userData.captureRevision = capture.revision
        texture.userData.sourceWidth = capture.width
        texture.userData.sourceHeight = capture.height
        texture.userData.backgroundTheme = theme
        texture.userData.backgroundTime = state.backgroundTime
        texture.userData.generation = ++state.bakes
      },
      onSourceReleased: () => disposeEnvironmentState(state),
    },
  )

  useEffect(() => {
    // Taking the value as it is published, rather than reading the clock in
    // useFrame, keeps the reflected field on the page canvas's exact second
    // however the two render loops happen to be ordered within a frame.
    let beat = Number.NaN
    return marbleBackgroundClock.subscribe((seconds) => {
      state.backgroundTime = seconds
      scene.userData.marbleBackgroundTime = seconds
      const next = Math.round(seconds * tuning.reflectionFps)
      if (next === beat) return
      beat = next
      invalidate()
    })
  }, [scene, state, invalidate, tuning.reflectionFps])

  useEffect(() => {
    const previousIntensity = scene.environmentIntensity
    return () => {
      scene.environmentIntensity = previousIntensity
    }
  }, [scene])

  useEffect(() => () => {
    for (const light of lights) light.dispose()
  }, [lights])

  useEffect(() => {
    state.backgroundMesh.material = backgroundMaterialFor(state, theme)
    // The page's own theme attribute already moves state.revision, but the
    // reflected field must not wait on that to change programs.
    markChanged()
  }, [state, theme, markChanged])

  // The returned cleanup owns both observers, listener loops and the queued
  // measure frame. fonts.ready cannot be cancelled; `alive` prevents its
  // late resolution from scheduling new work after that cleanup has run.
  useLayoutEffect(() => {
    const root = page.current
    if (!root) return
    let raf = 0
    let alive = true
    const watched = new Set<HTMLElement>()
    const schedule = () => { if (!raf && alive) raf = requestAnimationFrame(measure) }
    const resize = new ResizeObserver(schedule)
    const measure = () => {
      raf = 0
      const viewport = gl.domElement.getBoundingClientRect()
      if (viewport.width <= 0 || viewport.height <= 0) return
      const elements = [root, ...root.querySelectorAll<HTMLElement>(FIELDS)]
      const currentElements = new Set(elements)
      for (const element of elements) {
        if (!watched.has(element)) { watched.add(element); resize.observe(element) }
      }
      for (const element of watched) {
        if (!currentElements.has(element)) { resize.unobserve(element); watched.delete(element) }
      }
      const fields = elements.map((element) => measureField(element, viewport,
        element.matches('.mh-theme-preview') ? element.closest('[data-theme-option]')?.getAttribute('data-theme-option') ?? null : null))
      const key = JSON.stringify([viewport.width, viewport.height, fields])
      if (key === state.modelKey) return
      state.modelKey = key
      const { flat, field } = state
      flat.setTransform(1, 0, 0, 1, 0, 0)
      flat.clearRect(0, 0, FLAT_WIDTH, FLAT_HEIGHT)
      flat.setTransform(FLAT_WIDTH / viewport.width, 0, 0, FLAT_HEIGHT / viewport.height, 0, 0)
      for (const item of fields) paintField(flat, item)
      // This canvas never feeds a texture, so this small colour read stays
      // on the CPU.
      field.pixels = flat.getImageData(0, 0, FLAT_WIDTH, FLAT_HEIGHT).data
      field.viewportWidth = viewport.width
      field.viewportHeight = viewport.height
      let signature = 2166136261
      for (const value of field.pixels) signature = Math.imul(signature ^ value, 16777619)
      state.signature = signature >>> 0
      const swatches = fields.filter((item) => item.swatch !== null)
      const visibleArea = (item: PaintField) =>
        Math.max(0, Math.min(viewport.width, item.x + item.width) - Math.max(0, item.x)) *
        Math.max(0, Math.min(viewport.height, item.y + item.height) - Math.max(0, item.y))
      const totalArea = swatches.reduce((sum, item) => sum + visibleArea(item), 0)
      lights.forEach((light, index) => {
        const item = swatches[index]
        state.weights[index] = 0
        if (!item || totalArea <= 0 || visibleArea(item) <= 0) return
        const x = item.x + item.width / 2
        const y = item.y + item.height / 2
        const sampleX = (Math.max(0, item.x) + Math.min(viewport.width, item.x + item.width)) / 2
        const sampleY = (Math.max(0, item.y) + Math.min(viewport.height, item.y + item.height)) / 2
        const column = Math.min(FLAT_WIDTH - 1, Math.floor(sampleX / viewport.width * FLAT_WIDTH))
        const row = Math.min(FLAT_HEIGHT - 1, Math.floor(sampleY / viewport.height * FLAT_HEIGHT))
        const pixel = (row * FLAT_WIDTH + column) * 4
        const r = field.pixels[pixel] / 255
        const g = field.pixels[pixel + 1] / 255
        const b = field.pixels[pixel + 2] / 255
        light.name = `marble-hand-page-light-${item.swatch}`
        light.position.set(x - viewport.width / 2, viewport.height / 2 - y, 0)
        light.color.setRGB(r, g, b, THREE.SRGBColorSpace)
        state.weights[index] = visibleArea(item) / totalArea *
          (0.2126 * r + 0.7152 * g + 0.0722 * b)
      })
      state.revision++
      invalidate()
    }
    const mutation = new MutationObserver(schedule)
    mutation.observe(root, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['class', 'style', 'data-selected', 'data-theme', 'data-theme-option', 'aria-pressed'] })
    for (const event of BOUNDARIES) root.addEventListener(event, schedule, true)
    window.addEventListener('resize', schedule, { passive: true })
    window.addEventListener('scroll', schedule, { capture: true, passive: true })
    document.fonts?.addEventListener('loadingdone', schedule)
    void document.fonts?.ready.then(schedule)
    measure()
    return () => {
      alive = false
      cancelAnimationFrame(raf)
      resize.disconnect()
      mutation.disconnect()
      for (const event of BOUNDARIES) root.removeEventListener(event, schedule, true)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      document.fonts?.removeEventListener('loadingdone', schedule)
    }
  }, [page, gl, state, lights, invalidate])

  useFrame(() => {
    lights.forEach((light, index) => { light.intensity = tuning.pageLightIntensity * state.weights[index] })
    if (state.revision === 0) return
    // Three uses the scene's intensity for an inherited environment map,
    // not material.envMapIntensity. On 2026-08-30, mirror values 0 and 3
    // produced identical pixels. Applying the active finish here means
    // changing its strength needs no new capture or reflection map.
    scene.environmentIntensity = tuning.materialMode === 'chrome'
      ? tuning.chromeReflectionIntensity
      : tuning.envMapIntensity
    // Eight-pixel lateral cells and four-pixel depth cells keep a resting
    // hand quiet while tracking changes below this coarse reflection map.
    // The DOM stops changing once the field moved into a canvas, so the
    // background's second is what tells a still page it still has to bake.
    // Quantising it to the bake interval keeps a held clock from baking.
    const beat = Math.round(state.backgroundTime * tuning.reflectionFps)
    const key = `${state.revision}|${capture.ready}:${capture.revision}:${capture.width}x${capture.height}|${Math.round(origin.x / 8)},${Math.round(origin.y / 8)},${Math.round(origin.z / 4)}|${tuning.roomBounce}|${theme}:${beat}|${marbleBackgroundTuningStamp(tuning, theme)}`
    if (key === state.bakeKey) return
    state.bakeKey = key
    markChanged()
  })

  return <group>{lights.map((light) => <primitive key={light.uuid} object={light} />)}</group>
}
