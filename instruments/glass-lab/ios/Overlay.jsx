import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, captureEngine, getGpuHostStats } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'
import { capsuleMaterial } from '../../../apps/lab/src/scenes/glass-lab/glassLabMaterial'
import { drawCapsule, profiles } from '../../../apps/lab/src/scenes/glass-lab/glassLabMotion'
import config from '../../../apps/lab/src/scenes/glass-lab/ios/specimens.json'

const { width, height, objects } = config
const query = new URLSearchParams(location.search)
const mode = query.get('mode')
const source = './out/' + query.get('name') + '/'
const background = source + 'backdrop.png'
const symbols = source + 'symbols.png'
const glass = mode === 'web' || mode === 'webmaterial'
const foreground = mode === 'web' || mode === 'webcontrol'
const status = (key) => (side) => {
  document.documentElement.dataset[key] = side
}
const style = { width, height, display: 'block' }
const image = new Image()
const icons = new Image()
image.src = background
icons.src = symbols
const page = (
  <SurfaceCanvas id="fixture" overscan={-1} style={style}>
    <Surface inScene canvasId="fixture" size={[width, height]} pointerEvents="none" onPresentationChange={status('paper')}>
      <div style={style}>
        <img alt="" style={style} src={background} />
      </div>
    </Surface>
    {glass &&
      objects.map((sample) => (
        <div key={sample.key} style={{ position: 'absolute', top: 0, left: 0 }}>
          <Surface
            inScene
            canvasId="fixture"
            size={[1, 1]}
            pointerEvents="none"
            renderOrder={1}
            material={capsuleMaterial}
            onPresentationChange={status(sample.key)}
            resolution={1}
            onFrame={(ctx) => {
              drawCapsule(ctx, profiles[sample.web], sample, sample.width / 2, sample.height / 2)
            }}
          >
            <div style={{ width: 1, height: 1 }} />
          </Surface>
        </div>
      ))}
    {foreground && <img alt="" src={symbols} style={{ position: 'absolute', inset: 0, zIndex: 14, width, height }} />}
  </SurfaceCanvas>
)
Promise.all([image.decode(), icons.decode()]).then(() => {
  createRoot(document.getElementById('root')).render(page)
  window.fixture = () => ({ engine: captureEngine().name, ...getGpuHostStats('fixture') })
})
