import type { Report } from './report.ts'
export class ReportFormatError extends Error {
  constructor(file: string, format: number | undefined)
}
export const baselineFor: (root: string) => string
export function readReport(reportPath: string): { path: string; report: Report } | null
export function listRegressions(written: Report, options: { root: string; previous: { path: string; report: Report } | null | undefined }): number
