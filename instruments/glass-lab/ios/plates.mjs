// Optical probes — the validation plate stays out of profile development.
import { readFileSync } from 'node:fs'
import path from 'node:path'

export function plate(spec, name) {
  if (!['phase', 'steps', 'tones', 'discs', 'validation'].includes(name)) throw Error('Unknown plate')
  const validation = name === 'validation'
  const sizes = validation
    ? [
        [224, 66],
        [106, 106],
        [318, 84],
        [188, 42],
        [78, 78],
        [288, 74],
      ]
    : [
        [260, 44],
        [286, 72],
        [336, 108],
        [276, 44],
        [294, 72],
        [340, 108],
      ]
  const objects = sizes.map(([width, height], i) => ({
    key: 'row' + i,
    x: validation ? [150, 257, 182, 265, 176, 212][i] : 201,
    y: 100 + i * 136,
    width: name === 'discs' ? height : width,
    height,
    ios: i < 3 ? 'Clear' : 'Regular',
    web: i < 3 ? 'Liquid' : 'Satin',
  }))
  return { ...spec, plate: name, cropHeight: 132, objects }
}

export async function drawPlate(page, root, output, config) {
  const { width, height, scale, objects, plate } = config
  await page.setViewport({ width, height, deviceScaleFactor: scale })
  const photo =
    plate === 'validation'
      ? readFileSync(path.join(root, 'apps/lab/src/scenes/quick-settings/peak.webp')).toString('base64')
      : ''
  await page.setContent('<body style="margin:0"><canvas></canvas></body>')
  await page.evaluate(
    async ({ width, height, scale, objects, plate, photo }) => {
      const canvas = document.querySelector('canvas')
      canvas.width = width * scale
      canvas.height = height * scale
      canvas.style.width = width + 'px'
      canvas.style.height = height + 'px'
      const c = canvas.getContext('2d', { alpha: false })
      c.scale(scale, scale)
      for (const [i, row] of objects.entries()) {
        const y = row.y
        const rect = (col, x, w, t = -68, h = 136) => {
          c.fillStyle = col
          c.fillRect(x, y + t, w, h)
        }
        if (plate === 'tones') {
          const colors = ['#000000', '#666666', '#aaaaaa', '#ffffff']
          colors.forEach((col, j) => rect(col, (j - 2) * 68 + 201, 68))
        } else if (plate === 'phase' || plate === 'discs') {
          const data = c.createImageData(width * scale, 136 * scale)
          for (let j = 0; j < data.data.length; j += 4) {
            const x = (((j / 4) % canvas.width) + 0.5) / scale - 201
            const v = (Math.floor(j / 4 / canvas.width) + 0.5) / scale - 68
            const grey = plate === 'discs' ? 128 + 1.8 * v : 128 + 82 * Math.sin(2 * Math.PI * (x / 64 + v / 104))
            data.data.set([grey, grey, grey, 255], j)
          }
          c.putImageData(data, 0, (y - 68) * scale)
        } else if (plate === 'steps') {
          const palette = [
            ['#101010', '#fafafa'],
            ['#444444', '#bdbdbd'],
            ['#e8411c', '#1643d1'],
          ][i % 3]
          rect(palette[0], 0, 201)
          rect(palette[1], 201, 201)
        } else if (i === 0 || i === 3) {
          rect('#27242f', 0, 402)
          for (const dx of [-75, -44, -13, 12, 31, 68]) rect('#faf4db', row.x + dx, i === 0 ? 3 : 7)
          rect('#ea6751', 0, 402, -11, 2)
        } else if (i === 1) {
          rect('#faf7f1', 0, 402)
          c.fillStyle = '#191919'
          c.font = '20px Georgia'
          for (let n = -2; n <= 2; n++) c.fillText('Daylight falls across the book on the windowsill.', 9, y + 6 + n * 25)
        } else if (i === 2) {
          rect('#192126', 0, 402)
          c.fillStyle = '#ccfab2'
          c.font = 'bold 75px Arial'
          c.fillText('08:42 AM', 28, y + 25)
        } else if (i === 4) {
          rect('#bb427e', 0, 402)
          c.fillStyle = '#ffd06d'
          c.beginPath()
          c.moveTo(115, y - 68)
          c.lineTo(238, y + 68)
          c.lineTo(402, y + 68)
          c.lineTo(402, y - 68)
          c.fill()
        } else {
          const image = new Image()
          image.src = 'data:image/webp;base64,' + photo
          await image.decode()
          c.drawImage(image, 0, image.height * 0.29, image.width, image.height * 0.38, 0, y - 68, 402, 136)
        }
      }
    },
    { width, height, scale, objects, plate, photo },
  )
  await page.screenshot({ path: path.join(output, 'backdrop.png') })
  await page.setContent('<body style="margin:0"></body>')
  await page.screenshot({ path: path.join(output, 'symbols.png'), omitBackground: true })
}
