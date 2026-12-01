// External video probe state — the counters, the active video source and the
// solid textures shared by the fixture's cards, passes and window hook.
import { createGpuDataTexture, type GpuRenderer } from '@petepetrash/munari/gpu'
import { CROP_DEFAULT, type VideoCropUniforms } from './externalVideoManifests'

export const params = new URLSearchParams(window.location.search)
export const filmUrl = params.get('film') ?? ''
export const altFilmUrl = params.get('altFilm') ?? filmUrl

export interface ProbeCounters {
  videoCopyCalls: number
  domCopyCalls: number
  externalImportCalls: number
  reflectionPassSubmits: number
  reflectionImportCalls: number
}

export const counters: ProbeCounters = {
  videoCopyCalls: 0,
  domCopyCalls: 0,
  externalImportCalls: 0,
  reflectionPassSubmits: 0,
  reflectionImportCalls: 0,
}

export interface ProbeState {
  renderer: GpuRenderer | null
  crop: VideoCropUniforms
  activeSource: 'A' | 'B' | 'null' | 'unready'
  forceFlipY: boolean
  rightMode: 'coexist' | 'reflection'
  videoA: HTMLVideoElement | null
  videoB: HTMLVideoElement | null
  unreadyVideo: HTMLVideoElement | null
  copyTex: GPUTexture | null
  copyView: GPUTextureView | null
  atlasTex: GPUTexture | null
  atlasView: GPUTextureView | null
  atlasPipe: GPURenderPipeline | null
  atlasSampler: GPUSampler | null
}

export const probeState: ProbeState = {
  renderer: null,
  crop: CROP_DEFAULT,
  activeSource: 'A',
  forceFlipY: false,
  rightMode: 'coexist',
  videoA: null,
  videoB: null,
  unreadyVideo: null,
  copyTex: null,
  copyView: null,
  atlasTex: null,
  atlasView: null,
  atlasPipe: null,
  atlasSampler: null,
}

export function createSolidTexture(r: number, g: number, b: number, a = 255) {
  const tex = createGpuDataTexture('rgba8unorm')
  tex.update(2, 2, new Uint8Array([r, g, b, a, r, g, b, a, r, g, b, a, r, g, b, a]))
  return tex
}

export const orangePosterTex = createSolidTexture(232, 93, 4)
export const tealPosterTex = createSolidTexture(14, 165, 233)
export const greenCoexistTex = createSolidTexture(16, 185, 129)
export const instrumentedDevices = new WeakSet<GPUDevice>()

export function instrumentDevice(device: GPUDevice) {
  if (instrumentedDevices.has(device)) return
  instrumentedDevices.add(device)

  const origCopy = device.queue.copyExternalImageToTexture.bind(device.queue)
  device.queue.copyExternalImageToTexture = (source, destination, copySize) => {
    if (source.source instanceof HTMLVideoElement) counters.videoCopyCalls += 1
    else counters.domCopyCalls += 1
    const extent: GPUExtent3D = Array.isArray(copySize)
      ? copySize
      : Symbol.iterator in copySize
        ? [...copySize]
        : copySize
    origCopy(source, destination, extent)
  }

  const origImport = device.importExternalTexture.bind(device)
  device.importExternalTexture = (desc) => {
    counters.externalImportCalls += 1
    return origImport(desc)
  }
}

export function getCurrentVideo(): HTMLVideoElement | null {
  if (probeState.activeSource === 'A') return probeState.videoA
  if (probeState.activeSource === 'B') return probeState.videoB
  if (probeState.activeSource === 'unready') return probeState.unreadyVideo
  return null
}
