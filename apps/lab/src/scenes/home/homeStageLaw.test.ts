import { describe, expect, it } from 'vitest'
import { DESKTOP_WIDTH, PHONE_WIDTH, homeStageFrame } from './homeStageLaw'

describe('the home stage frame', () => {
  it('fills a phone-width stage at its own width for a demo with a phone layout', () => {
    expect(homeStageFrame(358, 844, true)).toEqual({ frameWidth: 358, frameHeight: 358, scale: 1, stageHeight: 358 })
  })

  it('scales a desktop-composed demo down from the phone width on a phone-width stage', () => {
    const frame = homeStageFrame(358, 844, false)
    expect(frame.frameWidth).toBe(PHONE_WIDTH)
    expect(frame.frameHeight).toBe(PHONE_WIDTH)
  })

  it('scales every demo down from the desktop width on a wide stage', () => {
    expect(homeStageFrame(900, 820, true).frameWidth).toBe(DESKTOP_WIDTH)
    expect(homeStageFrame(900, 820, false).frameWidth).toBe(DESKTOP_WIDTH)
  })

  it('caps the stage at the window height', () => {
    expect(homeStageFrame(500, 400, true).stageHeight).toBe(400)
  })

  it('frames nothing on a stage with no width yet', () => {
    for (const phoneLayout of [false, true]) {
      expect(homeStageFrame(0, 844, phoneLayout)).toEqual({ frameWidth: 0, frameHeight: 0, scale: 1, stageHeight: 0 })
    }
  })
})
