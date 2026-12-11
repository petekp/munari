import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

enableSnapdomCapture()
const mode = location.search.slice(1)
const state = { scene: false, hardware: false, reason: '', activated: false }
Object.assign(window, { lightingCheck: state })
const button = (
  <button
    style={{ width: 180, height: 70, background: 'var(--munari-body,#aaa)' }}
    onClick={() => {
      state.activated = true
    }}
  >
    Choose
  </button>
)
const finish = mode === 'unlit' ? undefined : { color: '#8c4344', roughness: 0.35 }
const root = document.getElementById('root')
if (!root) throw Error('Missing fixture root')
createRoot(root).render(
  mode === 'native' ? (
    button
  ) : (
    <SurfaceCanvas
      style={{ width: 320, height: 260 }}
      onReady={(r) => {
        state.hardware = !r.isFallbackAdapter
      }}
    >
      <Surface
        inScene={mode !== 'inactive'}
        finish={finish}
        onPresentationChange={(p) => {
          state.scene = p === 'scene'
        }}
        onStatusChange={(s) => {
          state.reason = s.reason ?? s.waitingFor ?? ''
        }}
      >
        {button}
      </Surface>
    </SurfaceCanvas>
  ),
)
