// @vitest-environment happy-dom
// AgentPromptButton contract — opens native `<dialog>` with closedby="any",
// copies canonical AGENT_PROMPT, announces status outside the button (with
// VoiceOver no-break-space deduplication), and falls back cleanly on rejection.

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AGENT_PROMPT } from './agentPrompt'
import { AgentPromptButton } from './AgentPromptButton'

let mountedRoot: Root | null = null
let mountedHost: HTMLDivElement | null = null

function mountButton() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => {
    root.render(createElement(AgentPromptButton))
  })
  mountedRoot = root
  mountedHost = host

  const trigger = host.querySelector<HTMLButtonElement>('button.agent-prompt-trigger')
  const dialog = host.querySelector<HTMLDialogElement>('dialog.agent-prompt-dialog')
  if (!trigger || !dialog) throw new Error('Expected trigger button and dialog element')

  const showModal = vi.fn(() => {
    dialog.setAttribute('open', '')
  })
  dialog.showModal = showModal
  dialog.close = vi.fn(() => {
    dialog.removeAttribute('open')
    dialog.dispatchEvent(new Event('close'))
  })

  return { host, trigger, dialog, showModal }
}

afterEach(() => {
  if (mountedRoot) {
    act(() => {
      mountedRoot?.unmount()
    })
  }
  mountedRoot = null
  mountedHost?.remove()
  mountedHost = null
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('AgentPromptButton', () => {
  it('opens the native modal dialog with closedby="any" and canonical prompt', () => {
    const { trigger, dialog, showModal } = mountButton()

    expect(dialog.getAttribute('closedby')).toBe('any')
    const labelledBy = dialog.getAttribute('aria-labelledby')
    expect(labelledBy).toBeTruthy()
    const heading = labelledBy ? dialog.querySelector<HTMLElement>(`#${CSS.escape(labelledBy)}`) : null
    expect(heading?.tagName).toBe('H1')
    expect(dialog.querySelector('code')?.textContent).toBe(AGENT_PROMPT)

    act(() => {
      trigger.click()
    })
    expect(showModal).toHaveBeenCalledTimes(1)
  })

  it('copies AGENT_PROMPT, announces outside the button without disabling, deduplicates repeats, and clears after 2s', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const { trigger, dialog } = mountButton()
    act(() => {
      trigger.click()
    })

    const copyButton = dialog.querySelector<HTMLButtonElement>('button.agent-prompt-copy')
    const status = dialog.querySelector<HTMLElement>('.agent-prompt-status[role="status"]')
    if (!copyButton || !status) throw new Error('Expected copy button and status element')
    expect(copyButton.contains(status)).toBe(false)

    await act(async () => {
      copyButton.click()
      await Promise.resolve()
    })

    expect(writeText).toHaveBeenCalledWith(AGENT_PROMPT)
    expect(copyButton.disabled).toBe(false)
    expect(status.textContent).toBe('Copied')
    expect(status.dataset.visible).toBe('true')

    await act(async () => {
      copyButton.click()
      await Promise.resolve()
    })
    expect(status.textContent).toBe('Copied\u00A0')

    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(status.textContent).toBe('')
    expect(status.dataset.visible).toBeUndefined()
  })

  it('announces "Copy failed" when clipboard write and execCommand fallback both fail', async () => {
    const writeText = vi.fn(async () => {
      throw new Error('denied')
    })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    const execCommand = vi.fn(() => false)
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: execCommand,
    })

    const { dialog } = mountButton()
    const copyButton = dialog.querySelector<HTMLButtonElement>('button.agent-prompt-copy')
    const status = dialog.querySelector<HTMLElement>('.agent-prompt-status[role="status"]')
    if (!copyButton || !status) throw new Error('Expected copy button and status element')

    await act(async () => {
      copyButton.click()
      await Promise.resolve()
    })

    expect(writeText).toHaveBeenCalledTimes(1)
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(status.textContent).toBe('Copy failed')
    expect(status.dataset.state).toBe('failed')
  })
})
