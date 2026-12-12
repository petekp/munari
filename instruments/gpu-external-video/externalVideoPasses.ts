// External video probe media work — video element setup, the copied reference
// frame, and the separately scheduled reflection pass the caller owns.
import { importExternalVideoTexture, requestGpuFrame } from '@petepetrash/munari/gpu'
import { GPU_TEXTURE_USAGE_COPY_DST, GPU_TEXTURE_USAGE_RENDER_ATTACHMENT, GPU_TEXTURE_USAGE_TEXTURE_BINDING } from '../../packages/react/src/gpu/gpuConstants'
import { ATLAS_DOWNSAMPLE_WGSL } from './externalVideoManifests'
import { counters, getCurrentVideo, probeState } from './externalVideoState'

export function makeVideoElement(src: string): HTMLVideoElement {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.loop = true
  video.preload = 'auto'
  video.src = src
  return video
}

export async function waitForVideoReady(video: HTMLVideoElement, seekTime?: number): Promise<void> {
  if (video.readyState < 2) {
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        video.removeEventListener('loadeddata', done)
        video.removeEventListener('error', fail)
        resolve()
      }
      const fail = () => reject(new Error(`video load failed for ${video.src}`))
      video.addEventListener('loadeddata', done, { once: true })
      video.addEventListener('error', fail, { once: true })
    })
  }
  if (seekTime !== undefined) {
    video.pause()
    if (Math.abs(video.currentTime - seekTime) > 0.01) {
      await new Promise<void>((resolve) => {
        const onSeeked = () => {
          video.removeEventListener('seeked', onSeeked)
          resolve()
        }
        video.addEventListener('seeked', onSeeked, { once: true })
        video.currentTime = seekTime
      })
    }
  }
}

export function syncCopyReferenceTexture() {
  const renderer = probeState.renderer
  const source = getCurrentVideo()
  if (!renderer || !source || source.readyState < 2 || source.videoWidth <= 0 || source.videoHeight <= 0) return
  if (
    !probeState.copyTex ||
    probeState.copyTex.width !== source.videoWidth ||
    probeState.copyTex.height !== source.videoHeight
  ) {
    probeState.copyTex?.destroy()
    probeState.copyTex = renderer.device.createTexture({
      size: [source.videoWidth, source.videoHeight],
      format: 'rgba8unorm',
      usage: GPU_TEXTURE_USAGE_COPY_DST | GPU_TEXTURE_USAGE_TEXTURE_BINDING | GPU_TEXTURE_USAGE_RENDER_ATTACHMENT,
    })
    probeState.copyView = probeState.copyTex.createView()
  }
  renderer.device.queue.copyExternalImageToTexture(
    { source },
    { texture: probeState.copyTex },
    [source.videoWidth, source.videoHeight],
  )
}

export async function runScheduledReflectionPass(): Promise<boolean> {
  const renderer = probeState.renderer
  const source = getCurrentVideo()
  if (!renderer || !source || source.readyState < 2 || source.videoWidth <= 0) return false
  const { device } = renderer
  if (!probeState.atlasTex) {
    probeState.atlasTex = device.createTexture({
      size: [320, 180],
      format: 'rgba8unorm',
      usage: GPU_TEXTURE_USAGE_COPY_DST | GPU_TEXTURE_USAGE_TEXTURE_BINDING | GPU_TEXTURE_USAGE_RENDER_ATTACHMENT,
    })
    probeState.atlasView = probeState.atlasTex.createView()
    probeState.atlasSampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' })
  }
  if (!probeState.atlasPipe) {
    const module = device.createShaderModule({ code: ATLAS_DOWNSAMPLE_WGSL })
    probeState.atlasPipe = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'vsMain' },
      fragment: { module, entryPoint: 'fsMain', targets: [{ format: 'rgba8unorm' }] },
    })
  }
  return await new Promise<boolean>((resolve) => {
    window.setTimeout(() => {
      const currentRenderer = probeState.renderer
      const currentVideo = getCurrentVideo()
      if (
        !currentRenderer ||
        !currentVideo ||
        currentVideo.readyState < 2 ||
        !probeState.atlasPipe ||
        !probeState.atlasView ||
        !probeState.atlasSampler
      ) {
        resolve(false)
        return
      }
      const ext = importExternalVideoTexture(currentRenderer.device, currentVideo)
      if (!ext) {
        resolve(false)
        return
      }
      counters.reflectionImportCalls += 1
      const bg = currentRenderer.device.createBindGroup({
        layout: probeState.atlasPipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: probeState.atlasSampler },
          { binding: 1, resource: ext },
        ],
      })
      const encoder = currentRenderer.device.createCommandEncoder()
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: probeState.atlasView, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }],
      })
      pass.setPipeline(probeState.atlasPipe)
      pass.setBindGroup(0, bg)
      pass.draw(3)
      pass.end()
      currentRenderer.device.queue.submit([encoder.finish()])
      counters.reflectionPassSubmits += 1
      requestGpuFrame('ext-video')
      resolve(true)
    }, 0)
  })
}
