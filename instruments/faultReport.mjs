// Fault report — what one gate run observed, case by case, and the judgment
// of that run against the fault it served.
//
// The law: a gate run with FAULT_REPORT=<path> writes there the fault it
// served, by the name its declaration uses, and every case it ran with the
// failure that case showed, or null for a case that passed. A gate that stops
// at its first failure reports the cases it finished and the one that failed.
// The gate still exits as it would without the report, so each check a fault
// run makes is the check a clean run makes (faultRun.mjs says why). A gate may
// run only the cases its fault names, as gate:lab-interactions does.
//
// The judgment: the run exited 1, served the fault by name, and each case the
// fault names ran once and failed with the failure it declares, while no
// other case failed. Each control the fault lists in `passes` must also have
// run once, so a control dropped from the gate fails the judgment. So a check
// removed from the gate, or a named case that stopped running, fails the
// judgment, and so do a signal, a mistyped fault and a gate that caught
// something else. A fault that names no case, or declares no failure, fails
// it before any of that. A gate writes its report after its teardown, so a
// teardown that throws leaves no report and fails it too.
//
// Ownership: each gate builds its own case labels and failures; faultRun.mjs
// runs the gate; this module writes the report and judges it.

import { writeFileSync } from 'node:fs'

/** Writes the fault report when FAULT_REPORT names a path; `fault` is null on a clean run. */
export function writeFaultReport(fault, cases) {
  const target = process.env.FAULT_REPORT
  if (!target) return
  writeFileSync(target, `${JSON.stringify({ fault: fault || null, cases }, null, 2)}\n`)
}

/** Set on a check's result, or on the error it throws, to report its own cases in place of the one its caller would. JSON leaves it out. */
export const REPORT_CASES = Symbol('fault report cases')

/** The message a thrown value carries, for a case's failure. */
export const failureOf = (error) => (error instanceof Error ? error.message : String(error))

/**
 * Why a gate run did not catch `fault`, named `faultName`; empty when it did.
 * `exit` is the run's status or signal, `report` the parsed report or null.
 */
export function faultRunProblems({ faultName, fault, exit, report }) {
  if (!(fault.cases.length > 0 && fault.fails instanceof RegExp)) return [`${faultName} names no case or declares no failure, so a run proves nothing`]
  if (exit.status !== 1) return [`the gate ${exit.signal ? `was ended by ${exit.signal}` : `exited ${exit.status}`}; a gate that caught its fault exits 1`]
  if (report === null) return ['the gate exited 1 without a fault report, so nothing says which case failed or why']
  if (report.fault !== faultName) return [`the gate served the fault ${JSON.stringify(report.fault)}, not ${faultName}`]
  const problems = []
  for (const label of fault.cases) {
    const runs = report.cases.filter((entry) => entry.label === label)
    if (runs.length !== 1) {
      problems.push(`${label} ran ${runs.length} times, not once`)
      continue
    }
    const { failure } = runs[0]
    if (failure === null) problems.push(`${label} passed, so the gate did not catch the fault there`)
    else if (!fault.fails.test(failure)) problems.push(`${label}: ${failure}, not the declared failure ${fault.fails}`)
  }
  for (const label of fault.passes ?? []) {
    const runs = report.cases.filter((entry) => entry.label === label)
    if (runs.length !== 1) problems.push(`${label}, a case that must pass, ran ${runs.length} times, not once`)
  }
  for (const { label, failure } of report.cases) {
    if (!fault.cases.includes(label) && failure !== null) problems.push(`${label}: ${failure}, a case the fault does not name`)
  }
  return problems
}
