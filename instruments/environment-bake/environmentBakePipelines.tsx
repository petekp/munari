// Environment bake, pipeline modes — whether a live hook's bakes ever build
// a pipeline inside a frame, and whether a source change keeps the texture
// every material samples.
//
// - pipelines, variant=scene: a room with an object in every direction,
//   one of them under a material array. Once <Loading> has loaded it bakes
//   again (step 1), turns on blur (step 2), then moves an object and adds
//   one under a shader no other object uses, at -x, where the camera of
//   three's first face (+x) cannot see it (step 3).
// - pipelines, variant=texture: a green equirect, then a red one (step 1),
//   a blue cube texture (step 2) and blur (step 3).
// - pipelines, variant=static: the texture steps through a one-time hook,
//   whose bakes run outside any frame.
// - variants, and variants:webgl on the WebGL 2 fallback: a one-time hook
//   on a cube texture red at +x and green at -x, then on a cube render
//   target drawn from a room laid out the same way. Each frame records the
//   colours the sphere reflects from +x and from -x.
//
// Each frame records the step, the scene's environment texture's id and
// the centre colour; index.html records each pipeline with the frame that
// asked for it.
//
// A step ends 20 frames after it starts and once a frame has drawn after a
// bake that began once the step's source was committed. The GPU budget can hold a bake back for seconds on a
// slow GPU (decisions.md #135): on CI's SwiftShader on 2026-12-20, with steps
// of a fixed 20 frames, the blue cube's bake landed after step 2 ended
// (colours green×39 red×26 blue×16), so step 2 ended red.
//
// Ownership: these components record; run.mjs judges.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { CubeCamera, CubeRenderTarget, MeshBasicNodeMaterial, MeshNormalNodeMaterial } from 'three/webgpu'
import { useBakedEnvironment, type EnvironmentSource } from '@petepetrash/munari/advanced'
import { asRenderer, backendOf, centerPixel, colorOf, pixelAt, COLORS, fail, mirrorSphere, solidEquirect, type ColorName, type EnvironmentBakeRecord } from './environmentBakeHarness'

const STEP_FRAMES = 20
const STEPS = 3

interface Room {
  readonly scene: THREE.Scene
  readonly mover: THREE.Object3D
  readonly unseen: THREE.Object3D
}

function room(): Room {
  const scene = new THREE.Scene()
  const directions: [number, number, number][] = [[6, 0, 0], [-6, 0, 0], [0, 6, 0], [0, -6, 0], [0, 0, 6], [0, 0, -6]]
  const colors = ['#ff3030', '#30ff30', '#3030ff', '#ffff30', '#ff30ff', '#30ffff']
  directions.forEach((position, index) => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new MeshBasicNodeMaterial({ color: colors[index] }))
    box.position.set(...position)
    scene.add(box)
  })
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  geometry.clearGroups()
  geometry.addGroup(0, 18, 0)
  geometry.addGroup(18, 18, 1)
  const mixed = new THREE.Mesh(geometry, [new MeshBasicNodeMaterial({ color: '#ffffff' }), new MeshBasicNodeMaterial({ color: '#202020', side: THREE.DoubleSide })])
  mixed.position.set(3, 3, -3)
  scene.add(mixed)
  const unseen = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new MeshNormalNodeMaterial())
  unseen.position.set(-8, 0, 0)
  return { scene, mover: mixed, unseen }
}

function solidCube(color: ColorName): THREE.CubeTexture {
  const [r, g, b] = COLORS[color]
  const faces = Array.from({ length: 6 }, () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 4
    const context = canvas.getContext('2d')
    if (!context) throw new Error('2d context unavailable')
    context.fillStyle = `rgb(${r}, ${g}, ${b})`
    context.fillRect(0, 0, 4, 4)
    return canvas
  })
  const cube = new THREE.CubeTexture(faces)
  cube.colorSpace = THREE.SRGBColorSpace
  cube.needsUpdate = true
  return cube
}

export function Pipelines({ record, variant, loaded }: { record: EnvironmentBakeRecord; variant: string; loaded: () => number | null }) {
  const sphere = useMemo(mirrorSphere, [])
  const [{ scene: roomScene, mover, unseen }] = useState(room)
  const sources = useMemo<EnvironmentSource[]>(() => variant === 'scene'
    ? [{ kind: 'scene', scene: roomScene }]
    : [{ kind: 'equirect', texture: solidEquirect('green') }, { kind: 'equirect', texture: solidEquirect('red') }, { kind: 'cube', texture: solidCube('blue') }], [variant, roomScene])
  const [step, setStep] = useState(0)
  const committedStep = useRef(0)
  const attemptStep = useRef(0)
  const stepBakedAtFrame = useRef<number | null>(0)
  const framesInStep = useRef(0)
  useEffect(() => {
    committedStep.current = step
    stepBakedAtFrame.current = step === 0 ? 0 : null
  }, [step])
  const sourceIndex = variant === 'scene' ? 0 : Math.min(step, 2)
  const source = sources[sourceIndex] ?? sources[0]
  if (!source) throw new Error('no source')
  const blurRadians = (variant === 'scene' ? step >= 2 : step >= 3) ? 0.04 : 0
  const control = useBakedEnvironment(source, {
    faceSize: 32,
    blurRadians,
    live: variant === 'static' ? undefined : { maxBakesPerSecond: 60 },
    beforeBake: () => {
      attemptStep.current = committedStep.current
    },
    afterBake: () => {
      if (attemptStep.current === committedStep.current) stepBakedAtFrame.current = armedFrames.current
    },
    onError: (error) => fail(record, error),
  })
  const textureIds = useRef(new Map<THREE.Texture, number>())
  const armedFrames = useRef(0)
  useFrame(({ gl, scene, camera }) => {
    const renderer = asRenderer(gl)
    record.backend = backendOf(renderer)
    const armed = loaded() !== null
    if (armed) armedFrames.current++
    window.__envFrame = armed ? armedFrames.current : 0
    renderer.render(scene, camera)
    window.__envFrame = -1
    if (!armed) return
    const environment = scene.environment
    let id = -1
    if (environment) {
      id = textureIds.current.get(environment) ?? textureIds.current.size
      textureIds.current.set(environment, id)
    }
    record.events.push({ k: 'frame', n: armedFrames.current, step, texture: id, color: colorOf(centerPixel(renderer)) })
    framesInStep.current++
    const bakedAtFrame = stepBakedAtFrame.current
    const stepBakeDrawn = bakedAtFrame !== null && armedFrames.current > bakedAtFrame
    if (framesInStep.current < STEP_FRAMES || !stepBakeDrawn) return
    if (step >= STEPS) {
      record.done = true
      return
    }
    const next = step + 1
    record.events.push({ k: 'step', n: armedFrames.current, step: next })
    if (variant === 'scene' && next === 3) {
      mover.position.x += 1
      roomScene.add(unseen)
    }
    stepBakedAtFrame.current = null
    framesInStep.current = 0
    if (variant === 'scene' && next !== 2) control.markChanged()
    setStep(next)
  }, 1)
  return <primitive object={sphere} />
}

// ── texture variants ─────────────────────────────────────────────────

const VARIANT_FRAMES = 30
// Where the default camera at z = 3 sees the unit sphere reflect +x and -x:
// the points whose normal is 45° from the view axis, in the 128-pixel readback.
const REFLECTS_POSITIVE_X: readonly [number, number] = [77, 64]
const REFLECTS_NEGATIVE_X: readonly [number, number] = [51, 64]

function sidedCube(): THREE.CubeTexture {
  const faces = ['#ff0000', '#00ff00', '#000000', '#000000', '#000000', '#000000'].map((color) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 4
    const context = canvas.getContext('2d')
    if (!context) throw new Error('2d context unavailable')
    context.fillStyle = color
    context.fillRect(0, 0, 4, 4)
    return canvas
  })
  const cube = new THREE.CubeTexture(faces)
  cube.colorSpace = THREE.SRGBColorSpace
  cube.needsUpdate = true
  return cube
}

function sidedRoom(): THREE.Scene {
  const scene = new THREE.Scene()
  for (const [x, color] of [[5, '#ff0000'], [-5, '#00ff00']] as const) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 40, 40), new MeshBasicNodeMaterial({ color }))
    wall.position.x = x
    scene.add(wall)
  }
  return scene
}

export function TextureVariants({ record }: { record: EnvironmentBakeRecord }) {
  const gl = useThree((state) => state.gl)
  const sphere = useMemo(mirrorSphere, [])
  const image = useMemo(sidedCube, [])
  const [target, setTarget] = useState<CubeRenderTarget | null>(null)
  const [phase, setPhase] = useState<'image' | 'target'>('image')
  const bakes = useRef(0)
  const framesInPhase = useRef(0)
  useEffect(() => {
    const renderTarget = new CubeRenderTarget(16)
    new CubeCamera(0.1, 100, renderTarget).update(asRenderer(gl), sidedRoom())
    setTarget(renderTarget)
    return () => renderTarget.dispose()
  }, [gl])
  const texture = phase === 'target' && target ? target.texture : image
  useBakedEnvironment({ kind: 'cube', texture }, {
    faceSize: 32,
    onError: (error) => fail(record, error),
    afterBake: () => {
      bakes.current++
      framesInPhase.current = 0
      record.events.push({ k: 'bake', phase, n: bakes.current })
    },
  })
  useFrame(({ gl: renderer, scene, camera }) => {
    const webgpu = asRenderer(renderer)
    record.backend = backendOf(webgpu)
    webgpu.render(scene, camera)
    const positive = colorOf(pixelAt(webgpu, ...REFLECTS_POSITIVE_X))
    const negative = colorOf(pixelAt(webgpu, ...REFLECTS_NEGATIVE_X))
    record.events.push({ k: 'frame', phase, bakes: bakes.current, positive, negative })
    if (bakes.current === 0) return
    framesInPhase.current++
    if (framesInPhase.current < VARIANT_FRAMES) return
    if (phase === 'image' && target) setPhase('target')
    if (phase === 'target' && bakes.current >= 2) record.done = true
  }, 1)
  return <primitive object={sphere} />
}
