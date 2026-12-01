// Chrome M2 verification fixture for `@petepetrash/munari/gpu` external video
// bindings — tests playing video without app video copies, orientation/crop/color
// parity vs `copyExternalImageToTexture`, source changes, unavailable frames,
// poster fallbacks, binding-kind cache separation, and a caller reflection pass.
import { createRoot } from 'react-dom/client'
import { useEffect, useMemo, useState } from 'react'
import {
  Surface,
  SurfaceCanvas,
  createDynamicManifestDriver,
  requestGpuFrame,
  type SurfaceFrameContext,
} from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'
import {
  CROP_DEFAULT,
  atlasReaderManifest,
  blendedPosterVideoManifest,
  copyVideoManifest,
  externalVideoManifest,
  posterFallbackManifest,
  type BlendUniforms,
  type VideoCropUniforms,
} from './externalVideoManifests'
import { makeVideoElement } from './externalVideoPasses'
import {
  altFilmUrl,
  filmUrl,
  getCurrentVideo,
  greenCoexistTex,
  instrumentDevice,
  orangePosterTex,
  probeState,
  tealPosterTex,
} from './externalVideoState'
import { installProbeHook } from './externalVideoWindowHook'

function ProbeApp() {
  const [rightMode, setRightMode] = useState<'coexist' | 'reflection'>('coexist')

  useEffect(() => {
    const vA = makeVideoElement(filmUrl)
    const vB = makeVideoElement(altFilmUrl)
    const vUnready = document.createElement('video')
    probeState.videoA = vA
    probeState.videoB = vB
    probeState.unreadyVideo = vUnready

    const onFrame = () => requestGpuFrame('ext-video')
    vA.addEventListener('timeupdate', onFrame)
    vB.addEventListener('timeupdate', onFrame)

    installProbeHook(vA, vB, setRightMode)

    return () => {
      vA.removeEventListener('timeupdate', onFrame)
      vB.removeEventListener('timeupdate', onFrame)
      vA.pause()
      vB.pause()
    }
  }, [])

  const extDriver = useMemo(() => {
    const posterDriver = createDynamicManifestDriver(posterFallbackManifest, [
      { textureBinding: 3, samplerBinding: 4, getView: orangePosterTex.getView },
    ])
    return createDynamicManifestDriver(
      externalVideoManifest,
      [{ kind: 'external-texture', textureBinding: 5, samplerBinding: 4, getSource: getCurrentVideo }],
      { fallback: posterDriver },
    )
  }, [])

  const copyDriver = useMemo(
    () =>
      createDynamicManifestDriver(copyVideoManifest, [
        { textureBinding: 5, samplerBinding: 4, getView: () => probeState.copyView },
      ]),
    [],
  )

  const noFallbackDriver = useMemo(
    () =>
      createDynamicManifestDriver(blendedPosterVideoManifest, [
        { textureBinding: 3, samplerBinding: 4, getView: tealPosterTex.getView },
        { kind: 'external-texture', textureBinding: 5, getSource: getCurrentVideo },
      ]),
    [],
  )

  const coexistDriver = useMemo(
    () =>
      createDynamicManifestDriver(copyVideoManifest, [
        { textureBinding: 5, samplerBinding: 4, getView: greenCoexistTex.getView },
      ]),
    [],
  )

  const atlasDriver = useMemo(
    () =>
      createDynamicManifestDriver(atlasReaderManifest, [
        { textureBinding: 1, samplerBinding: 2, getView: () => probeState.atlasView },
      ]),
    [],
  )

  const drawExt = (ctx: SurfaceFrameContext<VideoCropUniforms>) => {
    const c = probeState.crop
    ctx.setUniforms(
      probeState.forceFlipY ? { uMin: c.uMin, vMin: c.vMax, uMax: c.uMax, vMax: c.vMin } : c,
    )
    return probeState.activeSource === 'A' && Boolean(probeState.videoA && !probeState.videoA.paused)
  }

  const drawCopy = (ctx: SurfaceFrameContext<VideoCropUniforms>) => {
    ctx.setUniforms(probeState.crop)
    return false
  }

  const drawBlended = (ctx: SurfaceFrameContext<BlendUniforms>) => {
    const v = getCurrentVideo()
    const playing = Boolean(v && !v.paused && v.readyState >= 2)
    // Hold videoOpacity at 1 unconditionally so the poster shows on BLEND_BOX only if the 2x2 VideoFrame fallback samples alpha === 0.
    ctx.setUniforms({ videoOpacity: 1, posterOpacity: 1 })
    return playing
  }

  return (
    <div style={{ width: 800, height: 460, background: '#111', position: 'relative' }}>
      <SurfaceCanvas
        id="ext-video"
        frameloop="always"
        softwareRendering="page"
        lighting="none"
        style={{ position: 'absolute', inset: 0 }}
        onReady={(renderer) => {
          instrumentDevice(renderer.device)
          probeState.renderer = renderer
        }}
        onRendererLost={() => {
          probeState.renderer = null
        }}
      >
        <div style={{ position: 'absolute', left: 24, top: 24, width: 320, height: 180 }}>
          <Surface<VideoCropUniforms>
            canvasId="ext-video"
            inScene
            size={[320, 180]}
            materialFactory={extDriver.factory}
            onFrame={drawExt}
          >
            <div style={{ width: 320, height: 180, background: '#111' }} />
          </Surface>
        </div>

        <div style={{ position: 'absolute', left: 368, top: 24, width: 320, height: 180 }}>
          <Surface<VideoCropUniforms>
            canvasId="ext-video"
            inScene
            size={[320, 180]}
            materialFactory={copyDriver.factory}
            onFrame={drawCopy}
          >
            <div style={{ width: 320, height: 180, background: '#111' }} />
          </Surface>
        </div>

        <div style={{ position: 'absolute', left: 24, top: 228, width: 320, height: 180 }}>
          <Surface<BlendUniforms>
            canvasId="ext-video"
            inScene
            size={[320, 180]}
            materialFactory={noFallbackDriver.factory}
            onFrame={drawBlended}
          >
            <div style={{ width: 320, height: 180, background: '#111' }} />
          </Surface>
        </div>

        <div style={{ position: 'absolute', left: 368, top: 228, width: 320, height: 180 }}>
          {rightMode === 'coexist' ? (
            <Surface<VideoCropUniforms>
              key="coexist"
              canvasId="ext-video"
              inScene
              size={[320, 180]}
              materialFactory={coexistDriver.factory}
              onFrame={(ctx) => {
                ctx.setUniforms(CROP_DEFAULT)
                return false
              }}
            >
              <div style={{ width: 320, height: 180, background: '#111' }} />
            </Surface>
          ) : (
            <Surface
              key="reflection"
              canvasId="ext-video"
              inScene
              size={[320, 180]}
              materialFactory={atlasDriver.factory}
            >
              <div style={{ width: 320, height: 180, background: '#111' }} />
            </Surface>
          )}
        </div>
      </SurfaceCanvas>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<ProbeApp />)
