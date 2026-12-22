// Temporary: which launch gives Firefox a WebGL 2 context on the hosted runner.
import { firefox } from 'playwright-core'

const headless = !process.env.DISPLAY
for (const force of [false, true]) {
  const browser = await firefox.launch({ headless, firefoxUserPrefs: force ? { 'webgl.force-enabled': true } : {} })
  const page = await browser.newPage()
  const got = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    let why = ''
    canvas.addEventListener('webglcontextcreationerror', (event) => { why = event.statusMessage })
    const gl = canvas.getContext('webgl2')
    return gl ? `context, ${gl.getParameter(gl.RENDERER)}` : `null, ${why}`
  })
  console.log(`probe headless=${headless} force-enabled=${force}: ${got}`)
  await browser.close()
}
