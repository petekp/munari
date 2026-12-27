export interface Process { parent: string; seconds: number; name: string }
export interface BusyProgram { name: string; percent: number | null }
export interface Spell { start: number; end: number; busy: BusyProgram[] }
export function parseProcesses(text: string): Map<string, Process>
export function busyPrograms(before: Map<string, Process>, after: Map<string, Process>, elapsedMs: number, ownPid: number): BusyProgram[]
export function inWords(busy: BusyProgram[]): string
export function busyDuring(spells: Spell[], start: number, end: number): BusyProgram[]
export function watchMachine(): Promise<{ nextSpell(): Promise<Spell>; busyDuring(start: number, end: number): BusyProgram[]; stop(): void }>
