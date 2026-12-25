// Demo frame stand-in — the answer the site shell checks give each demo
// frame: a page that only announces it is ready. Those checks measure the
// shell around a demo, never the demo itself.

// siteOpening.ts keeps the shell inert under its cover until the frame says this.
const READY_FRAME = "<!doctype html><script>parent.postMessage('munari-lab:page-ready', location.origin)</script>"

export async function answerDemoFrames(page) {
  await page.setRequestInterception(true)
  page.on('request', (request) => {
    const demoFrame = request.isNavigationRequest() && request.frame() !== page.mainFrame()
    if (demoFrame) request.respond({ status: 200, contentType: 'text/html', body: READY_FRAME })
    else request.continue()
  })
}
