// Form page entry — starts capture before the first render, as an app does.
//
//   ?capture=snapdom  capture with snapDOM even where HTML-in-canvas works
//   ?board            mount the form alone, with no Surface
//   ?delayScene       hold the 3D content back 1.5 s after it is first asked for
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { supportsCapture } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'
import './formPage.css'
import { FormBoard } from './FormBoard'
import { FormPage } from './FormPage'

const params = new URLSearchParams(window.location.search)
const always = params.get('capture') === 'snapdom'
if (always || !supportsCapture()) {
  const { enableSnapdomCapture } = await import('@petepetrash/munari/snapdom')
  enableSnapdomCapture({ always, isolatedTextInputs: '[data-munari-capture-region]' })
}

const root = document.getElementById('root')
if (!root) throw new Error('The form page has no #root element')
createRoot(root).render(
  <StrictMode>
    {params.has('board') ? <div className="form-page"><FormBoard /></div> : <FormPage delayed={params.has('delayScene')} />}
  </StrictMode>,
)
