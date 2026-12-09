// Recording attempts — how gate:handoff-fidelity retries a recording it refused.
//
// The law: a recording refused as incomplete (IncompleteScreencastError: a
// skipped page frame, an unreadable clock strip) is missing evidence, not a
// failed handoff, so it is recorded again, up to `attempts` times. A recording
// refused on every attempt fails with the refusal named and every attempt's
// reason. Any other error fails at once: a handoff that never settles or a
// page that throws is a result, and recording it again could hide it.
//
// Each refusal is kept on the report row, so a run's refusal rate per attempt
// can be read from report.json. On m2's screencast recorder, 2 of 114
// attempts were refused in the 2026-12-08 full run, and scene/logo-still
// native dpr2 was refused on 3 attempts in a row the same day.
//
// run.mjs owns the recording; this module owns only the retry decision.

import { IncompleteScreencastError } from '../screencastCoverage.ts'

export type AttemptOutcome<T> =
  | { readonly value: T; readonly refusals: readonly string[] }
  | { readonly error: string; readonly refused: boolean; readonly refusals: readonly string[] }

/** Records until an attempt is not refused, at most `attempts` times; `log` receives one line per failed attempt. */
export async function recordAttempts<T>(record: () => Promise<T>, attempts: number, log: (line: string) => void): Promise<AttemptOutcome<T>> {
  if (!Number.isInteger(attempts) || attempts < 1) throw new Error(`attempts must be a whole number of at least 1; got ${attempts}`)
  const refusals: string[] = []
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return { value: await record(), refusals }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!(error instanceof IncompleteScreencastError)) {
        log(`attempt ${attempt} failed: ${message}`)
        return { error: message, refused: false, refusals }
      }
      refusals.push(message)
      log(`attempt ${attempt} refused as incomplete${attempt < attempts ? ', retrying' : ''}: ${message}`)
    }
  }
  return { error: `refused as incomplete on all ${attempts} attempts: ${refusals.join('; ')}`, refused: true, refusals }
}

/** The fields an outcome sets on its report row (report.ts, ReportRow). */
export const reportFields = <T>(outcome: AttemptOutcome<T>) =>
  'value' in outcome ? { handoffs: outcome.value, refusals: outcome.refusals } : { error: outcome.error, refused: outcome.refused, refusals: outcome.refusals }
