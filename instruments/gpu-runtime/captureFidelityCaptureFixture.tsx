// Capture fidelity capture fixture — the same form held by a capture that no
// presenter asks a density of: `CaptureContent` with `kind=content`, and
// `useElementCapture` on the page form with `kind=element`.
//
// `deviceScaleCheck.mjs` serves this page in `gate:gpu` and reads the store
// of the canvas each capture draws into.

import { createRoot } from 'react-dom/client'
import { CaptureContent, useCaptureHandle, useElementCapture } from '@petepetrash/munari'
import '@petepetrash/munari/style.css'
import { FidelityForm, fidelityCss } from './captureFidelityForm'

const kind = new URLSearchParams(location.search).get('kind')
// The form's box with the whole-pixel note line `deviceScaleCheck.mjs` sets.
const FORM_SIZE = [320, 111] as const

function ContentCapture() {
  const capture = useCaptureHandle()
  return <CaptureContent capture={capture} size={FORM_SIZE}><FidelityForm /></CaptureContent>
}

function ElementCapture() {
  const capture = useElementCapture()
  return <div ref={capture.ref} style={{ width: FORM_SIZE[0] }}><FidelityForm /></div>
}

Object.assign(window, { captureFidelityProof: { ready: true, slot: () => document.getElementById('form') } })

const container = document.getElementById('root')
if (!container) throw new Error('The capture fidelity capture fixture needs a #root element')
createRoot(container).render(
  <>
    <style>{fidelityCss}</style>
    <div style={{ padding: 40 }}>{kind === 'element' ? <ElementCapture /> : <ContentCapture />}</div>
  </>,
)
