// Environment bake, live modes — what a live useBakedEnvironment does with
// time: its rate, rest after the changes stop, a failing beforeBake, and
// where its bake falls in a frame.
//
// - live-rate: markChanged every frame of an always canvas at `rate` bakes
//   a second. Records each bake's time once <Loading> has loaded.
// - live-rest: markChanged 100 times a second for one second from a timer
//   on a demand canvas, then once more 5 ms after the next bake, inside the
//   rate's wait, so only the session's own timer can bake it. Records each
//   frame, each bake and the change each bake saw.
// - live-throw: a beforeBake that throws, on a demand canvas. Records each
//   reported error, each frame and when <Loading> loaded.
// - frame-order: an always canvas whose frame callbacks draw the scene
//   with their own camera and an override material (variant=contact, as
//   ContactShadows does), or draw it into a target and the target to the
//   screen (variant=post). Records each bake, whether every frame callback
//   of its frame had run, and three's frame number.
//
// live-gpu is in environmentBakeLiveGpu.tsx.
//
// Ownership: these components record; run.mjs judges.

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { useBakedEnvironment } from '@petepetrash/munari/advanced'
import { asRenderer, backendOf, fail, mirrorSphere, solidEquirect, type EnvironmentBakeRecord } from './environmentBakeHarness'
import { bakedJudgedFrames, FRAME_ORDER_MIN_BAKES } from './frameOrderWindow.mjs'

const MEASURE_MS = 3000
const WARMUP_MS = 500

export function LiveRate({ record, rate, loaded }: { record: EnvironmentBakeRecord; rate: number; loaded: () => number | null }) {
  const texture = useMemo(() => solidEquirect('green'), [])
  const sphere = useMemo(mirrorSphere, [])
  const control = useBakedEnvironment({ kind: 'equirect', texture }, {
    faceSize: 32,
    live: { maxBakesPerSecond: rate },
    afterBake: () => {
      const since = loaded()
      if (since !== null) record.events.push({ k: 'bake', t: performance.now() - since })
    },
    onError: (error) => fail(record, error),
  })
  useFrame(({ gl }) => {
    record.backend = backendOf(asRenderer(gl))
    control.markChanged()
    const since = loaded()
    if (since === null) return
    const t = performance.now() - since
    record.events.push({ k: 'frame', t })
    if (t > WARMUP_MS + MEASURE_MS) record.done = true
  })
  return <primitive object={sphere} />
}

export function LiveRest({ record, loaded }: { record: EnvironmentBakeRecord; loaded: () => number | null }) {
  const texture = useMemo(() => solidEquirect('green'), [])
  const sphere = useMemo(mirrorSphere, [])
  const change = useRef(0)
  const last = useRef<'streaming' | 'awaiting bake' | 'sent'>('streaming')
  const control = useBakedEnvironment({ kind: 'equirect', texture }, {
    faceSize: 32,
    live: { maxBakesPerSecond: 20 },
    beforeBake: () => {
      record.events.push({ k: 'bake', t: performance.now(), change: change.current })
    },
    afterBake: () => {
      if (last.current !== 'awaiting bake') return
      last.current = 'sent'
      setTimeout(() => {
        change.current++
        control.markChanged()
        record.events.push({ k: 'changes-end', t: performance.now(), change: change.current })
      }, 5)
    },
    onError: (error) => fail(record, error),
  })
  const gl = useThree((state) => state.gl)
  useFrame(() => {
    record.events.push({ k: 'frame', t: performance.now() })
  })
  useEffect(() => {
    record.backend = backendOf(asRenderer(gl))
    let changes: ReturnType<typeof setInterval> | undefined
    let end: ReturnType<typeof setTimeout> | undefined
    const waitForLoad = setInterval(() => {
      if (loaded() === null) return
      clearInterval(waitForLoad)
      const begin = performance.now()
      record.events.push({ k: 'changes-start', t: begin })
      changes = setInterval(() => {
        change.current++
        control.markChanged()
        if (performance.now() - begin < 1000) return
        clearInterval(changes)
        last.current = 'awaiting bake'
        record.events.push({ k: 'stream-end', t: performance.now() })
        end = setTimeout(() => {
          record.done = true
        }, 2000)
      }, 10)
    }, 50)
    return () => {
      clearInterval(waitForLoad)
      clearInterval(changes)
      clearTimeout(end)
    }
  }, [gl, control, loaded, record])
  return <primitive object={sphere} />
}

export function LiveThrow({ record, loaded }: { record: EnvironmentBakeRecord; loaded: () => number | null }) {
  const texture = useMemo(() => solidEquirect('green'), [])
  const sphere = useMemo(mirrorSphere, [])
  const gl = useThree((state) => state.gl)
  useBakedEnvironment({ kind: 'equirect', texture }, {
    faceSize: 32,
    live: { maxBakesPerSecond: 20 },
    beforeBake: () => {
      throw new Error('beforeBake failed on purpose')
    },
    afterBake: () => {
      record.events.push({ k: 'bake', t: performance.now() })
    },
    onError: (error) => {
      record.events.push({ k: 'error', t: performance.now(), message: error.message })
    },
  })
  useEffect(() => {
    record.backend = backendOf(asRenderer(gl))
    const end = setTimeout(() => {
      record.events.push({ k: 'loaded', t: loaded() ?? -1 })
      record.done = true
    }, 2500)
    return () => clearTimeout(end)
  }, [gl, loaded, record])
  useFrame(() => {
    record.events.push({ k: 'frame', t: performance.now() })
  })
  return <primitive object={sphere} />
}

// ── frame order ──────────────────────────────────────────────────────

const FRAME_ORDER_FRAMES = 120
// The most the page waits for its judged frames to bake, inside run.mjs's 180 s for a mode.
const FRAME_ORDER_LONGEST_MS = 30_000

export function FrameOrder({ record, variant, loaded }: { record: EnvironmentBakeRecord; variant: string; loaded: () => number | null }) {
  const texture = useMemo(() => solidEquirect('green'), [])
  const sphere = useMemo(mirrorSphere, [])
  const callbacksRan = useRef(0)
  const recordedFrames = useRef<number[]>([])
  const bakedFrames = useRef<number[]>([])
  const gl = useThree((state) => state.gl)
  const control = useBakedEnvironment({ kind: 'equirect', texture }, {
    faceSize: 32,
    live: { maxBakesPerSecond: 1000 },
    beforeBake: () => {
      const frame = asRenderer(gl).info.frame
      bakedFrames.current.push(frame)
      record.events.push({ k: 'bake', frame, callbacksRan: callbacksRan.current })
    },
    onError: (error) => fail(record, error),
  })
  useFrame(() => {
    callbacksRan.current = 0
  }, -1000)
  const shadowCamera = useMemo(() => new THREE.OrthographicCamera(-2, 2, 2, -2, 0, 10), [])
  const shadowTarget = useMemo(() => new THREE.RenderTarget(64, 64), [])
  const shadowMaterial = useMemo(() => new MeshBasicNodeMaterial({ color: '#000000' }), [])
  useFrame(({ gl: renderer, scene }) => {
    callbacksRan.current++
    control.markChanged()
    if (variant !== 'contact') return
    // ContactShadows' pattern: its own camera, an override material, a target.
    const gpu = asRenderer(renderer)
    const before = gpu.getRenderTarget()
    scene.overrideMaterial = shadowMaterial
    gpu.setRenderTarget(shadowTarget)
    gpu.render(scene, shadowCamera)
    scene.overrideMaterial = null
    gpu.setRenderTarget(before)
  })
  useFrame(() => {
    callbacksRan.current++
  })
  const post = usePostPass(variant === 'post')
  const firstFrameAt = useRef<number | null>(null)
  useFrame(({ gl: renderer }) => {
    record.backend = backendOf(asRenderer(renderer))
    if (loaded() === null) return
    firstFrameAt.current ??= performance.now()
    const frame = asRenderer(renderer).info.frame
    record.events.push({ k: 'frame', frame, t: performance.now() })
    recordedFrames.current.push(frame)
    const enough = recordedFrames.current.length >= FRAME_ORDER_FRAMES && bakedJudgedFrames(recordedFrames.current, bakedFrames.current) >= FRAME_ORDER_MIN_BAKES
    if (enough || performance.now() - firstFrameAt.current > FRAME_ORDER_LONGEST_MS) record.done = true
  }, post ? 2 : 0)
  return <primitive object={sphere} />
}

// Draws the scene into a target, then the target to the screen, from a
// frame callback, as a post-processing pass does.
function usePostPass(enabled: boolean): boolean {
  const target = useMemo(() => new THREE.RenderTarget(128, 128), [])
  const screen = useMemo(() => {
    const scene = new THREE.Scene()
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new MeshBasicNodeMaterial({ map: target.texture })))
    return scene
  }, [target])
  const camera = useMemo(() => new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), [])
  useFrame(({ gl: renderer, scene, camera: sceneCamera }) => {
    if (!enabled) return
    const gpu = asRenderer(renderer)
    gpu.setRenderTarget(target)
    gpu.render(scene, sceneCamera)
    gpu.setRenderTarget(null)
    gpu.render(screen, camera)
  }, enabled ? 1 : 0)
  return enabled
}
