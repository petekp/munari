import type { Release } from './plan.mjs'

export interface Failure { check: string; releases: Release[] }
export interface Comment { author: { login: string }; body: string }
export interface Issue extends Comment { number: number; state: string; title: string; comments: Comment[] }
export const TITLE: string
export const CHECKS: string[]
export function validated(failures: Failure[]): Failure[]
export function reportText(failures: Failure[], runUrl: string): string
export function action(failures: Failure[], issues: Issue[], runUrl: string):
  | { kind: 'create'; title: string; body: string }
  | { kind: 'comment'; number: number; body: string }
  | null
