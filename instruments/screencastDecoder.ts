// Screencast decoder — turns a recorded image into pixels and the page frame it shows.
// Runs inside the page: createBrowserDecoder is serialized, and must not read
// module scope. The recorder uses it to find a page-frame endpoint, and the
// scorer to read every image it judges.
import type { ScreencastEncoding } from './screencastRecording.ts'

export interface DecodedImage {
  ctx: CanvasRenderingContext2D
  width: number
  height: number
}

export interface BrowserDecoder {
  decode(data: string, encoding: ScreencastEncoding): Promise<DecodedImage>
  pageFrame(image: DecodedImage): number | null
}

export function createBrowserDecoder(): BrowserDecoder {
  return {
    async decode(data, encoding) {
      const image = new Image()
      image.src = `data:image/${encoding};base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx || canvas.width === 0 || canvas.height === 0) throw new Error('A screencast image could not be decoded')
      ctx.drawImage(image, 0, 0)
      return { ctx, width: image.width, height: image.height }
    },
    pageFrame(image) {
      const scope = window.__screencastClock
      if (!scope) throw new Error('The screencast image has no owned page clock decoder')
      return scope.read(image.ctx, image.width / window.innerWidth, image.height / window.innerHeight)
    },
  }
}
