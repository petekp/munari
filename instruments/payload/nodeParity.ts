// Payload node parity — the gzip byte count depends on the zlib Node runs with.
//
// The law: the gate measures only with the zlib that ships inside Node, on the
// Node major that the payload-budget job of checks-and-capture.yml sets up.
// Homebrew builds Node against the system's zlib, which on macOS is 1.2.12.
//
// The fault: at 9f7891b5 (2026-12-23), Homebrew's Node 24.24.0 read dynamicDriver
// deferred 133 B, gpuSurface deferred 96 B and surface deferred 361 B over CI,
// which put main over three ceilings, and surface loaded 1,753 B under CI. It
// passed the check of the major alone. Node's own 24.24.0 on the same Mac gave
// CI's bytes for every size, there and at c10776ce and 903bd630. On one build,
// Node 22.23.5, 24.0.0, 24.11.0 and 24.24.0 with their own zlib agreed too.

/** The `node-version` that checks-and-capture.yml's payload-budget job passes to setup-node, or null when it cannot be read. */
export function ciPayloadNodeMajor(workflow: string): number | null {
  const job = workflow.match(/^  payload-budget:\n((?:(?: {4,}.*)?\n)*)/m)
  const version = job?.[1]?.match(/node-version:\s*['"]?(\d+)/)
  return version ? Number(version[1]) : null
}

export interface RunningNode {
  readonly version: string
  readonly zlib: string
  /** Whether this Node was built against the system's zlib instead of its own. */
  readonly sharedZlib: boolean
}

/** A message when the running Node may measure different bytes than CI, or null when they agree. */
export function nodeParityProblem(running: RunningNode, ciMajor: number | null): string | null {
  if (ciMajor === null) return 'payload: could not read the payload-budget job\'s node-version from .github/workflows/checks-and-capture.yml.'
  const isCiMajor = Number(running.version.split('.')[0]) === ciMajor
  if (isCiMajor && !running.sharedZlib) return null
  const zlib = running.sharedZlib ? `the system's zlib ${running.zlib}` : `zlib ${running.zlib}`
  return (
    `payload: this is Node ${running.version} with ${zlib}, and CI measures on Node ${ciMajor} with the zlib inside Node. ` +
    `gzip output differs between zlib versions, so these sizes may not match CI. ` +
    `Run npx -y -p node@${ciMajor} npm run gate:payload, which uses a Node with its own zlib.`
  )
}
