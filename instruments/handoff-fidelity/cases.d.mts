export interface SceneCaseSpec {
  readonly scene: string
  readonly entry: string
  readonly steps: readonly object[]
  readonly engines?: readonly string[]
}
export function sceneCases<Spec extends SceneCaseSpec>(specs?: readonly Spec[]): (Spec & { readonly name: string })[]
