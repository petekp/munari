// Idle canvas — a SurfaceCanvas with no frameloop prop draws no frame while
// nothing changes, and draws again for a DOM change or a resize.
//
// Under R3F's "always", idle lab canvases spent 45–904 GPU ms per second on
// m2 (decisions.md #87). Under "demand" an idle canvas draws 0 frames; a
// capture, a resize or an author's invalidate() requests each one.
//
// ?frameloop=always is the negative control: the same page must draw in the
// idle window, or the frame count measures nothing.
import { useEffect, useId, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame, useThree } from '@react-three/fiber'
import { Surface, SurfaceCanvas, useCaptureSupport } from '@petepetrash/munari'
import '@petepetrash/munari/style.css'

const frameloop = new URLSearchParams(location.search).get('frameloop') === 'always' ? 'always' : undefined
const CARDS = 12

const counts = { frames: 0, width: 0, height: 0 }
let changeStamp: (text: string) => void = () => {}

function FrameCounter() {
  const size = useThree((state) => state.size)
  useFrame(() => {
    counts.frames++
    counts.width = size.width
    counts.height = size.height
  })
  return null
}

function App() {
  const canvasId = useId()
  const supported = useCaptureSupport()
  const [stamp, setStamp] = useState('at rest')
  useEffect(() => { changeStamp = setStamp }, [])
  return (
    <main>
      {supported && (
        <SurfaceCanvas id={canvasId} frameloop={frameloop} softwareRendering="allow" pointerMode="surfaces" style={{ position: 'absolute', inset: 0 }}>
          <FrameCounter />
        </SurfaceCanvas>
      )}
      <div className="cards">
        {Array.from({ length: CARDS }, (_, index) => (
          <Surface key={index} canvasId={canvasId} inScene={supported}>
            <div className="card">
              <strong>Card {index + 1}</strong>
              <div>{index === 0 ? stamp : 'at rest'}</div>
            </div>
          </Surface>
        ))}
      </div>
    </main>
  )
}

// The page copies, not the copies the library parks for capture. A page copy
// is hidden while its Surface presents in the scene.
const pageCards = () => [...document.querySelectorAll('.card')].filter((card) => !card.closest('[data-munari-source-host]'))
const presented = () => pageCards().filter((card) => getComputedStyle(card).visibility === 'hidden').length

declare global {
  interface Window {
    __idleCanvas: {
      frameloop: string
      ready: () => boolean
      read: () => typeof counts
      change: (text: string) => void
    }
  }
}

window.__idleCanvas = {
  frameloop: frameloop ?? 'default',
  ready: () => presented() === CARDS,
  read: () => ({ ...counts }),
  change: (text) => changeStamp(text),
}

const root = document.getElementById('root')
if (!root) throw new Error('idle-zero canvas page: #root is missing')
createRoot(root).render(<App />)
