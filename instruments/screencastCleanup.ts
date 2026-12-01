// Screencast cleanup — failures that keep their primary cause beside cleanup errors.
// A measurement that fails must say why, even when releasing its Chrome objects fails too.
// The recorder and the scorer own these handles; this module owns how they are released.
import { CDPSession, type JSHandle } from 'puppeteer-core'

export interface Failure {
  cause: unknown
}

export function finishCleanup(failure: Failure | null, cleanupErrors: readonly unknown[]): void {
  if (cleanupErrors.length > 0) {
    const errors = failure === null ? [...cleanupErrors] : [failure.cause, ...cleanupErrors]
    const cause = failure === null ? cleanupErrors[0] : failure.cause
    const descriptions = cleanupErrors.map(error => String(error)).join('; ')
    const message = failure === null ? `Cleanup failed: ${descriptions}` : `${String(cause)}; cleanup failed: ${descriptions}`
    throw new AggregateError(errors, message, { cause })
  }
  if (failure !== null) throw failure.cause
}

export async function releaseHandle<T>(handle: JSHandle<T>): Promise<void> {
  let failure: Failure | null = null
  try {
    const objectId = handle.remoteObject().objectId
    if (objectId !== undefined) {
      if (!('client' in handle) || !(handle.client instanceof CDPSession)) {
        throw new Error('The screencast handle has no owning Chrome protocol session')
      }
      // Puppeteer suppresses remote release errors; cleanup needs Chrome's response.
      await handle.client.send('Runtime.releaseObject', { objectId })
    }
  } catch (cause) {
    failure = { cause }
  }
  const cleanupErrors: unknown[] = []
  try { await handle.dispose() } catch (error) { cleanupErrors.push(error) }
  finishCleanup(failure, cleanupErrors)
}
