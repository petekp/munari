import * as THREE from 'three'
import { MeshStandardNodeMaterial, WebGPURenderer } from 'three/webgpu'
import { createSurfaceCompiler } from './surfaceCompile'
import { plane, sceneWith } from './surfaceCompileTestDoubles'

const FRAME_MS = 16
const BUILD_MS = 8

export const clock = { now: 0 }

export class Finish extends MeshStandardNodeMaterial {
  shader = ''
  override customProgramCacheKey() {
    return this.shader
  }
  override copy(source: Finish) {
    super.copy(source)
    this.shader = source.shader
    return this
  }
}

export function canvasOf(count: number) {
  clock.now = 0
  const running: (() => void)[] = []
  const started: (THREE.Texture | null)[] = []
  const builds: { readonly shader: string; readonly view: THREE.Scene }[] = []
  const builtThrough: THREE.Camera[] = []
  const renderer: WebGPURenderer = Object.assign(Object.create(WebGPURenderer.prototype), {
    shadowMap: { enabled: false },
    toneMapping: THREE.NoToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
    compileAsync: (standIn: THREE.Mesh, seenBy: THREE.Camera, view: THREE.Scene) => {
      if (!standIn.layers.test(seenBy.layers)) return Promise.resolve()
      clock.now += BUILD_MS
      started.push(view.environment)
      builds.push({ shader: [standIn.material].flat().map((material) => material.customProgramCacheKey()).join(), view })
      builtThrough.push(seenBy)
      standIn.onBeforeRender(Object.create(WebGPURenderer.prototype), new THREE.Scene(), new THREE.PerspectiveCamera(), new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), new THREE.Group())
      return new Promise<void>((resolve) => running.push(resolve))
    },
  })
  let drawsAsked = 0
  const compiler = createSurfaceCompiler(renderer, () => {
    drawsAsked++
  })
  const camera = new THREE.PerspectiveCamera()
  const finishOf = (index: number, version: number) => {
    const finish = new Finish()
    finish.shader = `${index} ${version}`
    return finish
  }
  const cards = Array.from({ length: count }, (_, index) => plane(finishOf(index, 0)))
  const scene = sceneWith(new THREE.Texture(), ...cards)
  let version = 0
  const draw = (drawn = scene, through: THREE.Camera = camera) => {
    const startedBefore = started.length
    clock.now += FRAME_MS
    drawsAsked = 0
    const own = new Map(cards.map((card) => [card, card.material]))
    const restore = compiler.hold(drawn, through)
    const environment = drawn.environment
    const showsNew = cards.map((card) => card.material === own.get(card))
    const shown = cards.map((card) => (card.material.visible ? card.material.customProgramCacheKey() : 'nothing'))
    restore()
    compiler.frameEnded()
    return { environment, showsNew, shown, asksForDraw: drawsAsked > 0, starts: started.slice(startedBefore) }
  }
  const finishBuilds = async (count = running.length) => {
    for (const resolve of running.splice(0, count)) resolve()
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const finishAllButNewest = () => finishBuilds(running.length - 1)
  const drawUntilIdle = async () => {
    const draws: ReturnType<typeof draw>[] = []
    do {
      draws.push(draw())
      await finishBuilds()
    } while (drawsAsked > 0 && draws.length < 60)
    draws.push(draw())
    return draws
  }
  const setFinishes = (to: number, changed = cards) => {
    for (const card of changed) card.material = finishOf(cards.indexOf(card), to)
    version = to
  }
  const changeFinishes = () => setFinishes(version + 1)
  const wait = (ms: number) => {
    clock.now += ms
  }
  const hasAskedForDraw = () => drawsAsked > 0
  return { compiler, hasAskedForDraw, finishAllButNewest, finishOf, builds, wait, builtThrough, setFinishes, cards, scene, draw, finishBuilds, drawUntilIdle, changeFinishes }
}
