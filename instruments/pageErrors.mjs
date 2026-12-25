// Page errors — what a browser check records as its page failing.
//
// The GPU gates name each error's source, and their planted faults match on
// that text. The other runners record the bare text and skip Chrome's console
// line for a failed load, which names no URL. A runner that judges loads
// records the request itself with `collectRequestErrors`.

/** Records `page`'s uncaught and console errors, each labelled with its source. */
export function watchPageErrors(page, errors = [], onError) {
  const record = (message) => {
    errors.push(message)
    onError?.(message)
  }
  page.on('pageerror', (error) => record(`pageerror: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') record(`console.error: ${message.text()}`)
  })
  return errors
}

/** Records `page`'s uncaught and console errors as bare text, without failed loads. */
export function collectPageErrors(page, errors = []) {
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) errors.push(message.text())
  })
  return errors
}

/** Records each request of `page` that fails or returns an error status, except the favicon. */
export function collectRequestErrors(page, errors) {
  const isFavicon = (url) => new URL(url).pathname === '/favicon.ico'
  page.on('response', (response) => {
    if (response.status() >= 400 && !isFavicon(response.url())) errors.push(`HTTP ${response.status()} ${response.url()}`)
  })
  page.on('requestfailed', (request) => {
    if (!isFavicon(request.url())) errors.push(`${request.failure()?.errorText} ${request.url()}`)
  })
}
