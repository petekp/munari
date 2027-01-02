// Glass control passes — one draw-time reader keeps the rail and the moving lens in sync.
import type { ReactNode } from 'react'
import { Surface, SurfaceCanvas, requestGpuFrame, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { backing, liquidLens, optics, panel, width, height } from './glassControlMaterial'
import { Response, type Kind } from './glassControlMotion'
const rect = { width, height }
export function controlView(id: string, kind: Kind, start: number) {
  const model = new Response(kind, start)
  let latest = 0,
    previous = 0,
    stamp = -Infinity
  const read = (nowMs: number) => {
    const pose = model.sample(nowMs)
    if (nowMs !== stamp) {
      previous = latest
      stamp = nowMs
    }
    latest = pose.alpha
    return { pose, previous }
  }
  return { id, model, read, invalidate: () => requestGpuFrame(id) }
}

export function ControlPasses({
  kind,
  view,
  labels,
  status,
}: {
  kind: Kind
  view: ReturnType<typeof controlView>
  labels: readonly ReactNode[]
  status: (index: number, s: SurfaceStatus) => void
}) {
  const dimensions = kind === 'switch' ? [63, 28] : kind === 'slider' ? [296, 6] : [300, 32]
  const color = kind === 'switch' ? '#5a5a5e' : kind === 'slider' ? '#333334' : '#313136'
  return (
    <SurfaceCanvas id={view.id} overscan={-1} frameloop="demand" style={{ ...rect, position: 'relative' }}>
      <Surface
        inScene
        size={[width, height]}
        pointerEvents="none"
        resolution={3}
        material={backing}
        onStatusChange={(s) => status(0, s)}
        onFrame={(ctx) => {
          const { pose } = ctx.sample(view.read)
          ctx.setUniforms(panel(pose, kind))
          return pose.active
        }}
      >
        <div style={{ ...rect, background: '#1c1c1e', display: 'grid', placeItems: 'center' }}>
          <div style={{ width: dimensions[0], height: dimensions[1], background: color, borderRadius: 75 }} />
        </div>
      </Surface>
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
        <Surface
          inScene
          size={[width, height]}
          renderOrder={1}
          pointerEvents="none"
          resolution={3}
          material={liquidLens}
          onStatusChange={(s) => status(1, s)}
          onFrame={(ctx) => {
            const { pose, previous } = ctx.sample(view.read)
            ctx.setUniforms(optics(pose, kind, previous))
            return pose.active
          }}
        >
          <div
            style={{
              ...rect,
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              background: '#000',
              color: 'white',
              font: '475 13px -apple-system, BlinkMacSystemFont, system-ui, sans-serif',
              letterSpacing: '-.08px',
              WebkitFontSmoothing: 'antialiased',
            }}
          >
            {kind === 'segments' &&
              labels.map((x, i) => (
                <div key={i} style={{ width: 100, lineHeight: '24px', textAlign: 'center' }}>
                  {x}
                </div>
              ))}
          </div>
        </Surface>
      </div>
    </SurfaceCanvas>
  )
}
