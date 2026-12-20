// Environment bake, live-gpu mode — the GPU share a live useBakedEnvironment
// takes with a scene source whose material costs GPU time, on WebGPU or
// (variant=webgl) the WebGL 2 fallback. First it times three's own bake
// of that scene, `PMREMGenerator.fromScene` at the bake's face size, with
// the GPU's timer, read here with the platform's own queries rather than
// the library's timer; a live bake draws the same `fromScene`, so it does
// at least that work. Then it bakes live at 60 a second with markChanged
// every frame of an always canvas, and records each bake's start. Once
// the live bakes stop, it times three's bake again, so a stretch where
// the GPU ran slow cannot set the count alone: on SwiftShader, calibrating
// before the live bakes alone came to 1.17-1.21 times the library's pacing
// interval in 3 of 60 readings (2026-12-20). On WebGL 2 only
// one timer query runs at a time, so it cannot time a bake the library is
// timing.
//
// Ownership: this component records; liveBakeVerdicts.mjs judges.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { MeshBasicNodeMaterial, PMREMGenerator, WebGPURenderer } from 'three/webgpu'
import { Fn, Loop, float, positionWorld, sin, vec3 } from 'three/tsl'
import { useBakedEnvironment } from '@petepetrash/munari/advanced'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_COPY_SRC, GPU_BUFFER_USAGE_MAP_READ, GPU_BUFFER_USAGE_QUERY_RESOLVE, GPU_MAP_MODE_READ } from '../../packages/react/src/gpu/gpuConstants'
import { asRenderer, backendOf, fail, mirrorSphere, type EnvironmentBakeRecord } from './environmentBakeHarness'

// Steps of a sine loop per pixel. three's bake of the room then took
// 16.9-18.1 ms of GPU time at the fastest of 3 on m2's Metal, over the
// live-gpu verdict's 10 ms floor, and 3.40-3.47 s on SwiftShader in an amd64
// container with 4 CPUs (2026-12-19).
const HEAVY_WORK_STEPS = 4000
const HEAVY_FACE_SIZE = 256
// The window, and the most it may take on SwiftShader, where three bakes at a third of the GPU take seconds.
const HEAVY_MEASURE_MS = 3000
const HEAVY_MIN_BAKES = 3
// The longest the live bakes run. At a third of the GPU, 3 live bakes take
// about 7 bake costs, so this holds a bake up to about 14 s, past the 12 s
// that run.mjs's 180 s for a mode holds with both calibrations.
const HEAVY_LONGEST_MS = 100_000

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

// Bakes timed before the live bakes start and again after they stop; the verdict takes the fastest of all.
const HEAVY_CALIBRATION_BAKES = 3
type LiveGpuPhase = 'before' | 'live' | 'after'
// A scene source's default near and far (environmentSource.ts checkSceneClip).
const BAKE_NEAR = 0.1
const BAKE_FAR = 100

export function LiveGpu({ record, loaded }: { record: EnvironmentBakeRecord; loaded: () => number | null }) {
  const room = useMemo(gpuHeavyRoom, [])
  const gl = useThree((state) => state.gl)
  const calibration = useRef<{ timed: TimedRender | null; waiting: boolean; samples: number } | null>(null)
  const [phase, setPhase] = useState<LiveGpuPhase>('before')
  const measured = useCallback(() => {
    if (calibration.current) calibration.current.samples = 0
    setPhase('after')
  }, [])
  const bake = useMemo<{ generator: PMREMGenerator | null; atlas: THREE.RenderTarget | null }>(() => ({ generator: null, atlas: null }), [])
  useEffect(() => () => {
    bake.atlas?.dispose()
    bake.generator?.dispose()
  }, [bake])
  useFrame(() => {
    if (phase === 'live' || record.done) return
    const renderer = asRenderer(gl)
    const threeBake = () => {
      bake.generator ??= new PMREMGenerator(renderer)
      bake.atlas = bake.generator.fromScene(room, 0, BAKE_NEAR, BAKE_FAR, { size: HEAVY_FACE_SIZE, renderTarget: bake.atlas })
    }
    calibration.current ??= { timed: timeGpuWork(renderer, threeBake), waiting: false, samples: 0 }
    const state = calibration.current
    if (!state.timed) return fail(record, new Error('the renderer has no GPU timer to calibrate with'))
    const calibrationDone = state.samples >= HEAVY_CALIBRATION_BAKES
    if (state.waiting || calibrationDone) return
    state.waiting = true
    state.timed().then((sample) => {
      state.waiting = false
      if (sample !== null) {
        state.samples += 1
        record.events.push({ k: 'calibration', phase, ...sample })
      }
      if (state.samples < HEAVY_CALIBRATION_BAKES) return
      if (phase === 'before') setPhase('live')
      else record.done = true
    }, (error) => fail(record, error))
  })
  return phase === 'live' ? <LiveGpuBakes record={record} loaded={loaded} room={room} onMeasured={measured} /> : null
}

function LiveGpuBakes({ record, loaded, room, onMeasured }: { record: EnvironmentBakeRecord; loaded: () => number | null; room: THREE.Scene; onMeasured: () => void }) {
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
    const enoughBakes = elapsed > HEAVY_MEASURE_MS && bakes >= HEAVY_MIN_BAKES
    if (enoughBakes || elapsed > HEAVY_LONGEST_MS) onMeasured()
  })
  return <primitive object={sphere} />
}
