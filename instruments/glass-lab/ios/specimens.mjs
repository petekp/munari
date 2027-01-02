import { readFileSync } from 'node:fs'
import path from 'node:path'

export async function drawInputs(p, root, output, config) {
  const font = readFileSync(path.join(root, 'apps/lab/public/fonts/archivo-400-900-latin.woff2')).toString('base64')
  const sea = readFileSync(path.join(root, 'apps/lab/src/scenes/quick-settings/tide.webp')).toString('base64')
  const { width, height, scale, objects } = config
  const [pill, button, bar] = objects

  await p.setViewport({ width, height, deviceScaleFactor: scale })
  const b = objects[1].y - 123
  const c = objects[2].y - 123
  await p.setContent(`<html><meta charset="utf-8"><style>
  @font-face{font-family:Specimen;src:url(data:font/woff2;base64,${font});font-weight:400 900}
  html,body{padding:0;margin:0;background:#121315}
  .city{left:0;right:0;position:absolute;display:grid;place-items:center;height:156px;top:${pill.y - 78}px;font:555 78px/1 Specimen;letter-spacing:-.056em;color:#f3f3f1;white-space:nowrap}
  .city:before,.city:after{position:absolute;content:'';left:23px;right:23px;height:1px;background:#343537}
  .city:before{top:0}.city:after{bottom:0}
  .grid{position:absolute;left:0;top:${b}px;display:block}
  img{position:absolute;left:0;top:${c}px;height:280px;width:100%;object-fit:cover;object-position:50% 50%}
  </style><body>
  <div class="city">New York</div>
  <svg class="grid" viewBox="0 0 402 247" width="402" height="247">
    <rect width="402" height="247" fill="#163dd2"/>
    <defs><pattern id="grid" width="18" height="18" x="6" y="2" patternUnits="userSpaceOnUse"><path fill="none" stroke="#c9ecff" opacity=".63" stroke-width=".86" d="M0 0H18V18H0Z"/></pattern></defs>
    <rect width="402" height="247" fill="url(#grid)"/>
    ${Array.from({ length: 7 }, (_, i) => '<circle cx="142" cy="105" r="' + (27 + i * 13) + '" stroke="#d0efff" stroke-width="' + (i === 3 ? 1.7 : 0.7) + '" opacity=".9" fill="none"/>').join('')}
    <path fill="none" stroke="#c9ecff" stroke-width="1.3" d="M240 0v247M0 146H402"/>
  </svg>
  <img src="data:image/webp;base64,${sea}"/>
  </body></html>`)
  await p.evaluate(async () => {
    await document.fonts.ready
    await document.querySelector('img').decode()
  })
  await p.screenshot({ path: path.join(output, 'backdrop.png'), type: 'png' })
  const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">
  <g transform="translate(${button.x} ${button.y})"><path d="M-13 0H13M0-13V13" stroke-width="2.7"/></g>
  <g transform="translate(${bar.x} ${bar.y})" stroke-width="1.8">
    <g transform="translate(-70 0)"><path d="M-3 -3H-6.5Q-9-3-9 0V8Q-9 10.5 -6.5 10.5H6.5Q9 10.5 9 8V0Q9-3 6.5-3H3 M0 4V-11M-4.4-6.6L0 -11L4.4 -6.6"/></g>
    <path d="M0 9C-5 5.8-11 .6-11-4A5.6 5.6 0 0 1 0-5.2A5.6 5.6 0 0 1 11-4C11 .6 5 5.8 0 9Z"/>
    <g transform="translate(70 0)" fill="white" stroke="none"><circle r="2.1"/><circle r="2.1" cx="-8.5"/><circle r="2.1" cx="8.5"/></g>
  </g></svg>`
  await p.setContent('<html><style>body{margin:0;background:transparent}svg{display:block}</style>' + overlay + '</html>')
  await p.screenshot({ path: path.join(output, 'symbols.png'), omitBackground: true, type: 'png' })
  console.log('Backdrops prepared at', width * scale, height * scale)
}
