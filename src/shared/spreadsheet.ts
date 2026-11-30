/** Bounded, local CSV formula evaluation. Row 1 is the CSV header. */
export function evaluateSheet(rows: string[][]): string[][] {
  const maxRows = 151, maxColumns = 80, maxSteps = 20000
  const cache = new Map<string, string>()
  const active = new Set<string>()
  let steps = 0
  class FormulaError extends Error {}
  const fail = (message: string): never => { throw new FormulaError(message) }
  function cell(row: number, col: number): string {
    if (row < 0 || col < 0 || row >= maxRows || col >= maxColumns) return '#REF!'
    const key = `${row}:${col}`
    if (cache.has(key)) return cache.get(key)!
    if (active.has(key)) return '#CYCLE!'
    if (active.size >= 128) return '#LIMIT!'
    if (++steps > maxSteps) return '#LIMIT!'
    const raw = rows[row]?.[col] ?? ''
    if (!raw.startsWith('=')) return raw
    active.add(key)
    let result: string
    try {
      const source = raw.slice(1)
      if (source.length > 500) fail('#LIMIT!')
      const tokens = source.match(/\s*(?:(\d+(?:\.\d*)?|\.\d+)|([A-Za-z]+\d+|[A-Za-z]+)|([()+\-*/^,:])|(#REF!))/g) ?? []
      if (tokens.join('').replace(/\s/g, '').toUpperCase() !== source.replace(/\s/g, '').toUpperCase() || tokens.length > 200) fail('#ERROR!')
      const parts = tokens.map(token => token.trim().toUpperCase())
      if (parts.includes('#REF!')) fail('#REF!')
      let at = 0, depth = 0
      function reference(token: string): [number, number] {
        const match = /^([A-Z]+)([1-9]\d*)$/.exec(token)
        if (!match || match[1].length > 3) return fail('#REF!')
        let column = 0
        for (const char of match[1]) column = column * 26 + char.charCodeAt(0) - 64
        return [Number(match[2]) - 1, column - 1]
      }
      function numeric(value: string): number {
        if (value.startsWith('#')) return fail(value)
        if (!value.trim()) return 0
        const number = Number(value)
        if (!Number.isFinite(number)) return fail('#VALUE!')
        return number
      }
      function primary(): number {
        if (++depth > 64) return fail('#LIMIT!')
        try {
          const token = parts[at++]
          if (!token) return fail('#ERROR!')
          if (token === '#REF!') return fail('#REF!')
          if (token === '+' || token === '-') return (token === '-' ? -1 : 1) * primary()
          if (token === '(') { const value = expression(); if (parts[at++] !== ')') fail('#ERROR!'); return value }
          if (/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)) return Number(token)
          if (/^[A-Z]+\d+$/.test(token)) { const [r, c] = reference(token); return numeric(cell(r, c)) }
          if (!['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT'].includes(token) || parts[at++] !== '(') return fail('#NAME?')
          const values: number[] = []
          while (parts[at] && parts[at] !== ')') {
            if (/^[A-Z]+\d+$/.test(parts[at]) && parts[at + 1] === ':') {
              const [r1, c1] = reference(parts[at]); const [r2, c2] = reference(parts[at + 2] ?? '')
              at += 3
              if (r1 > r2 || c1 > c2 || r2 >= maxRows || c2 >= maxColumns || (r2-r1+1)*(c2-c1+1) > 1000) fail('#REF!')
              for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) {
                const value = cell(r, c)
                if (value.startsWith('#')) fail(value)
                if (value.trim() && Number.isFinite(Number(value))) values.push(Number(value))
              }
            } else values.push(expression())
            if (parts[at] !== ',') break
            at++
          }
          if (parts[at++] !== ')') fail('#ERROR!')
          if (token === 'COUNT') return values.length
          if (token === 'SUM') return values.reduce((a, b) => a + b, 0)
          if (!values.length) return fail('#DIV/0!')
          if (token === 'AVERAGE') return values.reduce((a, b) => a + b, 0) / values.length
          return token === 'MIN' ? Math.min(...values) : Math.max(...values)
        } finally { depth-- }
      }
      function power(): number { let value = primary(); if (parts[at] === '^') { at++; value **= power() }; return value }
      function term(): number { let value = power(); while (parts[at] === '*' || parts[at] === '/') { const op = parts[at++], rhs = power(); if (op === '/' && rhs === 0) fail('#DIV/0!'); value = op === '*' ? value * rhs : value / rhs }; return value }
      function expression(): number { let value = term(); while (parts[at] === '+' || parts[at] === '-') { const op = parts[at++], rhs = term(); value = op === '+' ? value + rhs : value - rhs }; return value }
      const number = expression()
      if (at !== parts.length) fail('#ERROR!')
      result = Number.isFinite(number) ? String(Number(number.toPrecision(12))) : '#NUM!'
    } catch (error) { result = error instanceof FormulaError ? error.message : '#ERROR!' }
    active.delete(key); cache.set(key, result); return result
  }
  return rows.slice(0, maxRows).map((row, r) => row.slice(0, maxColumns).map((_, c) => cell(r, c)))
}

/** Update references after inserting, deleting, or swapping a row or column. */
export function adjustSheetReferences(rows: string[][], axis: 'row' | 'column', operation: 'insert' | 'delete' | 'swap', index: number, other = index): string[][] {
  function parse(address: string): [number, number] {
    const match = /^([A-Z]+)([1-9]\d*)$/i.exec(address)!
    let column = 0
    for (const char of match[1].toUpperCase()) column = column * 26 + char.charCodeAt(0) - 64
    return [Number(match[2]) - 1, column - 1]
  }
  function label(row: number, column: number): string {
    let name = ''
    for (let n = column + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name
    return `${name}${row + 1}`
  }
  function map(value: number): number | null {
    if (operation === 'insert') return value >= index ? value + 1 : value
    if (operation === 'delete') return value === index ? null : value > index ? value - 1 : value
    return value === index ? other : value === other ? index : value
  }
  return rows.map(row => row.map(value => {
    if (!value.startsWith('=')) return value
    return value.replace(/\b([A-Za-z]+[1-9]\d*)(?:\s*:\s*([A-Za-z]+[1-9]\d*))?\b/g, (match, first: string, last?: string) => {
      const start = parse(first), end = last ? parse(last) : undefined
      const dimension = axis === 'row' ? 0 : 1
      if (!end) {
        const changed = map(start[dimension])
        if (changed === null) return '#REF!'
        start[dimension] = changed
        return label(...start)
      }
      const a = start[dimension], b = end[dimension]
      if (a > b || b - a > 1000) return match
      // Inserted cells inside a range become part of that range, as in common spreadsheets.
      let mapped: number[]
      if (operation === 'insert') mapped = [map(a)!, map(b)!]
      else {
        mapped = []
        for (let position = a; position <= b; position++) {
          const changed = map(position)
          if (changed !== null) mapped.push(changed)
        }
        mapped.sort((x, y) => x - y)
        if (!mapped.length) return '#REF!'
        if (mapped.some((number, i) => i > 0 && number !== mapped[i - 1] + 1)) throw new Error('此移动会将公式引用的范围拆开，请先修改相关公式。')
      }
      start[dimension] = mapped[0]; end[dimension] = mapped[mapped.length - 1]
      return `${label(...start)}:${label(...end)}`
    })
  }))
}


/** Keep per-cell presentation attached to its cell through grid operations. */
export function adjustSheetPresentation(presentation: import('./documents.js').CsvPresentation, axis: 'row' | 'column', operation: 'insert' | 'delete' | 'swap', index: number, other = index): import('./documents.js').CsvPresentation {
  const cells: typeof presentation.cells = {}
  for (const [key, style] of Object.entries(presentation.cells)) {
    const [row, column] = key.split(':').map(Number)
    let value = axis === 'row' ? row : column
    if (operation === 'delete' && value === index) continue
    if (operation === 'insert' && value >= index) value++
    else if (operation === 'delete' && value > index) value--
    else if (operation === 'swap') value = value === index ? other : value === other ? index : value
    cells[axis === 'row' ? `${value}:${column}` : `${row}:${value}`] = style
  }
  return { version: 1, cells }
}

