// Chrome lookup — the one place a browser runner learns which executable to launch.
// Every gate and probe in instruments/ calls this instead of keeping its own path
// list: gate:genie-shadow listed only the macOS path and stopped in CI with
// "Chrome was not found" (2026-12-01), because the hosted Linux runner installs
// Chrome at /usr/bin/google-chrome. tests/boundary.test.ts fails when another
// file under instruments/ names a Chrome install path.

import { existsSync } from 'node:fs'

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
