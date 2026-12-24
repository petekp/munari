import type { Release } from './plan.mjs'

export function largestInstallable(
  releases: Release[],
  install: (accepted: Release[]) => 'installed' | 'refused' | 'not served',
): { accepted: Release[]; refused: Release[] }
