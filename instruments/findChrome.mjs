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

/** puppeteer.launch(options), with Chrome's output released so the runner exits once the browser closes. */
export async function launchChrome(options) {
  const browser = await puppeteer.launch(options)
  releaseOutput(browser.process())
  return browser
}
