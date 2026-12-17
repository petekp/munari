// Environment bake, claim modes — what a scene shows as hooks come and go.
// Each mode draws a mirror sphere and records the colour of every frame
// it presents once a colour first shows (environmentBakeHarness.ts).
//
// - swap: the app sets a blue environment, a red hook mounts once a frame
//   showed blue, then one commit swaps it for a green one whose image
//   arrives 200 ms later. Never blue again after red.
// - drawn-first: a red hook, then after 20 frames a green one whose image
//   arrives 200 ms later, on a scene already drawn. Never black between
//   red and green.
// - siblings: red then green mounted in one commit before any draw, then
//   the green one unmounts. variant=fail: the green one's first bake fails.
//   variant=late: the red one's image arrives 200 ms after the green one
//   unmounts, so the red one bakes frames after it.
// - strict, plain: one static green hook, in StrictMode or not, then an
//   unmount after 30 frames. Records the pipelines built and each
//   onSourceReleased.
// - released: a static hook over a scene source with shaders unique to the
//   load, unmounted one frame after mount. Records the pipelines still
//   building when onSourceReleased runs.
// - reveal: a green texture with no image until 500 ms after mount.
//   Records the first bake, when <Loading> loaded, and each frame's colour.
// - after-load: a second hook mounted once <Loading> loaded. Records each
//   console warning and each onLoaded.
//
// Ownership: these components record; run.mjs judges.

import { StrictMode, useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { float, vec3 } from 'three/tsl'
import { bakeEnvironment, useBakedEnvironment, type UseBakedEnvironmentOptions } from '@petepetrash/munari/advanced'
import { surfaceCompilerOf } from '../../packages/react/src/primitives/surface/surfaceCompiled.ts'
import { asRenderer, backendOf, centerPixel, colorOf, fail, imagelessEquirect, mirrorSphere, solidEquirect, type ColorName, type EnvironmentBakeRecord } from './environmentBakeHarness'

const RECORDED_FRAMES = 90

/** Draws each frame itself and records its centre colour; ends the run after RECORDED_FRAMES. */
function PixelRecorder({ record, onFrame }: { record: EnvironmentBakeRecord; onFrame?: (frame: number, color: string) => void }) {
  const frames = useRef(0)
  useFrame(({ gl, scene, camera }) => {
    const renderer = asRenderer(gl)
    record.backend = backendOf(renderer)
    renderer.render(scene, camera)
    const color = colorOf(centerPixel(renderer))
    frames.current++
    const environment = scene.environment?.uuid.slice(0, 8) ?? null
    record.events.push({ k: 'frame', n: frames.current, color, environment, holding: surfaceCompilerOf(renderer)?.holding() ?? -1, t: performance.now() })
    onFrame?.(frames.current, color)
    if (frames.current >= RECORDED_FRAMES) record.done = true
  }, 1)
  return null
}

/** Its texture has no image until IMAGE_LATE_MS after mount, or after `imageHeld` turns false, so its first bake comes frames after its claim. */
const IMAGE_LATE_MS = 200

function Environment({ color, record, options = {}, imageLate = false, imageHeld = false }: { color: ColorName; record: EnvironmentBakeRecord; options?: UseBakedEnvironmentOptions; imageLate?: boolean; imageHeld?: boolean }) {
  const [texture] = useState(() => (imageLate ? imagelessEquirect() : solidEquirect(color)))
  const control = useBakedEnvironment({ kind: 'equirect', texture }, {
    faceSize: 32,
    onError: (error) => record.events.push({ k: 'error', color, message: error.message }),
    afterBake: () => record.events.push({ k: 'bake', color, t: performance.now() }),
    ...options,
  })
  useEffect(() => {
    if (!imageLate || imageHeld) return
    const load = setTimeout(() => {
      texture.image = solidEquirect(color).image
      texture.needsUpdate = true
      record.events.push({ k: 'image', color, t: performance.now() })
      control.markChanged()
    }, IMAGE_LATE_MS)
    return () => clearTimeout(load)
  }, [imageLate, imageHeld, texture, color, control, record])
  return null
}

export function Swap({ record }: { record: EnvironmentBakeRecord }) {
  const gl = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  const sphere = useMemo(mirrorSphere, [])
  const [stage, setStage] = useState<'none' | 'original' | 'red' | 'green'>('none')
  useEffect(() => {
    const blue = solidEquirect('blue')
    let alive = true
    bakeEnvironment(asRenderer(gl), { kind: 'equirect', texture: blue }, { faceSize: 32 }).then((baked) => {
      if (!alive) return
      scene.environment = baked.texture
      setStage('original')
    }, (error) => fail(record, error))
    return () => {
      alive = false
    }
  }, [gl, scene, record])
  const onFrame = (_frame: number, color: string) => {
    if (stage === 'original' && color === 'blue') setStage('red')
    if (stage === 'red' && color === 'red') setStage('green')
  }
  return (
    <>
      <primitive object={sphere} />
      {stage === 'red' && <Environment key="red" color="red" record={record} />}
      {stage === 'green' && <Environment key="green" color="green" record={record} imageLate />}
      <PixelRecorder record={record} onFrame={onFrame} />
    </>
  )
}

export function DrawnFirst({ record }: { record: EnvironmentBakeRecord }) {
  const sphere = useMemo(mirrorSphere, [])
  const [green, setGreen] = useState(false)
  return (
    <>
      <primitive object={sphere} />
      <Environment color="red" record={record} />
      {green && <Environment color="green" record={record} imageLate />}
      <PixelRecorder record={record} onFrame={(frame, color) => frame >= 20 && color === 'red' && setGreen(true)} />
    </>
  )
}

export function Siblings({ record, variant }: { record: EnvironmentBakeRecord; variant: string }) {
  const sphere = useMemo(mirrorSphere, [])
  const [green, setGreen] = useState(true)
  const failing: UseBakedEnvironmentOptions = variant === 'fail' ? { beforeBake: () => { throw new Error('first bake failed on purpose') } } : {}
  return (
    <>
      <primitive object={sphere} />
      <Environment color="red" record={record} imageLate={variant === 'late'} imageHeld={green} />
      {green && <Environment color="green" record={record} options={failing} />}
      <PixelRecorder record={record} onFrame={(frame, color) => frame >= 40 && color === 'green' && variant !== 'fail' && setGreen(false)} />
    </>
  )
}

export function StrictOrPlain({ record, strict }: { record: EnvironmentBakeRecord; strict: boolean }) {
  const sphere = useMemo(mirrorSphere, [])
  const [mounted, setMounted] = useState(true)
  const texture = useMemo(() => solidEquirect('green'), [])
  const hook = mounted ? <ReleasingEnvironment texture={texture} record={record} /> : null
  return (
    <>
      <primitive object={sphere} />
      {strict ? <StrictMode>{hook}</StrictMode> : hook}
      <PixelRecorder record={record} onFrame={(frame) => {
        if (frame === 30) {
          record.events.push({ k: 'unmount', pipelines: window.__envPipelines.length, t: performance.now() })
          setMounted(false)
        }
      }} />
    </>
  )
}

function ReleasingEnvironment({ texture, record }: { texture: THREE.Texture; record: EnvironmentBakeRecord }) {
  useBakedEnvironment({ kind: 'equirect', texture }, {
    faceSize: 32,
    onError: (error) => fail(record, error),
    onSourceReleased: () => record.events.push({ k: 'released', building: window.__envPipelinesBuilding, t: performance.now() }),
  })
  return null
}

export function Released({ record }: { record: EnvironmentBakeRecord }) {
  const nonce = useMemo(() => Math.floor(Math.random() * 1e6), [])
  const room = useMemo(() => {
    const scene = new THREE.Scene()
    for (let i = 0; i < 6; i++) {
      const material = new MeshStandardNodeMaterial({ color: '#808080' })
      material.emissiveNode = vec3(float((nonce + i) / 1e9))
      const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
      const angle = (i / 6) * Math.PI * 2
      box.position.set(Math.cos(angle) * 4, 0, Math.sin(angle) * 4)
      scene.add(box)
    }
    return scene
  }, [nonce])
  const [mounted, setMounted] = useState(true)
  const sphere = useMemo(mirrorSphere, [])
  return (
    <>
      <primitive object={sphere} />
      {mounted && <SceneEnvironment room={room} record={record} />}
      <PixelRecorder record={record} onFrame={(frame) => {
        if (frame !== 1) return
        record.events.push({ k: 'unmount', building: window.__envPipelinesBuilding, t: performance.now() })
        setMounted(false)
      }} />
    </>
  )
}

function SceneEnvironment({ room, record }: { room: THREE.Scene; record: EnvironmentBakeRecord }) {
  useBakedEnvironment({ kind: 'scene', scene: room }, {
    faceSize: 32,
    onError: (error) => fail(record, error),
    onSourceReleased: () => record.events.push({ k: 'released', building: window.__envPipelinesBuilding, t: performance.now() }),
  })
  return null
}

export function Reveal({ record, onLoadedRef }: { record: EnvironmentBakeRecord; onLoadedRef: { current: () => void } }) {
  const sphere = useMemo(mirrorSphere, [])
  const [texture] = useState(imagelessEquirect)
  const control = useBakedEnvironment({ kind: 'equirect', texture }, {
    faceSize: 32,
    onError: (error) => fail(record, error),
    afterBake: () => record.events.push({ k: 'bake', t: performance.now() }),
  })
  useEffect(() => {
    onLoadedRef.current = () => record.events.push({ k: 'loaded', t: performance.now() })
  }, [onLoadedRef, record])
  useEffect(() => {
    const load = setTimeout(() => {
      texture.image = solidEquirect('green').image
      texture.needsUpdate = true
      record.events.push({ k: 'image', t: performance.now() })
      control.markChanged()
    }, 500)
    return () => clearTimeout(load)
  }, [texture, control, record])
  return (
    <>
      <primitive object={sphere} />
      <PixelRecorder record={record} />
    </>
  )
}

export function AfterLoad({ record, loadedAt }: { record: EnvironmentBakeRecord; loadedAt: () => number | null }) {
  const sphere = useMemo(mirrorSphere, [])
  const [second, setSecond] = useState(false)
  return (
    <>
      <primitive object={sphere} />
      <Environment color="red" record={record} />
      {second && <Environment color="green" record={record} />}
      <PixelRecorder record={record} onFrame={(frame) => {
        if (!second && loadedAt() !== null && frame > 10) {
          record.events.push({ k: 'second', t: performance.now() })
          setSecond(true)
        }
      }} />
    </>
  )
}
