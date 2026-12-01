import { htmlInCanvasEngine } from '@munari/core'
import { snapdomCaptureEngine } from '@petepetrash/munari/snapdom'
import { expect, test } from 'vitest'
import { HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE } from './captureEngineNames.ts'

test('the gates name each engine as the engine names itself', () => {
  expect(htmlInCanvasEngine.name).toBe(HTML_IN_CANVAS_ENGINE)
  expect(snapdomCaptureEngine.name).toBe(SNAPDOM_ENGINE)
})
