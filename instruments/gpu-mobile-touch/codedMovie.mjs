import { execFileSync } from 'node:child_process'

export function writeCodedMovie(source, output, { colorPatch = false } = {}) {
  const filters = [
    'fps=24',
    'scale=320:180',
    'setsar=1',
    'drawbox=x=0:y=0:w=320:h=32:color=black:t=fill',
    'drawbox=x=0:y=0:w=40:h=32:color=white:t=fill',
  ]
  for (let bit = 0; bit < 6; bit++) {
    filters.push(
      `drawbox=x=${40 * (bit + 1)}:y=0:w=40:h=32:color=white:t=fill:enable='mod(floor(n/${2 ** bit}),2)'`,
    )
  }
  if (colorPatch) filters.push('drawbox=x=232:y=50:w=64:h=40:color=0x209cd8:t=fill')
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-i',
    source,
    '-t',
    '8',
    '-an',
    '-vf',
    filters.join(','),
    '-c:v',
    'libx264',
    '-threads',
    '2',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    output,
  ])
}
