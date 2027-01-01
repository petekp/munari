// Settle imports — a test file ends after the code it loads on demand.
//
// The law: no dynamic import is open when Vitest removes a file's environment.
// On 2026-12-31 `surfaceLanding.test.tsx` passed all its tests and still failed
// the run in 3 of 14 runs: the edge light code was loading when the file ended,
// the import failed, and `reportError` was gone with the fake browser.

import { afterAll, vi } from 'vitest'

afterAll(() => vi.dynamicImportSettled())
