import { useEffect, useMemo, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  captureEngine,
  createDynamicManifestDriver,
  requestGpuFrame,
  Surface,
  SurfaceCanvas,
  unlitSurfaceManifest,
} from '@petepetrash/munari/gpu'
import type { MaterialManifest } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'
import { measureTrip } from './measureTrip'

enableSnapdomCapture()
const id = 'phone-video-effects'
const count = 8
const params = new URLSearchParams(location.search)
const kind = params.get('slot') === 'copy' ? 'video-copy' : 'external-texture'
const frozenControl = params.has('freeze')
const sampleVideo =
  kind === 'external-texture'
    ? 'textureSampleBaseClampToEdge(source, mediaSampler, uv)'
    : 'textureSampleLevel(source, mediaSampler, uv, 0.0)'
const manifest: MaterialManifest<{ row: number }> = {
  ...unlitSurfaceManifest,
  name: 'phone-amber-video',
  customUniforms: {
    byteSize: 16,
    initial: { row: 0 },
    pack(value, view, offset) {
      view.setUint32(offset, value.row, true)
    },
  },
  wgsl: `
struct Frame { mvp:mat4x4f, world:mat4x4f, size:vec2f, viewport:vec2f, radii:vec4f };
struct Vertex { @builtin(position) pos:vec4f, @location(0) uv:vec2f };
@group(0) @binding(0) var<uniform> frame:Frame;
@group(1) @binding(0) var<uniform> row:u32;
@group(1) @binding(1) var mediaSampler:sampler;
@group(1) @binding(2) var source:${kind === 'external-texture' ? 'texture_external' : 'texture_2d<f32>'};
@vertex fn vsMain(@location(0) p:vec3f, @location(1) uv:vec2f) -> Vertex {
  return Vertex(frame.mvp * vec4f(p,1.0), vec2f(uv.x,1.0-uv.y));
}
@fragment fn fsMain(v:Vertex)->@location(0) vec4f {
  let uv = v.uv;
  let pixel = ${sampleVideo};
  if (uv.y < 0.18) { return vec4f(pixel.rgb,1.0); }
  if (uv.y > 0.80) {
    let bit = u32(clamp(floor(uv.x * 4.0),0.0,3.0));
    return select(vec4f(0.0,1.0,1.0,1.0),vec4f(1.0,0.0,1.0,1.0),((row >> bit) & 1u) == 1u);
  }
  let luma=dot(pixel.rgb,vec3f(0.299,0.587,0.114));
  return vec4f(luma,luma*0.62,luma*0.16,1.0);
}`,
}

const fixedFrame = frozenControl ? document.createElement('video') : null
if (fixedFrame) {
  fixedFrame.muted = true
  fixedFrame.playsInline = true
  fixedFrame.preload = 'auto'
  fixedFrame.src = './coded.mp4'
}

const probe = measureTrip({ count, kind, frozenControl, engine: captureEngine().name })

function Card({ row }: { row: number }) {
  const source = useRef<HTMLVideoElement>(null)
  const driver = useMemo(
    () =>
      createDynamicManifestDriver(manifest, [
        {
          kind,
          textureBinding: 2,
          samplerBinding: 1,
          getSource: () => fixedFrame ?? source.current,
        },
      ]),
    [],
  )
  useEffect(() => {
    const video = source.current
    if (!video?.requestVideoFrameCallback) return
    let pending = 0
    const next: VideoFrameRequestCallback = (_at, metadata) => {
      probe.sourceFrames[row] = metadata.presentedFrames
      requestGpuFrame(id)
      pending = video.requestVideoFrameCallback(next)
    }
    pending = video.requestVideoFrameCallback(next)
    return () => video.cancelVideoFrameCallback(pending)
  }, [row])
  return (
    <article>
      <h2>Card {row + 1}</h2>
      <div className="pair">
        <video
          ref={source}
          src="./coded.mp4"
          width={320}
          height={180}
          muted
          autoPlay
          playsInline
          loop
          aria-label={`Original video ${row + 1}`}
        />
        <div className="effect">
          <Surface<{ row: number }>
            canvasId={id}
            inScene
            refresh="manual"
            pointerEvents="none"
            materialFactory={driver.factory}
            onFrame={(ctx) => {
              ctx.setUniforms({ row: row + 1 })
              return false
            }}
            onStatusChange={(status) => {
              probe.statuses[row] = status
            }}
          >
            <div className="target" />
          </Surface>
        </div>
      </div>
    </article>
  )
}

const root = document.getElementById('root')
if (!root) throw Error('Missing phone test root')
createRoot(root).render(
  <SurfaceCanvas
    id={id}
    lighting="none"
    style={{ height: '100%' }}
    onReady={probe.onReady}
    onRendererLost={probe.onLoss}
  >
    <main id="list">
      {Array.from({ length: count }, (_, row) => (
        <Card key={row} row={row} />
      ))}
    </main>
  </SurfaceCanvas>,
)
