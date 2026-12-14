import { describe, expect, it } from 'vitest'
import { lintSnippetAt } from './lintSnippet'

const RULE = 'react-render(no-ref-write)'
const prelude = 'import { forwardRef, memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"\n'
const codesOf = (source: string) => lintSnippetAt('packages/react/src/sample.tsx', prelude + source).map((d) => d.code).filter((code) => code.startsWith('react-render'))

describe('react-render no-ref-write (confirmed contracts)', () => {
  const rejected = [
    'export function Sample({ value }: { value: number }) { const r = useRef(value); r.current = value; return null }',
    'export const Sample = ({ value }: { value: number }) => { const r = useRef(value); r.current += value; return null }',
    'export function useSample(value: number) { const r = useRef(0); r.current++ ; return value }',
    'export function useSample(value: number) { const r = useRef({ x: 0 }); r.current.x = value }',
    'export function useSample(value: number) { const r = useRef({ box: { w: 0 } }); r.current.box.w = value }',
    'export function Sample({ handle }: { handle: { current: number } }) { handle.current = 1; return null }',
    'export function Sample(props: { handle: { current: number } }) { props.handle.current = 1; return null }',
    'export function Sample({ value, valueRef }: { value: number; valueRef: { current: number } }) { valueRef.current = value; return null }',
    'export function useSample(value: number) { const r = useLatestish(value); r.current = value }\nfunction useLatestish(v: number) { return { current: v } }',
    'export const Sample = memo(function ({ value }: { value: number }) { const r = useRef(value); r.current = value; return null })',
    'export const Sample = forwardRef<HTMLDivElement, { value: number }>((props, ref) => { const r = useRef(0); r.current = props.value; return null })',
    'export function useSample(value: number) { const r = useRef(0); return useMemo(() => { r.current = value; return value }, [value]) }',
    'export function useSample(value: number) { const r = useRef(0); const [s] = useState(() => { r.current = value; return value }); return s }',
    'export function useSample(value: number) { const r = useRef(0); (() => { r.current = value })() }',
    'export function useSample(values: number[]) { const r = useRef(0); values.forEach((v) => { r.current = v }) }',
    'const shared = { pageRef: { current: 0 } }; export function Sample({ value }: { value: number }) { shared.pageRef.current = value; return null }',
    'export function useSample(value: number) { const r = useRef(0); return useSyncExternalStore(() => () => {}, () => { r.current = value; return value }) }',
    'export function useSample(value: number) { const r = useRef<number | null>(null); if (r.current !== null) r.current = value }',
    'export function useSample(value: number) { const r = useRef<number | null>(null); if (!r.current) r.current = value }',
    'export function useSample(value: number) { const r = useRef<number | null>(null); if (r.current == null) r.current = value; else console.info(value) }',
    'export function useSample(value: number) { const a = useRef<number | null>(null); const b = useRef(0); if (a.current == null) b.current = value }',
    'export function useSample(value: number) { const r = useRef<{ x: number } | null>(null); if (r.current == null) r.current.x = value }',
  ]

  it.each(rejected)('rejects a write to a ref during render: %s', (source) => {
    expect(codesOf(source)).toEqual([RULE])
  })

  it('accepts lazy initialization, writes outside render, and objects render created', () => {
    const accepted = [
      'export function useA(v: number) { const r = useRef<number | null>(null); if (r.current == null) r.current = v; return r }',
      'export function useB(v: number) { const r = useRef<number | undefined>(undefined); if (undefined === r.current) { const n = v * 2; r.current = n } return r }',
      'export function useC(v: number) { const r = useRef<number | null>(null); if (r.current === null) r.current = v; return r }',
      'export function useD(v: number) { const r = useRef<number | null>(null); r.current ??= v; return r }',
      'export function useE(v: number) { const r = useRef(v); useEffect(() => { r.current = v }); return r }',
      'export function F({ v }: { v: number }) { const r = useRef(v); const onClick = () => { r.current = v }; return <button onClick={onClick} /> }',
      'export function useG(v: number) { const box = { current: 0 }; box.current = v; return box }',
      'export function helper(r: { current: number }, v: number) { r.current = v }',
      'export class I { r = { current: 0 }; render() { this.r.current = 1 } }',
      'export function useJ(v: number) { const r = useRef(v); return useSyncExternalStore((notify) => { r.current = v; return notify }, () => v) }',
    ]
    expect(codesOf(accepted.join('\n'))).toEqual([])
  })
})
