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

/** CHROME_PATH when set, else the first install path that exists. Undefined when neither does. */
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
 * the browser closes. Bound the launch with `timeout` and a stalled call with `protocolTimeout`; `signal` is refused.
 * A launch that times out before Chrome prints its DevTools address is tried once more; any other error is thrown.
 */
export async function launchChrome(options) {
  if (options?.signal) throw new Error('launchChrome: a launch signal closes the browser whenever it aborts, so it caps the whole run; pass timeout (ms) to bound the launch and protocolTimeout (ms) to bound a stalled call')
  const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : []
  for (let attempt = 1; ; attempt++) {
    try {
      const browser = await puppeteer.launch({ ...options, args: [...(options?.args ?? []), ...sandbox] })
      releaseOutput(browser.process())
      return browser
    } catch (error) {
      if (attempt >= LAUNCH_ATTEMPTS || !isLaunchTimeout(error)) throw error
      console.warn(`launchChrome: attempt ${attempt} of ${LAUNCH_ATTEMPTS}: ${error.message}`)
    }
  }
}
