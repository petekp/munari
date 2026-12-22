// The stress results plugin — saves what the open stress page reports, so
// whoever serves the page can read a run from another terminal.
//
// The page reports before each section and once the run ends
// (stressReport.ts). Each report replaces `stress-results.json` in Vite's
// cache folder, so a page that froze or crashed leaves the section it was in.
// The dev server prints one line when a run ends. A build has no dev server,
// so the deployed page reports nothing.

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import { STRESS_REPORT_EVENT, type StressReport } from './stressReport.ts'

function summaryOf({ results }: StressReport): string {
  const count = (verdict: string) => results.filter((result) => result.verdict === verdict).length
  const failed = results.filter((result) => result.verdict === 'fail').map((result) => result.id)
  return `${count('pass')} passed, ${failed.length} failed${failed.length > 0 ? ` (${failed.join(', ')})` : ''}, ${count('unverified')} not fully checked, ${count('skip')} skipped`
}

export function stressResults(): Plugin {
  return {
    name: 'munari-stress-results',
    apply: 'serve',
    configureServer(server) {
      const { cacheDir, logger } = server.config
      const file = path.join(cacheDir, 'stress-results.json')
      server.ws.on(STRESS_REPORT_EVENT, (report: StressReport) => {
        mkdirSync(cacheDir, { recursive: true })
        writeFileSync(file, `${JSON.stringify({ receivedAt: new Date().toISOString(), ...report }, null, 2)}\n`)
        if (report.runningSection === null) logger.info(`[stress] run ended: ${summaryOf(report)}. ${file}`, { timestamp: true })
      })
    },
  }
}
