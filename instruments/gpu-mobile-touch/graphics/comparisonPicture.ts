export function makePictureReader() {
  const image = document.createElement('canvas')
  image.width = 64
  image.height = 36
  const context = image.getContext('2d', { willReadFrequently: true })
  if (!context) throw Error('Movie pixels unavailable')
  return (
    videos: HTMLVideoElement[],
    canvas: HTMLCanvasElement | null,
    counters: number[],
    list: HTMLElement,
  ) => {
    const view = list.getBoundingClientRect()
    const frame = canvas?.getBoundingClientRect()
    return videos.flatMap((video, row) => {
      const r = video.getBoundingClientRect()
      if (r.top < view.top || r.bottom > view.bottom || video.readyState < 2) return []
      context.clearRect(0, 0, 64, 36)
      if (canvas && frame) {
        const sx = canvas.width / frame.width,
          sy = canvas.height / frame.height
        context.drawImage(
          canvas,
          (r.x - frame.x) * sx,
          (r.y - frame.y) * sy,
          r.width * sx,
          r.height * sy,
          0,
          0,
          64,
          36,
        )
      } else context.drawImage(video, 0, 0, 64, 36)
      const data = context.getImageData(0, 0, 64, 36).data
      const cells = Array.from({ length: 8 }, (_, i) => {
        const offset = 4 * (3 * 64 + 4 + 8 * i)
        const rgb = data.slice(offset, offset + 3)
        return Math.min(...rgb) > 175 ? 1 : Math.max(...rgb) < 70 ? 0 : -1
      })
      const code =
        cells[0] === 1 && cells[7] === 0 && !cells.includes(-1)
          ? cells.slice(1, 7).reduce<number>((a, b, i) => a + b * 2 ** i, 0)
          : null
      const i = 4 * (14 * 64 + 52)
      const [red = 0, green = 0, blue = 0, alpha = 0] = data.slice(i, i + 4)
      let color = 'unknown'
      if (alpha > 215 && blue > green + 15 && green > red + 25) color = 'blue'
      if (alpha > 215 && red > green + 10 && green > blue + 12) color = 'amber'
      return [{ row, source: counters[row] ?? 0, code, color }]
    })
  }
}
