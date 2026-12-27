export function mean(values: readonly number[]): number
export function median(values: readonly number[]): number
export function meanInterval(values: readonly number[]): { mean: number; low: number; high: number }
export function widerInterval(loads: readonly (readonly number[])[]): { mean: number; low: number; high: number; over: 'loads' | 'groups' }
export function intervalText(values: readonly number[]): string
