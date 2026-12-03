import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { SurfaceCanvas } from '@petepetrash/munari/gpu'

const at = (left: number, top: number): CSSProperties => ({ position: 'absolute', left, top, width: 120, height: 44 })

function NativeContent() {
  return (
    <>
      <button id="direct" type="button" style={at(184, 24)}>Direct child</button>
      <div style={at(184, 104)}>
        <button id="wrapped" type="button" style={{ width: '100%', height: '100%', display: 'block' }}>Wrapped child</button>
      </div>
      <canvas id="page-canvas" style={at(184, 184)} />
      <div id="transparent" className="canvas-pointer-transparent" style={{ ...at(24, 104), zIndex: 11 }} />
      <button id="explicit-child" type="button" style={{ ...at(344, 24), pointerEvents: 'auto' }}>Explicit child</button>
    </>
  )
}

function ChangingContent({ advance }: { advance: RefObject<(() => void) | null> }) {
  const [stage, setStage] = useState(0)
  useEffect(() => {
    advance.current = () => setStage(current => (current + 1) % 3)
    return () => { advance.current = null }
  }, [advance])

  if (stage === 1) return 'Direct canvas text'
  if (stage === 2) return <button id="inserted-child" type="button" style={at(184, 24)}>Inserted child</button>
  return null
}

export function CanvasPointerFixture({ variant }: { variant: string }) {
  const advance = useRef<(() => void) | null>(null)
  const pointerEvents = variant === 'auto' || variant === 'none' ? variant : undefined
  const dynamic = variant === 'dynamic'
  let content: ReactNode
  switch (variant) {
    case 'standalone':
    case 'auto':
    case 'css-auto':
      break
    case 'empty-array':
      content = []
      break
    case 'empty-fragment':
      content = <></>
      break
    case 'dynamic':
      content = <ChangingContent advance={advance} />
      break
    default:
      content = <NativeContent />
  }

  useEffect(() => {
    const trackClick = (event: MouseEvent) => {
      if (event.target instanceof HTMLElement) {
        document.body.dataset.overlayHit = event.target.id || event.target.tagName
        document.body.dataset.overlayTrusted = String(event.isTrusted)
      }
    }
    document.addEventListener('click', trackClick)
    return () => document.removeEventListener('click', trackClick)
  }, [])

  return (
    <>
      <div id="page-background" style={{ position: 'fixed', inset: 0 }} />
      <button id="sibling" type="button" style={at(24, 24)}>Page sibling</button>
      <button id="foreground" type="button" style={{ ...at(24, 184), zIndex: 2 }}>Foreground</button>
      <button data-advance-overlay type="button" style={{ ...at(24, 264), zIndex: 2 }} onClick={() => advance.current?.()}>
        Change content
      </button>
      <style>{`
        @layer fixture { .canvas-pointer-transparent { pointer-events: none; } }
        .canvas-pointer-disabled { pointer-events: none; }
        .canvas-pointer-css-auto > div { pointer-events: auto; }
      `}</style>
      <div className={`canvas-pointer-${variant === 'inherited-none' ? 'disabled' : variant}`}>
        <SurfaceCanvas
          id="canvas-pointer"
          pointerMode={variant === 'scene' ? 'scene' : 'surfaces'}
          softwareRendering="allow"
          style={{ position: 'fixed', inset: 0, zIndex: 1, pointerEvents, padding: dynamic ? '72px 40px' : undefined }}
          onReady={() => { document.body.dataset.overlayReady = 'true' }}
        >
          {content}
        </SurfaceCanvas>
      </div>
    </>
  )
}
