// Payload node parity — the gzip byte count depends on the zlib inside Node.
//
// Measured 2026-12-05 at one commit: Node 25 (zlib 1.2.12) reads 172 B lower on
// the dynamic driver entries and 1,441 B lower on the surface entry than the
// Node 24 that CI runs. A delegate passed a budget on Node 25 that CI then
// failed. The gate therefore runs only on the Node major that the
// payload-budget job of checks-and-capture.yml sets up. Within that major the minor does not
// matter: Node 24.0.0, 24.11.0 and 24.24.0 carry zlib 1.3.0.1, 1.3.1 and 1.4,
// and all 18 payload sizes matched byte for byte on one build (2026-12).

/** The `node-version` that checks-and-capture.yml's payload-budget job passes to setup-node, or null when it cannot be read. */
export function ciPayloadNodeMajor(workflow: string): number | null {
  const job = workflow.match(/^  payload-budget:\n((?:(?: {4,}.*)?\n)*)/m)
  const version = job?.[1]?.match(/node-version:\s*['"]?(\d+)/)
  return version ? Number(version[1]) : null
}

/** A message when the running Node would measure different bytes than CI, or null when they agree. */
export function nodeParityProblem(runningVersion: string, zlibVersion: string, ciMajor: number | null): string | null {
  if (ciMajor === null) return 'payload: could not read the payload-budget job\'s node-version from .github/workflows/checks-and-capture.yml.'
  const major = Number(runningVersion.split('.')[0])
  if (major === ciMajor) return null
  return (
    `payload: this is Node ${runningVersion} (zlib ${zlibVersion}) and CI measures on Node ${ciMajor}. ` +
    `gzip output differs between zlib versions, so these sizes would not match CI. ` +
    `Run it under Node ${ciMajor}: npx -y -p node@${ciMajor} npm run gate:payload (or nvm use; .nvmrc names the version).`
  )
}
