const TOKEN = /[A-Za-z_]\w*|[-+*/%&|^=!<>]=|\d[\w.]*|\S/g

interface Reading {
  readonly tokens: readonly string[]
  readonly variables: Set<string>
  readonly unset: Set<string>
  at: number
}

function bodiesOf(wgsl: string): { name: string; body: string }[] {
  const code = wgsl.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
  return code.split(/\bfn\s+(?=\w)/).slice(1).map((text) => ({ name: /^\w+/.exec(text)?.[0] ?? '', body: text.slice(text.indexOf('{') + 1) }))
}

function readStatement(statement: readonly string[], known: Set<string>, { variables, unset }: Reading): void {
  const [first = '', second = ''] = statement
  const assignment = statement.indexOf('=')
  if (first === 'var' && assignment === -1) {
    variables.add(second)
    return
  }
  const isTarget = assignment > 0 && variables.has(first)
  for (const [index, token] of statement.entries()) {
    const isRead = variables.has(token) && statement[index - 1] !== '.' && !(isTarget && index === 0)
    if (isRead && !known.has(token)) unset.add(token)
  }
  const setsWhole = isTarget && assignment === 1
  if (setsWhole) known.add(first)
}

/** Reads one block, from after its brace, and returns what is set when it ends. */
function readBlock(reading: Reading, outer: ReadonlySet<string>): Set<string> {
  const known = new Set(outer)
  let statement: string[] = []
  let setByIf: ReadonlySet<string> = known
  while (reading.at < reading.tokens.length) {
    const token = reading.tokens[reading.at++] ?? ''
    if (token === '}') return known
    if (token !== ';' && token !== '{') {
      statement.push(token)
      continue
    }
    readStatement(statement, known, reading)
    if (token === '{') {
      const inside = readBlock(reading, known)
      const isElse = statement.length === 1 && statement[0] === 'else'
      if (isElse) for (const name of inside) if (setByIf.has(name)) known.add(name)
      setByIf = statement[0] === 'if' ? inside : known
    }
    statement = []
  }
  return known
}

/** The variables each function of a shader can read before any statement has set them, as `function: variable`. */
export function unsetShaderReads(wgsl: string): string[] {
  const shared = [...wgsl.matchAll(/\bvar<private>\s+(\w+)\s*:\s*(?:bool|[fiu]32|(?:vec|mat)\d)/g)].flatMap(([, name]) => (name ? [name] : []))
  return bodiesOf(wgsl).flatMap(({ name, body }) => {
    const reading: Reading = { tokens: body.match(TOKEN) ?? [], variables: new Set(name === 'main' ? shared : []), unset: new Set(), at: 0 }
    readBlock(reading, new Set())
    return [...reading.unset].map((variable) => name + ': ' + variable)
  })
}
