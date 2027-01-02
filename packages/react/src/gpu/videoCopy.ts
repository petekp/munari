// Video copy for `video-copy` slots — an `rgba8unorm` texture that holds the
// newest frame of an `HTMLVideoElement` or `VideoFrame`, copied with
// `copyExternalImageToTexture` in the draw task that binds it.
//
// The law: copy only when the video has a new frame, and never leave the slot
// without a picture it once had. A `VideoFrame` never changes, so its identity
// names its picture. An `HTMLVideoElement` names it by `presentedFrames` from
// `requestVideoFrameCallback`, read before the copy: a frame decoded after the
// last callback is copied early and copied again when its callback arrives, so
// the copy is never older than the newest frame the video reported. Without
// `requestVideoFrameCallback` nothing says when the frame changed, so every
// draw copies. An unready source or a failed copy keeps the last picture, the
// rule `Surface` follows for a replaced source.
//
// Each extra read through `texture_external` cost 0.77 to 0.83 ms at 1920×1080,
// against 0.060 to 0.063 ms through an `rgba8unorm` copy, because the external
// path converts from the decoder's format on every read (M2 hardware Chrome 159,
// 2026-12-01, `instruments/gpu-video-import-cadence`, `decisions.md #85`).
// The copy matches `importExternalTexture`'s colors and orientation: same
// `colorSpace`, no flip, values not premultiplied.
//
// Ownership: `@petepetrash/munari/gpu` (`videoDrawCoordinator.ts` consumes this module).

import type { ExternalVideoSource } from './externalTexture'
import { isImportableExternalSource, warnVideoFailure } from './slotBinding'
import { GPU_TEXTURE_USAGE_COPY_DST, GPU_TEXTURE_USAGE_RENDER_ATTACHMENT, GPU_TEXTURE_USAGE_TEXTURE_BINDING } from './gpuConstants'
import { retireGpuResource } from './gpuRetire'

export function videoSize(source: ExternalVideoSource): readonly [number, number] {
  return 'videoWidth' in source ? [source.videoWidth, source.videoHeight] : [source.displayWidth, source.displayHeight]
}

export interface VideoCopy {
  /** The copy of the source's newest frame; the last picture copied while the source cannot be copied; or null before any copy. */
  readonly view: (source: ExternalVideoSource) => GPUTextureView | null
  readonly release: () => void
}

export function createVideoCopy(device: GPUDevice, colorSpace: PredefinedColorSpace | undefined): VideoCopy {
  let texture: GPUTexture | null = null
  let view: GPUTextureView | null = null
  let copiedSource: ExternalVideoSource | null = null
  let copiedFrame: number | null = null
  let watched: HTMLVideoElement | null = null
  let watchHandle = 0
  let presentedFrames = 0

  const unwatch = () => {
    watched?.cancelVideoFrameCallback(watchHandle)
    watched = null
  }

  const watch = (video: HTMLVideoElement) => {
    if (watched === video) return
    unwatch()
    watched = video
    presentedFrames = 0
    const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
      presentedFrames = metadata.presentedFrames
      watchHandle = video.requestVideoFrameCallback(onFrame)
    }
    watchHandle = video.requestVideoFrameCallback(onFrame)
  }

  const frameOf = (source: ExternalVideoSource): number | null => {
    if (!('videoWidth' in source)) {
      unwatch()
      return 0
    }
    if (!('requestVideoFrameCallback' in source)) return null
    watch(source)
    return presentedFrames
  }

  return {
    view(source) {
      const frame = frameOf(source)
      const isNewFrame = source !== copiedSource || frame === null || frame !== copiedFrame
      if (!isNewFrame) return view
      if (!isImportableExternalSource(source)) return view
      const [width, height] = videoSize(source)
      const target =
        texture && texture.width === width && texture.height === height
          ? texture
          : device.createTexture({
              size: [width, height],
              format: 'rgba8unorm',
              usage: GPU_TEXTURE_USAGE_TEXTURE_BINDING | GPU_TEXTURE_USAGE_COPY_DST | GPU_TEXTURE_USAGE_RENDER_ATTACHMENT,
            })
      try {
        device.queue.copyExternalImageToTexture(
          { source },
          { texture: target, colorSpace: colorSpace ?? 'srgb', premultipliedAlpha: false },
          [width, height],
        )
      } catch (err) {
        if (target !== texture) retireGpuResource(device, target)
        warnVideoFailure(
          source,
          'copyExternalImageToTexture',
          err instanceof Error ? err.name : 'UnknownError',
          err instanceof Error ? err.message : String(err),
        )
        return view
      }
      if (target !== texture) {
        retireGpuResource(device, texture)
        texture = target
        view = target.createView()
      }
      copiedSource = source
      copiedFrame = frame
      return view
    },
    release() {
      unwatch()
      retireGpuResource(device, texture)
      texture = null
      view = null
      copiedSource = null
      copiedFrame = null
    },
  }
}
