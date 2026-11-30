export function parseCsv(input: string, maxRows = 1_000): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let emptyRows = 0
  let rowHasStructure = false
  let cell = ''
  let mode: 'field' | 'quoted' | 'closed' = 'field'
  function nextCell() {
    row.push(cell)
    if (row.length > 1_000) throw new Error('CSV 的列数超出限制。')
    cell = ''
    mode = 'field'
  }
  function nextRow() {
    nextCell()
    if (rowHasStructure || row.some(value => value.trim())) {
      if (rows.length + emptyRows >= maxRows) throw new Error(`CSV 最多支持 ${maxRows} 行（含表头）。`)
      while (emptyRows > 0) { rows.push(['']); emptyRows-- }
      rows.push(row)
    } else {
      emptyRows++
    }
    row = []
    rowHasStructure = false
  }

  for (let at = input.charCodeAt(0) === 0xfeff ? 1 : 0; at < input.length; at++) {
    const character = input[at]
    if (mode === 'quoted') {
      if (character !== '"') cell += character
      else if (input[at + 1] === '"') { cell += '"'; at++ }
      else mode = 'closed'
    } else if (character === ',') {
      rowHasStructure = true
      nextCell()
    } else if (character === '\r' || character === '\n') {
      if (character === '\r' && input[at + 1] === '\n') at++
      nextRow()
    } else if (character === '"' && mode === 'field' && !cell) {
      rowHasStructure = true
      mode = 'quoted'
    } else {
      if (mode === 'closed' || character === '"') throw new Error(`第 ${rows.length + 1} 行的 CSV 引号格式有误。`)
      cell += character
    }
  }
  if (mode === 'quoted') throw new Error('CSV 最后一行的引号没有闭合。')
  nextRow()
  return rows
}

export function formatCsv(rows: string[][]): string {
  return rows.map(row => row.map(cell => '"' + cell.replaceAll('"', '""') + '"').join(',')).join('\r\n') + '\r\n'
}


