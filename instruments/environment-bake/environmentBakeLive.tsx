// Environment bake, live modes — what a live useBakedEnvironment does with
// time: its rate, its GPU share, a failing beforeBake, and where its bake falls
// in a frame.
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
// - live-gpu: a scene source whose material costs GPU time, on WebGPU or
//   (variant=webgl) the WebGL 2 fallback. First it times three's own bake
//   of that scene, `PMREMGenerator.fromScene` at the bake's face size, with
//   the GPU's timer, read here with the platform's own queries rather than
//   the library's timer; a live bake draws the same `fromScene`, so it does
//   at least that work. Then it bakes live at 60 a second with markChanged
//   every frame of an always canvas, and records each bake's start. On
//   WebGL 2 only one timer query runs at a time, so it cannot time a bake
//   the library is timing.
//
// Ownership: these components record; run.mjs judges.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { MeshBasicNodeMaterial, PMREMGenerator, WebGPURenderer } from 'three/webgpu'
import { Fn, Loop, float, positionWorld, sin, vec3 } from 'three/tsl'
import { useBakedEnvironment } from '@petepetrash/munari/advanced'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_COPY_SRC, GPU_BUFFER_USAGE_MAP_READ, GPU_BUFFER_USAGE_QUERY_RESOLVE, GPU_MAP_MODE_READ } from '../../packages/react/src/gpu/gpuConstants'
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
// The most the page waits for its judged frames to bake, inside run.mjs's 90 s for a mode.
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

// ── GPU share ────────────────────────────────────────────────────────

// Steps of a sine loop per pixel. three's bake of the room then took
// 16.9-18.1 ms of GPU time at the fastest of 3 on m2's Metal, over the
// live-gpu verdict's 10 ms floor, and 3.40-3.47 s on SwiftShader in an amd64
// container with 4 CPUs (2026-12-19).
const HEAVY_WORK_STEPS = 4000
const HEAVY_FACE_SIZE = 256
// The window, and the most it may take on SwiftShader, where three bakes at a third of the GPU take seconds.
const HEAVY_MEASURE_MS = 3000
const HEAVY_MIN_BAKES = 3
const HEAVY_LONGEST_MS = 60_000

function gpuHeavyRoom(): THREE.Scene {
  const scene = new THREE.Scene()
  const material = new MeshBasicNodeMaterial({ side: THREE.BackSide })
  material.colorNode = Fn(() => {
    const value = float(0).toVar()
    Loop(HEAVY_WORK_STEPS, ({ i }) => {
      value.addAssign(sin(positionWorld.x.mul(float(i)).add(value)).mul(0.001))
    })
    return vec3(value.abs(), 0.5, 0.5)
  })()
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(5, 32, 16), material))
  return scene
}

// A bake's GPU milliseconds, from the GPU's timer, and on WebGPU how many of
// its passes wrote timestamps; null when the sample is unusable.
interface GpuSample {
  readonly gpuMs: number
  readonly stampedPasses: number | null
  readonly passes: number | null
}
type TimedRender = () => Promise<GpuSample | null>

// three's bake at a 256 face opens a pass per face and two per blurred level.
const CALIBRATION_MAX_PASSES = 64

// The time at least one interval covers. A bake's passes overlap on the GPU,
// so their sum overcounts it (platform.md #54).
function coveredMs(intervals: [number, number][]): number {
  let total = 0
  let runOpened = 0
  let runClosed = -Infinity
  for (const [opened, closed] of [...intervals].sort((a, b) => a[0] - b[0])) {
    if (opened > runClosed) {
      if (Number.isFinite(runClosed)) total += runClosed - runOpened
      runOpened = opened
      runClosed = closed
    } else runClosed = Math.max(runClosed, closed)
  }
  return Number.isFinite(runClosed) ? total + runClosed - runOpened : total
}

function timeGpuWork(renderer: WebGPURenderer, work: () => void): TimedRender | null {
  const { backend } = renderer
  if ('device' in backend && backend.device instanceof GPUDevice) {
    const device = backend.device
    if (!device.features.has('timestamp-query')) return null
    return () => {
      const querySet = device.createQuerySet({ type: 'timestamp', count: CALIBRATION_MAX_PASSES * 2 })
      const bytes = CALIBRATION_MAX_PASSES * 16
      const resolved = device.createBuffer({ size: bytes, usage: GPU_BUFFER_USAGE_QUERY_RESOLVE | GPU_BUFFER_USAGE_COPY_SRC })
      const read = device.createBuffer({ size: bytes, usage: GPU_BUFFER_USAGE_COPY_DST | GPU_BUFFER_USAGE_MAP_READ })
      let passes = 0
      const stamped = <Descriptor extends GPURenderPassDescriptor | GPUComputePassDescriptor>(descriptor: Descriptor): Descriptor => {
        if (passes >= CALIBRATION_MAX_PASSES) throw new Error(`the bake opened more than ${CALIBRATION_MAX_PASSES} passes`)
        const pass = passes++
        return { ...descriptor, timestampWrites: { querySet, beginningOfPassWriteIndex: 2 * pass, endOfPassWriteIndex: 2 * pass + 1 } }
      }
      const createCommandEncoder = device.createCommandEncoder
      device.createCommandEncoder = (descriptor) => {
        const encoder = createCommandEncoder.call(device, descriptor)
        const beginRenderPass = encoder.beginRenderPass.bind(encoder)
        const beginComputePass = encoder.beginComputePass.bind(encoder)
        encoder.beginRenderPass = (pass) => beginRenderPass(stamped(pass))
        encoder.beginComputePass = (pass) => beginComputePass(stamped(pass ?? {}))
        return encoder
      }
      try {
        work()
      } finally {
        device.createCommandEncoder = createCommandEncoder
      }
      const closing = device.createCommandEncoder()
      closing.resolveQuerySet(querySet, 0, passes * 2, resolved, 0)
      closing.copyBufferToBuffer(resolved, 0, read, 0, passes * 16)
      device.queue.submit([closing.finish()])
      return read.mapAsync(GPU_MAP_MODE_READ, 0, passes * 16).then(() => {
        const stamps = new BigUint64Array(read.getMappedRange(0, passes * 16))
        // Chrome over Metal writes no stamps for a pass that does no work, and a fresh query set reads 0 there (platform.md #54).
        const intervals: [number, number][] = []
        for (let pass = 0; pass < passes; pass++) {
          const opened = stamps[2 * pass]
          const closed = stamps[2 * pass + 1]
          if (opened !== undefined && closed !== undefined && opened > 0n && closed >= opened) intervals.push([Number(opened) / 1e6, Number(closed) / 1e6])
        }
        read.unmap()
        querySet.destroy()
        resolved.destroy()
        read.destroy()
        return intervals.length > 0 ? { gpuMs: coveredMs(intervals), stampedPasses: intervals.length, passes } : null
      })
    }
  }
  if ('gl' in backend && backend.gl instanceof WebGL2RenderingContext) {
    const { gl } = backend
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    if (!ext) return null
    return () => {
      const query = gl.createQuery()
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
      work()
      gl.endQuery(ext.TIME_ELAPSED_EXT)
      return new Promise((resolve) => {
        const poll = () => {
          if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return void setTimeout(poll, 1)
          const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT) === true
          const elapsedNs = Number(gl.getQueryParameter(query, gl.QUERY_RESULT))
          gl.deleteQuery(query)
          resolve(disjoint ? null : { gpuMs: elapsedNs / 1e6, stampedPasses: null, passes: null })
        }
        setTimeout(poll, 0)
      })
    }
  }
  return null
}

// Bakes timed before the live bakes start; the verdict takes the fastest.
const HEAVY_CALIBRATION_BAKES = 3
// A scene source's default near and far (environmentSource.ts checkSceneClip).
const BAKE_NEAR = 0.1
const BAKE_FAR = 100

export function LiveGpu({ record, loaded }: { record: EnvironmentBakeRecord; loaded: () => number | null }) {
  const room = useMemo(gpuHeavyRoom, [])
  const gl = useThree((state) => state.gl)
  const calibration = useRef<{ timed: TimedRender | null; waiting: boolean; samples: number } | null>(null)
  const [calibrated, setCalibrated] = useState(false)
  const bake = useMemo<{ generator: PMREMGenerator | null; atlas: THREE.RenderTarget | null }>(() => ({ generator: null, atlas: null }), [])
  useEffect(() => () => {
    bake.atlas?.dispose()
    bake.generator?.dispose()
  }, [bake])
  useFrame(() => {
    if (calibrated) return
    const renderer = asRenderer(gl)
    const threeBake = () => {
      bake.generator ??= new PMREMGenerator(renderer)
      bake.atlas = bake.generator.fromScene(room, 0, BAKE_NEAR, BAKE_FAR, { size: HEAVY_FACE_SIZE, renderTarget: bake.atlas })
    }
    calibration.current ??= { timed: timeGpuWork(renderer, threeBake), waiting: false, samples: 0 }
    const state = calibration.current
    if (!state.timed) return fail(record, new Error('the renderer has no GPU timer to calibrate with'))
    if (state.waiting) return
    state.waiting = true
    state.timed().then((sample) => {
      state.waiting = false
      if (sample !== null) {
        state.samples += 1
        record.events.push({ k: 'calibration', ...sample })
      }
      if (state.samples >= HEAVY_CALIBRATION_BAKES) setCalibrated(true)
    }, (error) => fail(record, error))
  })
  return calibrated ? <LiveGpuBakes record={record} loaded={loaded} room={room} /> : null
}

function LiveGpuBakes({ record, loaded, room }: { record: EnvironmentBakeRecord; loaded: () => number | null; room: THREE.Scene }) {
  const sphere = useMemo(mirrorSphere, [])
  const startedAt = useRef<number | null>(null)
  const control = useBakedEnvironment({ kind: 'scene', scene: room }, {
    faceSize: HEAVY_FACE_SIZE,
    live: { maxBakesPerSecond: 60 },
    beforeBake: () => {
      startedAt.current = performance.now()
    },
    afterBake: () => {
      const start = startedAt.current
      startedAt.current = null
      if (start !== null) record.events.push({ k: 'bake', start })
    },
    onError: (error) => fail(record, error),
  })
  const firstFrame = useRef<number | null>(null)
  useFrame(({ gl }) => {
    record.backend = backendOf(asRenderer(gl))
    control.markChanged()
    if (loaded() === null) return
    firstFrame.current ??= performance.now()
    const elapsed = performance.now() - firstFrame.current
    const bakes = record.events.filter((event) => event.k === 'bake').length
    if ((elapsed > HEAVY_MEASURE_MS && bakes >= HEAVY_MIN_BAKES) || elapsed > HEAVY_LONGEST_MS) record.done = true
  })
  return <primitive object={sphere} />
}
