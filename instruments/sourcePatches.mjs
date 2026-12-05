// Probe source patches — the exact text a probe's Vite plugin replaces, declared as data.
// A probe that edits source declares each edit's marker here, so
// sourcePatches.test.ts can check every marker against the file it targets
// before any browser runs. Probes whose inline markers drifted unnoticed:
// surface-frames after renderer init moved to surfaceRendererFactory.ts
// (2026-11-29), glass-performance (2026-12-01) and paired-capture.
// The probe applies the same declaration at serve time, so the test and the
// run cannot disagree about a marker.
//
// A patch is { probe, file, served?, prefix?, edits }:
//   file    repo-relative path of the file the edits apply to
//   served  markers match Vite's served JavaScript, not the file's source text
//   prefix  text put before the file's text; prefixFor(context) when it depends on the run
//   edits   [{ marker, replacement, count?, when? }], applied in order;
//           each marker must occur exactly count times (default 1) in the
//           text left by earlier edits; replacementFor(context) replaces
//           replacement when the text depends on the run; when(context) === false
//           skips the edit at run time and never in the test
import assert from 'node:assert/strict'

export function patchesForFile(patches, id) {
  const file = id.split('?')[0]
  return patches.filter(patch => file.endsWith('/' + patch.file))
}

export function patchProblems(patch, source, context = {}, { ignoreWhen = false } = {}) {
  const problems = []
  const prefix = patch.prefixFor ? patch.prefixFor(context) : patch.prefix ?? ''
  let text = prefix + source
  for (const edit of patch.edits) {
    if (!ignoreWhen && edit.when && !edit.when(context)) continue
    const expected = edit.count ?? 1
    const found = text.split(edit.marker).length - 1
    if (found !== expected) {
      problems.push(`${patch.probe}: marker ${JSON.stringify(edit.marker)} occurs ${found} times in ${patch.file}, expected ${expected}`)
      continue
    }
    const replacement = edit.replacementFor ? edit.replacementFor(context) : edit.replacement
    text = text.replaceAll(edit.marker, () => replacement)
  }
  return { text, problems }
}

export function applySourcePatches(patches, id, source, context = {}) {
  const matching = patchesForFile(patches, id)
  if (matching.length === 0) return null
  let text = source
  for (const patch of matching) {
    const result = patchProblems(patch, text, context)
    assert.deepEqual(result.problems, [], 'Probe source patch no longer applies')
    text = result.text
  }
  return text
}

// Vite runs a plugin without `enforce` after its own TypeScript and JSX transform,
// so served patches see the JavaScript their markers were written against.
export function sourcePatchPlugin(name, patches, context = () => ({})) {
  const served = patches.filter(patch => patch.served).length
  assert(served === 0 || served === patches.length, `${name}: a plugin serves either source or served patches, not both`)
  const plugin = {
    name,
    transform(source, id) {
      return applySourcePatches(patches, id, source, context())
    },
  }
  if (served === 0) plugin.enforce = 'pre'
  return plugin
}
