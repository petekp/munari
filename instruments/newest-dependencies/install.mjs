// Which releases install — all of them together when npm accepts that, else
// the largest set it does accept. Packages that must move together, such as a
// new major of react and react-dom, are refused one at a time.

/** Every way to keep `size` of `items`, in their order. */
function subsets(items, size) {
  if (size === 0) return [[]]
  return items.flatMap((item, i) => subsets(items.slice(i + 1), size - 1).map((rest) => [item, ...rest]))
}

/**
 * `install` answers 'installed', 'refused' or 'not served' for the releases it
 * is given, and leaves what it installed in place. A release not served yet
 * ends the search: the next run tries again.
 */
export function largestInstallable(releases, install) {
  for (let size = releases.length; size > 0; size--) {
    for (const accepted of subsets(releases, size)) {
      const answer = install(accepted)
      if (answer === 'installed') return { accepted, refused: releases.filter((r) => !accepted.includes(r)) }
      if (answer === 'not served') return { accepted: [], refused: [] }
    }
  }
  return { accepted: [], refused: releases }
}
