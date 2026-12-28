// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { listenForRepaintSignals } from '@munari/core'

function transitionEnd(propertyName: string): TransitionEvent {
  const event = new TransitionEvent('transitionend', { bubbles: true })
  Object.defineProperty(event, 'propertyName', { value: propertyName })
  return event
}

afterEach(() => {
  document.body.replaceChildren()
  document.body.removeAttribute('style')
})

describe('listenForRepaintSignals above the content', () => {
  it('hears an ancestor transition of a value the content shows, and no other', () => {
    const host = document.createElement('div')
    const content = document.createElement('div')
    host.append(content)
    document.body.append(host)
    document.body.style.color = 'red'
    document.body.style.opacity = '0.5'
    const heard: unknown[] = []
    const listening = new AbortController()
    listenForRepaintSignals(content, (event) => heard.push(event), listening.signal)

    document.body.dispatchEvent(transitionEnd('opacity'))
    expect(heard).toHaveLength(0)
    document.body.dispatchEvent(transitionEnd('color'))
    expect(heard).toHaveLength(1)

    listening.abort()
    document.body.dispatchEvent(transitionEnd('color'))
    expect(heard).toHaveLength(1)
  })
})
