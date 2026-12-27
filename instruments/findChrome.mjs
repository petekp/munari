// Chrome lookup and launch — the one place a browser runner learns which
// executable to launch, and launches it.
//
// Every gate and probe in instruments/ calls this instead of keeping its own path
// list: gate:genie-shadow listed only the macOS path and stopped in CI with
// "Chrome was not found" (2026-12-01), because the hosted Linux runner installs
// Chrome at /usr/bin/google-chrome.
//
// A runner launches through launchChrome, never puppeteer.launch: puppeteer reads
// Chrome's stdout and stderr until they close, and Google Chrome on macOS starts
// GoogleUpdater and its crash handler with those pipes inherited. They outlive
// browser.close(), so a finished gate printed its verdict and then sat in Node,
// 2 of 3 parallel gate:lift-cover runs for 16 minutes on m2 (2026-12-12, Chrome
// 159), the same hang gate:handoff-fidelity showed after writing report.json.
// The Linux runner's Chrome has no updater, so CI never showed it.
//
// Puppeteer's launch `signal` closes the browser whenever it aborts. Six
// runners passed AbortSignal.timeout(15-60 s) to bound a stalled run, which
// also ended every healthy run longer than that, and the in-flight call
// reported the closed browser as something else: on m2 (2026-12-13)
// probe:light-opening on a 50 KB/s, 2 s latency network failed with
// "waitForFunction failed: frame got detached" 27 s after navigation. So
// launchChrome refuses `signal`: `timeout` bounds the launch, and
// `protocolTimeout` fails a stalled protocol call with an error that says so.
//
// Ubuntu 23.10 and later, the hosted CI runner included, block the user
// namespaces Chrome's sandbox needs, so Chrome on Linux exits with "No usable
// sandbox!" unless launched with --no-sandbox. Each runner once added the flag
// itself; probe:gpu-pad-transitions did not, and its first CI run never
// started Chrome (2026-12-13). launchChrome adds it on Linux for every runner.
//
// Chrome can start and never print its DevTools address: main run 49149421313
// (d847bbc2, 2026-12-13) failed browser-gates before any check ran, with
// "Timed out after 30000 ms while waiting for the WS endpoint URL to appear in
// stdout!" from frame-surface/run.mjs, and its rerun passed. That timeout says
// nothing about the code under test, so launchChrome launches once more after
// it, and after no other error. A check's own assertion is never retried.
//
// CI pins one Chrome version, PINNED_CHROME_VERSION in its workflows. findChrome once
// read only CHROME_PATH and the install paths, so on the runner 11 of 13
// gpu-gates steps launched the image's /usr/bin/google-chrome, 159.0.8154.58 when
// #356 ran (2026-12-17), while the BeginFrame recorders beside them launched
// chrome-headless-shell at the pinned 159.0.8154.107. Each CI job now installs
// Chrome for Testing at the pin and names it in CHROME_PATH, and installs
// chrome-headless-shell at the same pin for the recorders, which find it through
// requireHeadlessShell. Every other check runs full Chrome: the shell's old
// headless mode broke lines differently and reported a page behind another tab
// as focused, so gate:lab-interactions failed 3 of 3 runs there and passed 3 of
// 3 on Chrome for Testing (M2 amd64 container, 2026-12-19). When
// PINNED_CHROME_VERSION is set, launchChrome closes any browser whose version
// differs and throws, whichever executable the launch named. Unset, a check
// launches the developer's Chrome.
//
// tests/browserLookup.test.ts fails when another file under instruments/ names
// a Chrome install path or calls puppeteer.launch.

import { existsSync } from 'node:fs'
import puppeteer from 'puppeteer-core'

const INSTALL_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
]

const HEADLESS_SHELL_ENV = 'CHROME_HEADLESS_SHELL'

/** The chrome-headless-shell executable CHROME_HEADLESS_SHELL names, or undefined when it is unset. */
export function findHeadlessShell() {
  const shell = process.env[HEADLESS_SHELL_ENV]
  if (!shell) return undefined
  if (!existsSync(shell)) throw new Error(`${HEADLESS_SHELL_ENV} names ${JSON.stringify(shell)}, which does not exist`)
  return shell
}

/** Like findHeadlessShell, for a recorder that needs BeginFrame control, which only chrome-headless-shell offers. */
export function requireHeadlessShell(recorder) {
  const shell = findHeadlessShell()
  if (!shell) {
    throw new Error(
      `${recorder} records with BeginFrame control on Linux, which only chrome-headless-shell offers. ` +
        `Set ${HEADLESS_SHELL_ENV} to its executable: in CI the job's "Install the pinned Chrome" step sets it; locally, run ` +
        '`npx @puppeteer/browsers install chrome-headless-shell@<your Chrome version>`.',
    )
  }
  return shell
}

/** CHROME_PATH when set, else the first install path that exists. Undefined when none does. */
export function findChrome() {
  const override = process.env.CHROME_PATH
  if (override) return override
  return INSTALL_PATHS.find((candidate) => existsSync(candidate))
}

/** Like findChrome, for a runner that cannot continue without a browser. */
export function requireChrome() {
  const chrome = findChrome()
  if (!chrome) throw new Error('Chrome was not found; set CHROME_PATH to its executable')
  return chrome
}

const PINNED_VERSION_ENV = 'PINNED_CHROME_VERSION'

/**
 * Throws when PINNED_CHROME_VERSION is set and `browserVersion`, as browser.version() reports it
 * ("Chrome/159.0.8154.107" or "HeadlessChrome/159.0.8154.107"), names another version.
 */
export function requirePinnedVersion(browserVersion, executable) {
  const pinned = process.env[PINNED_VERSION_ENV]
  if (!pinned) return
  const launched = browserVersion.slice(browserVersion.indexOf('/') + 1)
  if (launched !== pinned) {
    throw new Error(`launchChrome: ${executable} is ${browserVersion}, and ${PINNED_VERSION_ENV} pins ${pinned}`)
  }
}

const reportedExecutables = new Set()

/** Let `child`'s stdout and stderr stay open without keeping Node running: a process Chrome started may hold them after Chrome exits. */
export function releaseOutput(child) {
  child?.stdout?.unref()
  child?.stderr?.unref()
}

// Puppeteer's error when Chrome started but never printed its DevTools address within the launch timeout.
const isLaunchTimeout = (error) => error?.name === 'TimeoutError' && /waiting for the WS endpoint URL/.test(error.message)
const LAUNCH_ATTEMPTS = 2

/**
 * puppeteer.launch(options), with --no-sandbox added on Linux and Chrome's output released so the runner exits once
 * the browser closes. When PINNED_CHROME_VERSION is set, a browser of any other version is closed and the launch throws.
 * Bound the launch with `timeout` and a stalled call with `protocolTimeout`; `signal` is refused.
 * A launch that times out before Chrome prints its DevTools address is tried once more; any other error is thrown.
 * The first launch of each executable in a process prints its version and path to stderr.
 */
export async function launchChrome(options) {
  if (options?.signal) throw new Error('launchChrome: a launch signal closes the browser whenever it aborts, so it caps the whole run; pass timeout (ms) to bound the launch and protocolTimeout (ms) to bound a stalled call')
  const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : []
  for (let attempt = 1; ; attempt++) {
    let browser
    try {
      browser = await puppeteer.launch({ ...options, args: [...(options?.args ?? []), ...sandbox] })
    } catch (error) {
      if (attempt >= LAUNCH_ATTEMPTS || !isLaunchTimeout(error)) throw error
      console.warn(`launchChrome: attempt ${attempt} of ${LAUNCH_ATTEMPTS}: ${error.message}`)
      continue
    }
    releaseOutput(browser.process())
    const executable = browser.process()?.spawnfile ?? options?.executablePath
    try {
      const version = await browser.version()
      if (!reportedExecutables.has(executable)) {
        reportedExecutables.add(executable)
        console.warn(`launchChrome: ${version} at ${executable}`)
      }
      requirePinnedVersion(version, executable)
    } catch (error) {
      await browser.close()
      throw error
    }
    return browser
  }
}

// A viewport override can report the requested ratio even when Chrome
// rasterizes the background at another scale. Read the launch scale first.
export async function launchPixelChrome(deviceScaleFactor, options) {
  const browser = await launchChrome({
    ...options,
    defaultViewport: null,
    args: [...(options.args ?? []), `--force-device-scale-factor=${deviceScaleFactor}`],
  })
  try {
    const [page] = await browser.pages()
    const scale = await page.evaluate(() => window.devicePixelRatio)
    if (scale !== deviceScaleFactor) throw new Error(`Chrome launched at ${scale}×, expected ${deviceScaleFactor}×`)
    return browser
  } catch (error) {
    await browser.close()
    throw error
  }
}
