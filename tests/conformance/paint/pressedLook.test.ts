// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { ACTIVE_ATTR, listenForRepaintSignals } from '@munari/core'

const observed = () => new Promise((resolve) => setTimeout(resolve))

describe('listenForRepaintSignals on a pressed look', () => {
  it('hears one start and end under the content, and no other attribute', async () => {
    const content = document.createElement('div')
    const button = document.createElement('button')
    content.append(button)
    let heard = 0
    const listening = new AbortController()
    listenForRepaintSignals(content, () => heard++, listening.signal)

    button.setAttribute('class', 'step-1')
    await observed()
    expect(heard).toBe(0)
    button.setAttribute(ACTIVE_ATTR, '')
    await observed()
    expect(heard).toBe(1)
    button.removeAttribute(ACTIVE_ATTR)
    await observed()
    expect(heard).toBe(2)

    listening.abort()
    button.setAttribute(ACTIVE_ATTR, '')
    await observed()
    expect(heard).toBe(2)
  })
})
