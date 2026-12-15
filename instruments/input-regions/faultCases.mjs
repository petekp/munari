// Input region fault cases — the per-case verdicts of one run, for the fault
// report (faultReport.mjs).
//
// A throw stops the run in the last case compared, whose checks follow its
// compare. The next case's setup also runs before its compare, so a throw
// there counts against the case before it, with a failure that is not that
// case's own. Page errors are their own case: the run checks them only at its
// end, so a fault that throws earlier would otherwise hide them.

export function regionFaultCases(results, failedIndex, failedCase, pageErrors) {
  const passed = results.filter((_, index) => !(failedCase && index === failedIndex)).map((result) => ({ label: result.name, failure: null }))
  return [...passed, ...(failedCase ? [failedCase] : []), { label: 'page errors', failure: pageErrors.length ? pageErrors.join('; ') : null }]
}
