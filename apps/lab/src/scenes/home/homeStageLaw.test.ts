import { describe, expect, it } from 'vitest'
import { DESKTOP_WIDTH, homeStageFrame } from './homeStageLaw'

describe('the home stage frame', () => {
  it('shows a demo at its real size on a phone, in three quarters of the window', () => {
    expect(homeStageFrame(390, 664)).toEqual({ frameWidth: 390, frameHeight: 498, scale: 1, stageHeight: 498 })
  })

  it('stays tall enough for the demo on a short phone', () => {
    expect(homeStageFrame(375, 548).stageHeight).toBe(460)
  })

  it('leaves the page a strip to scroll from on the shortest phone', () => {
    expect(homeStageFrame(320, 454).stageHeight).toBe(366)
  })

  it('stops growing in an upright tablet window', () => {
    expect(homeStageFrame(548, 1180).stageHeight).toBe(600)
  })

  it('scales a demo down from the desktop width on a wide stage', () => {
    expect(homeStageFrame(900, 820)).toMatchObject({ frameWidth: DESKTOP_WIDTH, stageHeight: 540 })
  })

  it('caps a wide stage at the window height', () => {
    expect(homeStageFrame(844, 318).stageHeight).toBe(318)
  })

  it('frames nothing on a stage with no width yet', () => {
    expect(homeStageFrame(0, 844)).toEqual({ frameWidth: 0, frameHeight: 0, scale: 1, stageHeight: 0 })
  })
})
