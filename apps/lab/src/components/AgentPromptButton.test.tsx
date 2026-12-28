// @vitest-environment happy-dom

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

function stubClipboard(writeText: () => Promise<void>) {
  const spy = vi.fn(writeText)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: spy } })
  return spy
}

function stubExecCommand(copies: boolean) {
  Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn(() => copies) })
}

async function press(trigger: HTMLButtonElement) {
  await act(async () => {
    trigger.click()
    await Promise.resolve()
  })
}

describe('AgentPromptButton', () => {
  it('copies the prompt at the first press, says so for 2 s, and announces a repeat', async () => {
    vi.useFakeTimers()
    const writeText = stubClipboard(async () => {})
    const { host, trigger, showModal } = mountButton()
    const status = host.querySelector<HTMLElement>('[role="status"]')
    if (!status) throw new Error('Expected a status element')
    expect(trigger.contains(status)).toBe(false)

    await press(trigger)
    expect(writeText).toHaveBeenCalledWith(AGENT_PROMPT)
    expect(showModal).not.toHaveBeenCalled()
    expect(status.textContent).toBe('Copied')
    expect(trigger.hasAttribute('data-copied')).toBe(true)

    await press(trigger)
    expect(status.textContent).toBe('Copied\xa0')

    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(status.textContent).toBe('')
    expect(trigger.hasAttribute('data-copied')).toBe(false)
  })

  it('copies without a dialog when only the older copy command works', async () => {
    stubClipboard(async () => {
      throw new Error('denied')
    })
    stubExecCommand(true)
    const { trigger, showModal } = mountButton()

    await press(trigger)
    expect(showModal).not.toHaveBeenCalled()
    expect(trigger.hasAttribute('data-copied')).toBe(true)
  })

  it('opens the dialog with the whole prompt selected when the browser refuses to copy', async () => {
    stubClipboard(async () => {
      throw new Error('denied')
    })
    stubExecCommand(false)
    const { trigger, dialog, showModal } = mountButton()

    await press(trigger)
    expect(showModal).toHaveBeenCalledTimes(1)
    expect(trigger.hasAttribute('data-copied')).toBe(false)
    expect(window.getSelection()?.toString().trim()).toBe(AGENT_PROMPT)
    const describedBy = dialog.getAttribute('aria-describedby')
    const reason = describedBy ? document.getElementById(describedBy) : null
    expect(reason?.textContent).toContain('did not let this page copy')
  })
})
