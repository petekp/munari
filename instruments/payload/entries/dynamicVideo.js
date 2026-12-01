import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, createDynamicManifestDriver, unlitSurfaceManifest } from '@petepetrash/munari/gpu'

const driver = createDynamicManifestDriver(unlitSurfaceManifest, [{ kind: 'video-copy', textureBinding: 5, samplerBinding: 4, getSource: () => null }])

createRoot(document.getElementById('root')).render(
  createElement(
    'main',
    null,
    createElement(SurfaceCanvas, null),
    createElement(Surface, { materialFactory: driver.factory }, createElement('div', null, 'card')),
  ),
)
