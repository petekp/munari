import { describe, expect, it } from 'vitest'
import { createDynamicManifestDriver } from './dynamicTextures'
import { asGpu, drawOnce, makeTestManifest, makeVideoDouble, makeWatchedVideo, stubRenderer } from './stubGpuRenderer'

describe('video-copy slots', () => {
  it('copies a video-copy slot only when the video presents a new frame, and binds it as a 2D texture', async () => {
    const stub = stubRenderer()
    const watched = makeWatchedVideo(640, 360)
    const driver = createDynamicManifestDriver(makeTestManifest('copy-video'), [
      { kind: 'video-copy', textureBinding: 5, samplerBinding: 4, colorSpace: 'display-p3', getSource: () => watched.video },
    ])
    const mat = driver.factory.create(stub.renderer)
    await mat.ready

    expect(stub.bindGroupLayouts.at(-1)).toContainEqual({
      binding: 5,
      visibility: 0x3,
      texture: { sampleType: 'float', viewDimension: '2d' },
    })

    const first = drawOnce(mat)
    expect(first.pipeline).not.toBeNull()
    expect(first.groups.length).toBe(1)
    expect(stub.importedExternal).toEqual([])
    expect(stub.copies.length).toBe(1)
    expect(stub.copies[0]?.source).toEqual({ source: watched.video })
    expect(stub.copies[0]?.destination).toMatchObject({ colorSpace: 'display-p3', premultipliedAlpha: false })
    expect(stub.copies[0]?.size).toEqual([640, 360])
    const copyTexture = stub.createdTextures.find((t) => t.width === 640 && t.height === 360)
    expect(copyTexture?.format).toBe('rgba8unorm')
    const bindGroupsAfterFirst = stub.bindGroups.length

    for (let i = 0; i < 5; i++) expect(drawOnce(mat).groups).toEqual(first.groups)
    expect(stub.copies.length).toBe(1)

    watched.present()
    expect(drawOnce(mat).groups).toEqual(first.groups)
    expect(drawOnce(mat).groups).toEqual(first.groups)
    expect(stub.copies.length).toBe(2)
    expect(stub.bindGroups.length).toBe(bindGroupsAfterFirst)

    watched.resize(1280, 720)
    watched.present()
    const resized = drawOnce(mat)
    expect(stub.copies.at(-1)?.size).toEqual([1280, 720])
    expect(resized.groups[0]).not.toBe(first.groups[0])
    expect(copyTexture?.destroyed).toBe(true)

    mat.dispose()
    expect(stub.createdTextures.find((t) => t.width === 1280 && t.height === 720)?.destroyed).toBe(true)
    expect(watched.pendingCallbacks()).toBe(0)
    stub.renderer.dispose()
  })

  it('falls back without a video-copy source, keeps the last picture while the video cannot be copied, and warns once per failure', async () => {
    let copyFails = false
    const stub = stubRenderer({ shouldThrowCopy: () => copyFails })
    const watched = makeWatchedVideo()
    let source: HTMLVideoElement | null = null
    const driver = createDynamicManifestDriver(makeTestManifest('copy-transparent'), [
      { kind: 'video-copy', textureBinding: 5, samplerBinding: 4, getSource: () => source },
    ])
    const mat = driver.factory.create(stub.renderer)
    await mat.ready

    const empty = drawOnce(mat)
    expect(empty.pipeline).not.toBeNull()
    expect(stub.copies.length).toBe(0)
    const transparent = stub.createdTextures.find((t) => t.width === 1 && t.height === 1 && t.usage === 0x04)
    expect(transparent).toBeDefined()

    source = watched.video
    const playing = drawOnce(mat)
    expect(playing.groups[0]).not.toBe(empty.groups[0])
    expect(stub.copies.length).toBe(1)

    watched.setReadyState(1)
    watched.present()
    expect(drawOnce(mat).groups).toEqual(playing.groups)
    expect(stub.copies.length).toBe(1)

    watched.setReadyState(4)
    copyFails = true
    const warnings: string[] = []
    const origWarn = console.warn
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '))
    }
    try {
      expect(drawOnce(mat).groups).toEqual(playing.groups)
      expect(drawOnce(mat).groups).toEqual(playing.groups)
    } finally {
      console.warn = origWarn
    }
    expect(warnings.length).toBe(1)
    expect(warnings[0]).toContain('copyExternalImageToTexture failed (OperationError)')

    copyFails = false
    drawOnce(mat)
    expect(stub.copies.length).toBe(2)

    const posterView = asGpu<GPUTextureView>({ label: 'poster' })
    let posterSource: HTMLVideoElement | null = null
    const withPoster = createDynamicManifestDriver(
      makeTestManifest('copy-primary'),
      [{ kind: 'video-copy', textureBinding: 5, getSource: () => posterSource }],
      {
        fallback: createDynamicManifestDriver(makeTestManifest('copy-poster'), [
          { textureBinding: 5, getView: () => posterView },
        ]),
      },
    )
    const posterMat = withPoster.factory.create(stub.renderer)
    await posterMat.ready
    expect(drawOnce(posterMat).pipeline?.label).toContain('copy-poster')
    posterSource = makeWatchedVideo().video
    expect(drawOnce(posterMat).pipeline?.label).toContain('copy-primary')

    posterMat.dispose()
    mat.dispose()
    stub.renderer.dispose()
  })

  it('copies a VideoFrame source once per frame object, and an element without requestVideoFrameCallback on every draw', async () => {
    const stub = stubRenderer()
    const frameA = asGpu<VideoFrame>({ codedWidth: 64, codedHeight: 32, displayWidth: 64, displayHeight: 32 })
    const frameB = asGpu<VideoFrame>({ codedWidth: 64, codedHeight: 32, displayWidth: 64, displayHeight: 32 })
    let frame = frameA
    const frameDriver = createDynamicManifestDriver(makeTestManifest('copy-frames'), [
      { kind: 'video-copy', textureBinding: 5, getSource: () => frame },
    ])
    const frameMat = frameDriver.factory.create(stub.renderer)
    await frameMat.ready
    drawOnce(frameMat)
    drawOnce(frameMat)
    expect(stub.copies.map((c) => c.source.source)).toEqual([frameA])
    frame = frameB
    drawOnce(frameMat)
    drawOnce(frameMat)
    expect(stub.copies.map((c) => c.source.source)).toEqual([frameA, frameB])

    const plainVideo = makeVideoDouble(4, 320, 180)
    const plainDriver = createDynamicManifestDriver(makeTestManifest('copy-plain'), [
      { kind: 'video-copy', textureBinding: 5, getSource: () => plainVideo },
    ])
    const plainMat = plainDriver.factory.create(stub.renderer)
    await plainMat.ready
    drawOnce(plainMat)
    drawOnce(plainMat)
    drawOnce(plainMat)
    expect(stub.copies.filter((c) => c.source.source === plainVideo).length).toBe(3)

    frameMat.dispose()
    plainMat.dispose()
    stub.renderer.dispose()
  })
})
