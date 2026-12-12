// Cleanup failure — folds an error from closing a page, browser or server into
// the failure a genie gate already holds, so a cleanup error never hides the
// case's own failure and a gate that failed only in cleanup says so.

/** The failure after `cleanupError`: an AggregateError naming the first failure, then every cleanup error. */
export function includeCleanupFailure(failure, cleanupError) {
  const errors = failure?.cleanupErrors === undefined
    ? (failure === null ? [cleanupError] : [failure.error, cleanupError])
    : [...failure.cleanupErrors, cleanupError]
  const cleanupOnly = failure === null || failure.cleanupOnly === true
  return {
    error: new AggregateError(
      errors,
      cleanupOnly ? `Cleanup failed: ${errors.map(String).join('; ')}` : `${String(errors[0])}; cleanup failed: ${errors.slice(1).map(String).join('; ')}`,
      { cause: errors[0] },
    ),
    cleanupErrors: errors,
    cleanupOnly,
  }
}
