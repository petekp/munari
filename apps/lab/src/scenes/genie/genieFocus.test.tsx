// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWindowFocus } from './genieFocus'
import type { WinId } from './GenieGestures'

const win: WinId = 'quadrato'

interface DeskControls {
  readonly takeOff: () => void
  readonly land: (docked: readonly WinId[]) => void
  readonly render: () => void
}

let root: Root
let desk: DeskControls

function Desk() {
  const [docked, setDocked] = useState<readonly WinId[]>([win])
  const [, setRenders] = useState(0)
  const [winRefs] = useState<{ current: Partial<Record<WinId, HTMLDivElement | null>> }>({ current: {} })
  const [slotRefs] = useState<{ current: Partial<Record<WinId, HTMLButtonElement | null>> }>({ current: {} })
  const { handKeyboardOver, settleKeyboard } = useWindowFocus({ docked, winRefs, slotRefs })
  desk = {
    takeOff: () => handKeyboardOver(win, docked.includes(win) ? 'restoring' : 'minimizing'),
    land: (next) => {
      setDocked([...next])
      settleKeyboard(win)
    },
    render: () => {
      setDocked((now) => [...now])
      setRenders((n) => n + 1)
    },
  }
  return (
    <>
      <div id="window" tabIndex={-1} ref={(el) => { winRefs.current[win] = el }}>
        <button type="button" id="lamp" className="gen-lamp" data-role="minimize" />
      </div>
      <button type="button" id="tile" ref={(el) => { slotRefs.current[win] = el }} />
    </>
  )
}

const focused = () => document.activeElement?.id

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(<Desk />))
  document.getElementById('tile')?.focus()
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('keyboard focus on a window in flight', () => {
  it('stays with the window through any render, until the flight ends', async () => {
    await act(async () => desk.takeOff())
    await act(async () => desk.render())
    expect(focused()).toBe('window')
    await act(async () => desk.land([win]))
    expect(focused()).toBe('tile')
  })

  it('is not settled by an earlier landing once the window takes off again', async () => {
    await act(async () => desk.takeOff())
    await act(async () => {
      desk.land([win])
      desk.takeOff()
    })
    expect(focused()).toBe('window')
    await act(async () => desk.land([]))
    expect(focused()).not.toBe('tile')
  })
})
