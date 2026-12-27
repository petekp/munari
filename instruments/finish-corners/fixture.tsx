// Finish corners fixture — one root Surface wearing a finish on a rounded,
// solid green card, so each corner's arc shows the card against the white
// page ground and nothing else.
//
//   body   lit | unlit | capture   the finish's text mode, or no body color

import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { Surface, SurfaceCanvas, type SurfaceFinish } from '@petepetrash/munari'

const params = new URLSearchParams(location.search)
const body = params.get('body') ?? 'lit'
const GREEN = '#2e7d32'
function finishFor(name: string): SurfaceFinish {
  if (name === 'lit') return { color: GREEN, text: 'lit' }
  if (name === 'unlit') return { color: GREEN, text: 'unlit' }
  if (name === 'capture') return {}
  throw new Error(`Unknown body ${name}`)
}
const finish = finishFor(body)

const presentations: string[] = []
const fixture = { presentations, request(_inScene: boolean) {} }
Object.assign(window, { finishCorners: fixture })

function Fixture() {
  const [inScene, request] = useState(false)
  fixture.request = request
  return (
    <>
      <div style={{ padding: 40 }}>
        <Surface canvasId="finish-corners" inScene={inScene} finish={finish} onPresentationChange={presentation => presentations.push(String(presentation))}>
          <div id="card" style={{ width: 240, height: 160, borderRadius: 16, background: GREEN, color: '#fff', font: '15px sans-serif', padding: 24, boxSizing: 'border-box' }}>Corner</div>
        </Surface>
      </div>
      <SurfaceCanvas id="finish-corners" camera={{ fov: 75 }} softwareRendering="allow" style={{ position: 'fixed', inset: 0 }} />
    </>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The finish corners fixture needs a #root element')
document.body.style.cssText = 'margin: 0; background: #fff'
createRoot(container).render(<Fixture />)
