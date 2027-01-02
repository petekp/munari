// Optical probes — one shared backdrop per comparison.
import { readFileSync } from 'node:fs'
import path from 'node:path'

export function plate(spec, name) {
  if (
    !['phase', 'steps', 'tones', 'discs', 'validation', 'lighting', 'novel', 'exterior', 'frequency', 'transfer'].includes(
      name,
    )
  )
    throw Error('Unknown plate')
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
  if (name === 'novel') sizes.splice(0, 6, [144, 58], [92, 92], [270, 56], [250, 86], [124, 52], [82, 82])
  if (name === 'transfer') sizes.splice(0, 6, [168, 50], [68, 68], [296, 94], [104, 104], [306, 62], [190, 54])
  const objects = sizes.map(([width, height], i) => ({
    key: 'row' + i,
    x:
      name === 'transfer'
        ? [212, 254, 175, 111, 192, 242][i]
        : name === 'novel'
          ? [244, 95, 196, 159, 232, 153][i]
          : validation
            ? [150, 257, 182, 265, 176, 212][i]
            : 201,
    y: 100 + i * 136,
    width: name === 'lighting' || name === 'discs' ? height : width,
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
    plate === 'novel' || plate === 'validation' || plate === 'transfer'
      ? readFileSync(
          path.join(
            root,
            'apps/lab/src/scenes/quick-settings/',
            plate === 'transfer' ? 'tide.webp' : plate === 'novel' ? 'coast.webp' : 'peak.webp',
          ),
        ).toString('base64')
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
        const patterns = {
          async transfer() {
            c.save()
            c.beginPath()
            c.rect(0, y - 68, 402, 136)
            c.clip()
            if (i === 1 || i === 5) {
              const image = new Image()
              image.src = 'data:image/webp;base64,' + photo
              await image.decode()
              c.drawImage(
                image,
                0,
                image.height * (i === 1 ? 0.34 : 0.58),
                image.width * 0.62,
                image.height * 0.31,
                0,
                y - 68,
                402,
                136,
              )
            } else if (i === 2 || i === 3) {
              rect('#523044', 0, 402)
              for (let n = 1; n < 14; n++) {
                c.strokeStyle = n % 2 ? '#ffce86' : '#c6edf4'
                c.lineWidth = (n % 3) + 1
                c.beginPath()
                c.arc(row.x - 18, y + 25, n * 11, 0, Math.PI * 2)
                c.stroke()
              }
            } else {
              rect(i === 0 ? '#e7edf8' : '#191d30', 0, 402)
              c.fillStyle = i === 0 ? '#234176' : '#efd9a8'
              c.font = 'bold 42px Georgia'
              c.fillText('Architecture', row.x - 130, y + 12)
            }
            c.restore()
          },
          frequency() {
            rect('#191919', 0, 402)
            for (let n = 0; n < 4; n++) {
              const pitch = [6, 12, 20, 36][n]
              for (let dx = 0; dx < 72; dx += pitch) rect('#eaeaea', 57 + 72 * n + dx, pitch / 2)
            }
          },
          exterior() {
            rect('#202020', 0, width)
            for (const [index, gap] of [0, 4, 9, 14].entries()) {
              const x = 53 + index * 74
              rect('#fafafa', x, 74, -row.height / 2 - gap - 4, 4)
              rect('#eee', x, 74, 0, 68)
              rect('#151515', x, 74, row.height / 2 + gap, 4)
            }
          },
          lighting() {
            rect(['#141414', '#858585', '#d2d2d2'][i % 3], 0, width)
          },
          async novel() {
            if (i === 0 || i === 4) {
              rect(i === 0 ? '#172938' : '#e7e5e1', 0, width)
              c.fillStyle = i === 0 ? '#ffecca' : '#161616'
              c.font = 'bold 23px Arial'
              for (let n = -1; n <= 1; n++) c.fillText('15:45    Platform 3    Zürich Flughafen', 13, y + 8 + n * 29)
            } else if (i === 2 || i === 5) {
              const image = new Image()
              image.src = 'data:image/webp;base64,' + photo
              await image.decode()
              c.drawImage(
                image,
                0,
                image.height * (i === 2 ? 0.14 : 0.48),
                image.width,
                image.height * 0.32,
                0,
                y - 68,
                402,
                136,
              )
            } else {
              rect('#273949', 0, width)
              c.save()
              c.translate(row.x, y)
              c.rotate(0.43)
              for (let n = -12; n <= 12; n++) rect(n % 2 ? '#eb9878' : '#87cbce', n * 14, 4, -y - 200, 400)
              c.restore()
            }
          },
          tones() {
            const colors = ['#000000', '#666666', '#aaaaaa', '#ffffff']
            colors.forEach((col, j) => rect(col, (j - 2) * 68 + 201, 68))
          },
          wave() {
            const data = c.createImageData(width * scale, 136 * scale)
            for (let j = 0; j < data.data.length; j += 4) {
              const x = (((j / 4) % canvas.width) + 0.5) / scale - 201
              const v = (Math.floor(j / 4 / canvas.width) + 0.5) / scale - 68
              const grey = plate === 'discs' ? 128 + 1.8 * v : 128 + 82 * Math.sin(2 * Math.PI * (x / 64 + v / 104))
              data.data.set([grey, grey, grey, 255], j)
            }
            c.putImageData(data, 0, (y - 68) * scale)
          },
          steps() {
            const palette = [
              ['#101010', '#fafafa'],
              ['#444444', '#bdbdbd'],
              ['#e8411c', '#1643d1'],
            ][i % 3]
            rect(palette[0], 0, 201)
            rect(palette[1], 201, 201)
          },
          async validation() {
            if (i === 0 || i === 3) {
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
          },
        }
        const key = plate === 'phase' || plate === 'discs' ? 'wave' : plate
        await patterns[key]()
      }
    },
    { width, height, scale, objects, plate, photo },
  )
  await page.screenshot({ path: path.join(output, 'backdrop.png') })
  await page.setContent('<body style="margin:0"></body>')
  await page.screenshot({ path: path.join(output, 'symbols.png'), omitBackground: true })
}
