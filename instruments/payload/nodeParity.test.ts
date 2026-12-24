import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ciPayloadNodeMajor, nodeParityProblem } from './nodeParity'

const workflow = `jobs:
  consumer-node22:
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: 22
  payload-budget:
    needs: checks
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm
  browser-gates:
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: 26
`

describe('payload node parity', () => {
  it('reads the node version of the payload-budget job and no other job', () => {
    expect(ciPayloadNodeMajor(workflow)).toBe(24)
  })

  it('reads the version that the repository workflow sets', () => {
    const real = readFileSync(join(import.meta.dirname, '../../.github/workflows/checks-and-capture.yml'), 'utf8')
    expect(ciPayloadNodeMajor(real)).toBeGreaterThanOrEqual(24)
  })

  it('accepts a Node of the same major with its own zlib', () => {
    expect(nodeParityProblem({ version: '24.22.3', zlib: '1.3.2.1', sharedZlib: false }, 24)).toBeNull()
  })

  it('refuses another major and names the fix', () => {
    expect(nodeParityProblem({ version: '25.5.0', zlib: '1.3.1', sharedZlib: false }, 24)).toMatch(/Node 25\.5\.0 with zlib 1\.3\.1.*Node 24.*node@24/)
  })

  it("refuses the same major built against the system's zlib and names the fix", () => {
    expect(nodeParityProblem({ version: '24.24.0', zlib: '1.2.12', sharedZlib: true }, 24)).toMatch(/Node 24\.24\.0 with the system's zlib 1\.2\.12.*node@24/)
  })

  it('fails when the workflow version cannot be read', () => {
    expect(ciPayloadNodeMajor('jobs: {}')).toBeNull()
    expect(nodeParityProblem({ version: '24.0.0', zlib: '1', sharedZlib: false }, null)).toMatch(/could not read/)
  })
})
