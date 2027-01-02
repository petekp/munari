import type { ComponentType } from 'react'
import { SurfaceCanvas, useElementCapture, type CaptureHandle } from '@petepetrash/munari'

export function PageWithLens({ MagnifyingBand }: {
  MagnifyingBand: ComponentType<{ capture: CaptureHandle }>
}) {
  const capture = useElementCapture()
  return (
    <div style={{ position: 'relative' }}>
      <article ref={capture.ref} style={{ padding: 24 }}>
        <h2>Native article</h2>
        <p>Select this text normally while the 3D glass band magnifies its pixels.</p>
      </article>
      <SurfaceCanvas
        frameloop="demand"
        pointerMode="surfaces"
        gl={{ alpha: true }}
        onCreated={({ gl }) => gl.setClearAlpha(0)}
        style={{ position: 'absolute', inset: 0 }}
      >
        <MagnifyingBand capture={capture} />
      </SurfaceCanvas>
    </div>
  )
}
