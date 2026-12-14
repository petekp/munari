import { describe, expect, it } from 'vitest'
import { createDroppedTailWatch } from './surfaceCanvasDiagnostics'

function watchWithLog() {
  const messages: string[] = []
  const report = createDroppedTailWatch((message) => messages.push(message))
  return { messages, report }
}

function frames(report: (dropped: number) => void, count: number, dropped: number) {
  for (let frame = 0; frame < count; frame++) report(dropped)
}

describe('createDroppedTailWatch', () => {
  it('warns once, naming useSurfaceOutput, after 10 frames in a row each dropped a presentation', () => {
    const { messages, report } = watchWithLog()
    frames(report, 9, 1)
    expect(messages).toEqual([])
    frames(report, 400, 1)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('useSurfaceOutput')
    expect(messages[0]).toContain('dropped 1 Surface presentation drawn')
  })

  it('starts the run again after a frame that dropped nothing', () => {
    const { messages, report } = watchWithLog()
    frames(report, 9, 2)
    report(0)
    frames(report, 9, 2)
    expect(messages).toEqual([])
    report(2)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('dropped 2 Surface presentations drawn')
  })

  it('stays quiet while every frame closes its tail', () => {
    const { messages, report } = watchWithLog()
    frames(report, 5_000, 0)
    expect(messages).toEqual([])
  })
})
