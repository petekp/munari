import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { ElementSurface, SurfaceCanvas } from '@petepetrash/munari/gpu'

createRoot(document.getElementById('root')).render(
  createElement(
    'main',
    null,
    createElement(SurfaceCanvas, null),
    createElement(ElementSurface, { element: document.body }),
  ),
)
