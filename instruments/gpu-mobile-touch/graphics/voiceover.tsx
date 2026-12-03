import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, captureEngine } from '@petepetrash/munari/gpu'
import type { SurfaceStatus } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

const query = new URLSearchParams(location.search)
const fallback = query.get('mode') === 'fallback'
const session = query.get('session') ?? crypto.randomUUID()
const trip = crypto.randomUUID()
const availableBefore = Boolean(navigator.gpu)
if (fallback) Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true })
enableSnapdomCapture()

interface TaskEventDetail {
  trusted?: boolean
  value?: boolean
  submitted?: FormDataEntryValue[]
}
interface TaskEvent extends TaskEventDetail {
  name: string
  at: number
  checked?: boolean
  same: boolean
  owner: boolean
  connected?: boolean
  domFocus: boolean
  status: SurfaceStatus | null
}
function FormTask() {
  const [wantScene, setWantScene] = useState(true)
  const [phase, setPhase] = useState('Preparing the form…')
  const [result, setResult] = useState('')
  const original = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const first = useRef<HTMLInputElement | null>(null)
  const current = useRef<SurfaceStatus | null>(null)
  const seq = useRef(0)
  const ending = useRef(false)
  const log = useRef<TaskEvent[]>([])
  const failSave = useRef<null | (() => Promise<void>)>(null)
  function event(name: string, extra: TaskEventDetail = {}) {
    const input = original.current
    log.current.push({
      name,
      at: performance.now(),
      checked: input?.checked,
      same: input != null && input === first.current,
      owner: input?.form === form.current,
      connected: input?.isConnected,
      domFocus: document.activeElement === input,
      status: current.current,
      ...extra,
    })
  }
  async function save(name: string, finished = false) {
    const body = JSON.stringify({
      trip,
      seq: ++seq.current,
      name,
      finished,
      experiment: 'voiceover',
      session,
      availableBefore,
      availableDuring: Boolean(navigator.gpu),
      mode: fallback ? 'fallback' : 'scene',
      engine: captureEngine().name,
      browser: navigator.userAgent,
      events: log.current,
    })
    const send = async () => {
      const r = await fetch('./result', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      })
      if (!r.ok && (finished || r.status !== 409)) throw Error('Save failed')
      if (finished && !fallback) {
        const url = new URL('./voiceover.html', location.href)
        url.search = new URLSearchParams({ mode: 'fallback', session }).toString()
        location.replace(url)
      } else if (finished) {
        setResult('Done. Both rounds are recorded. You can return VoiceOver to your usual setting.')
      }
    }
    try {
      await send()
    } catch {
      if (finished) {
        failSave.current = send
        setResult('Your result is still here. Retry saving.')
      }
    }
  }
  useEffect(() => {
    const node = original.current
    const element = form.current
    if (!node || !element) return
    first.current ??= node
    const input = (e: Event) => event('native-input', { trusted: e.isTrusted })
    const submit = (e: Event) => event('native-submit', { trusted: e.isTrusted })
    node.addEventListener('input', input)
    element.addEventListener('submit', submit, true)
    event('mounted')
    void save('mounted')
    return () => {
      node.removeEventListener('input', input)
      element.removeEventListener('submit', submit, true)
    }
  }, [])
  function observe(status: SurfaceStatus) {
    current.current = status
    event('presentation')
    if (!wantScene) return
    const ready = fallback
      ? status.presentation === 'page' && status.reason?.code === 'adapter-unavailable'
      : status.presentation === 'scene'
    if (ready) {
      setPhase('Ready. Find the checkbox called “Play previews”.')
      void save('ready')
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const values = new FormData(e.currentTarget).getAll('previews')
    event('app-submit', { trusted: e.nativeEvent.isTrusted, submitted: values })
    if (ending.current) return
    ending.current = true
    setResult('Saving your result…')
    setTimeout(() => {
      void save('submitted', true)
    }, 350)
  }
  function skip() {
    if (ending.current) return
    ending.current = true
    event('operator-skipped')
    setResult('Saving your result…')
    void save('skipped', true)
  }
  return (
    <main>
      <h1>{fallback ? 'Round 2 of 2. Graphics unavailable.' : 'Round 1 of 2. With graphics.'}</h1>
      <p>
        With VoiceOver on, swipe right with one finger to “Play previews”. Double-tap once. Listen to what
        VoiceOver says next.
      </p>
      <p>
        Then swipe right to “Save setting” and double-tap. If you can’t find or use a control, choose “Skip this
        round”.
      </p>
      <p>{phase}</p>
      <SurfaceCanvas id="voiceover" lighting="none" style={{ height: 160 }}>
        <Surface canvasId="voiceover" inScene={wantScene} refresh="manual" onStatusChange={observe}>
          <form ref={form} onSubmit={submit}>
            <label>
              <input
                ref={original}
                type="checkbox"
                name="previews"
                value="on"
                onChange={(e) => {
                  event('app-change', { trusted: e.nativeEvent.isTrusted, value: e.currentTarget.checked })
                  if (!fallback && e.currentTarget.checked) setWantScene(false)
                  void save('changed')
                }}
              />
              Play previews
            </label>
            <button type="submit">Save setting</button>
          </form>
        </Surface>
      </SurfaceCanvas>
      <button type="button" onClick={skip}>
        Skip this round
      </button>
      <p id="result" role="status">
        {result}
      </p>
      {failSave.current && (
        <button
          type="button"
          onClick={() => {
            void failSave.current?.()
          }}
        >
          Retry saving
        </button>
      )}
    </main>
  )
}
const root = document.getElementById('root')
if (!root) throw Error('Missing form test root')
createRoot(root).render(<FormTask />)
