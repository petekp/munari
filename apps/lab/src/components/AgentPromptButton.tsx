// Agent prompt masthead button — native top-layer `<dialog>` + Async
// Clipboard copy control exposing the canonical Munari setup prompt across all
// site headers (`Home`, `Why`, `Architecture`, `SceneNav`).
//
// Ownership: reads `AGENT_PROMPT` from `agentPrompt.ts`; styles live in
// `agentPromptButton.css`.

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { AGENT_PROMPT } from './agentPrompt'
import './agentPromptButton.css'
import './system'

const STATUS_TIMEOUT_MS = 2000

function isOutsideRect(e: PointerEvent, rect: DOMRect): boolean {
  return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom
}

function legacyCopy(text: string): boolean {
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const field = Object.assign(document.createElement('textarea'), { value: text })
  field.setAttribute('readonly', '')
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0'
  document.body.append(field)
  field.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    field.remove()
    previousFocus?.focus({ preventScroll: true })
  }
}

async function copyPromptText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return legacyCopy(text)
  }
}

export function AgentPromptButton() {
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lastAnnouncementRef = useRef('')
  const [status, setStatus] = useState('')
  const [statusState, setStatusState] = useState<'copied' | 'failed' | undefined>(undefined)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    dialog.setAttribute('closedby', 'any')
    if ('closedBy' in HTMLDialogElement.prototype) return

    let pressedOutside = false
    const onPointerDown = (e: PointerEvent) => {
      if (!dialog.open) return
      pressedOutside = isOutsideRect(e, dialog.getBoundingClientRect())
    }
    const onPointerUp = (e: PointerEvent) => {
      if (dialog.open && pressedOutside && isOutsideRect(e, dialog.getBoundingClientRect())) {
        dialog.close()
      }
      pressedOutside = false
    }
    dialog.addEventListener('pointerdown', onPointerDown)
    dialog.addEventListener('pointerup', onPointerUp)
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown)
      dialog.removeEventListener('pointerup', onPointerUp)
    }
  }, [])

  useEffect(() => {
    return () => {
      clearTimeout(timerRef.current)
    }
  }, [])

  const report = useCallback((ok: boolean) => {
    clearTimeout(timerRef.current)
    let message = ok ? 'Copied' : 'Copy failed'
    // Append a no-break space when repeating the identical message so VoiceOver re-announces.
    if (message === lastAnnouncementRef.current) message += '\u00A0'
    lastAnnouncementRef.current = message
    setStatusState(ok ? 'copied' : 'failed')
    setStatus(message)
    timerRef.current = setTimeout(() => {
      setStatus('')
      setStatusState(undefined)
    }, STATUS_TIMEOUT_MS)
  }, [])

  const handleOpen = () => {
    dialogRef.current?.showModal()
  }

  const handleClose = () => {
    const dialog = dialogRef.current
    if (dialog) dialog.returnValue = ''
  }

  const handleCopy = () => {
    void copyPromptText(AGENT_PROMPT).then((ok) => report(ok))
  }

  return (
    <>
      <button type="button" className="agent-prompt-trigger m-touch-target" onClick={handleOpen}>
        Agent prompt
      </button>
      <dialog ref={dialogRef} className="agent-prompt-dialog" aria-labelledby={titleId} onClose={handleClose}>
        <div className="agent-prompt-head">
          <div>
            <h1 id={titleId} className="agent-prompt-title">
              Start with an AI agent
            </h1>
            <p className="agent-prompt-lead">
              Paste this into Claude Code, Cursor, Codex, or any coding agent. Add what you want to build if you already have an idea.
            </p>
          </div>
          <div className="agent-prompt-actions">
            <button type="button" className="agent-prompt-copy" autoFocus onClick={handleCopy}>
              Copy prompt
            </button>
            <span
              className="agent-prompt-status"
              role="status"
              data-visible={status ? 'true' : undefined}
              data-state={statusState}
            >
              {status}
            </span>
            <form method="dialog">
              <button type="submit" className="agent-prompt-close">
                Close
              </button>
            </form>
          </div>
        </div>
        <pre className="agent-prompt-pre" tabIndex={0}>
          <code>{AGENT_PROMPT}</code>
        </pre>
      </dialog>
    </>
  )
}
