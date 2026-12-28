// "Copy agent prompt" button — copies the canonical Munari setup prompt from
// every site header (`Home`, `Why`, `Architecture`, `SceneNav`).
//
// A press copies at once. The dialog opens only when the browser refuses the
// copy, with the prompt selected so the visitor can copy it by hand.
//
// Ownership: reads `AGENT_PROMPT` from `agentPrompt.ts`; styles live in
// `agentPromptButton.css`.

import { useEffect, useId, useRef, useState } from 'react'
import { AGENT_PROMPT } from './agentPrompt'
import './agentPromptButton.css'
import './system'

const COPIED_SHOWS_MS = 2000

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
  const reasonId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const promptRef = useRef<HTMLPreElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lastAnnouncementRef = useRef('')
  const [announcement, setAnnouncement] = useState('')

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

  const showCopied = () => {
    clearTimeout(timerRef.current)
    // VoiceOver stays silent when a live region is set to the text it already
    // had, so a repeat adds a no-break space.
    const message = lastAnnouncementRef.current === 'Copied' ? 'Copied\xa0' : 'Copied'
    lastAnnouncementRef.current = message
    setAnnouncement(message)
    timerRef.current = setTimeout(() => setAnnouncement(''), COPIED_SHOWS_MS)
  }

  const offerPromptByHand = () => {
    const dialog = dialogRef.current
    const prompt = promptRef.current
    if (!dialog || !prompt) return
    clearTimeout(timerRef.current)
    setAnnouncement('')
    if (!dialog.open) dialog.showModal()
    prompt.focus({ preventScroll: true })
    window.getSelection()?.selectAllChildren(prompt)
  }

  const handleCopy = () => {
    void copyPromptText(AGENT_PROMPT).then((copied) => (copied ? showCopied() : offerPromptByHand()))
  }

  return (
    <>
      <button
        type="button"
        className="agent-prompt-trigger m-touch-target"
        data-copied={announcement ? '' : undefined}
        onClick={handleCopy}
      >
        <span className="agent-prompt-texts">
          <span className="agent-prompt-label">Copy agent prompt</span>
          <span className="agent-prompt-copied" aria-hidden>
            Copied
          </span>
        </span>
      </button>
      <span className="sr-only" role="status">
        {announcement}
      </span>
      <dialog ref={dialogRef} className="agent-prompt-dialog" aria-labelledby={titleId} aria-describedby={reasonId}>
        <div className="agent-prompt-head">
          <div>
            <h1 id={titleId} className="agent-prompt-title">
              Copy the agent prompt by hand
            </h1>
            <p id={reasonId} className="agent-prompt-lead">
              Your browser did not let this page copy the prompt. The whole prompt is selected below, so you can copy it
              from there.
            </p>
          </div>
          <form method="dialog">
            <button type="submit" className="agent-prompt-close">
              Close
            </button>
          </form>
        </div>
        <pre ref={promptRef} className="agent-prompt-pre" tabIndex={0}>
          <code>{AGENT_PROMPT}</code>
        </pre>
      </dialog>
    </>
  )
}
