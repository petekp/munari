// Browser capability — whether Chrome can run a check, and what the check does
// when it cannot.
//
// A check that skips warns, as an annotation on GitHub Actions, and exits 0.
// Under STRICT_CAPABILITY=1 it exits 1, so a CI run that claims the capable
// path cannot pass without running it. Each check decides when to skip.

export function skipRun(name, reason) {
  const message = `${name} SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : message)
  process.exit(process.env.STRICT_CAPABILITY === '1' ? 1 : 0)
}

/** Asks a blank page whether `browser` has drawElementImage, and closes the page. */
export async function hasDrawElementImage(browser) {
  const page = await browser.newPage()
  const capable = await page.evaluate(() => 'drawElementImage' in document.createElement('canvas').getContext('2d'))
  await page.close()
  return capable
}
