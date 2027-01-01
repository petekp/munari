// Finish corners fixture — one root Surface wearing a finish on a rounded,
// solid green card, so each corner's arc shows the card against the white
// page ground and nothing else. The two shadow bodies give the card a CSS
// shadow, whose ink also lies inside the card's box, outside each arc.
//
//   body   lit | unlit | capture   the finish's text mode, or no body color
//          shadow-finish           the lit body, with a shadow
//          shadow-geometry         no finish, with a shadow, drawn on geometry
//                                  the page supplies

import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { Surface, SurfaceCanvas, type SurfaceFinish } from '@petepetrash/munari'

const params = new URLSearchParams(location.search)
const body = params.get('body') ?? 'lit'
const GREEN = '#2e7d32'
const SHADOW = '0 8px 20px rgba(0, 0, 0, 0.45)'
function finishFor(name: string): SurfaceFinish | undefined {
  if (name === 'shadow-geometry') return undefined
  if (name === 'lit' || name === 'shadow-finish') return { color: GREEN, text: 'lit' }
  if (name === 'unlit') return { color: GREEN, text: 'unlit' }
  if (name === 'capture') return {}
  throw new Error(`Unknown body ${name}`)
}
const finish = finishFor(body)
const boxShadow = body.startsWith('shadow-') ? SHADOW : undefined
const geometry = body === 'shadow-geometry' ? <planeGeometry args={[1, 1, 12, 8]} /> : undefined

const presentations: string[] = []
const fixture = { presentations, request(_inScene: boolean) {} }
Object.assign(window, { finishCorners: fixture })

function Fixture() {
  const [inScene, request] = useState(false)
  fixture.request = request
  return (
    <>
      <div style={{ padding: 40 }}>
        <Surface.Root canvasId="finish-corners" inScene={inScene} finish={finish} onPresentationChange={presentation => presentations.push(String(presentation))}>
          <Surface.HTML>
            <div id="card" style={{ width: 240, height: 160, borderRadius: 16, background: GREEN, boxShadow, color: '#fff', font: '15px sans-serif', padding: 24, boxSizing: 'border-box' }}>Corner</div>
          </Surface.HTML>
          <Surface.Mesh geometry={geometry} />
        </Surface.Root>
      </div>
      <SurfaceCanvas id="finish-corners" camera={{ fov: 75 }} softwareRendering="allow" style={{ position: 'fixed', inset: 0 }} />
    </>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The finish corners fixture needs a #root element')
document.body.style.cssText = 'margin: 0; background: #fff'
createRoot(container).render(<Fixture />)
