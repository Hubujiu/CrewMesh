import { useUiLanguage } from './ui-language'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Plus } from './ui-kit/icons'
import { formatCsv, parseCsv } from '../../shared/csv'
import { documentLimit } from '../../shared/documents'
import type { CsvPresentation } from '../../shared/documents'
import { adjustSheetPresentation, adjustSheetReferences, evaluateSheet } from '../../shared/spreadsheet'
import { Button } from './ui-kit/Button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import { Textarea } from './ui-kit/Textarea'
import { formatError } from './workspace-ui'

export const editableSheetRows = 101
export const editableSheetColumns = 20

type Cell = { row: number; column: number; originalRow: string[] }
type ChangeSheet = (content: string, original: string, presentation?: CsvPresentation) => void

function readSheet(content: string) {
  try { return { rows: parseCsv(content) } }
  catch (error) { return { error: formatError(error) } }
}

export function DocumentSpreadsheet({ content, presentation, disabled, change }: {
  content: string
  presentation?: CsvPresentation
  disabled?: boolean
  change?: ChangeSheet
}) {
  const { t } = useUiLanguage()
  const parsed = useMemo(() => readSheet(content), [content])
  const [active, setActive] = useState<Cell>()
  const [error, setError] = useState('')
  const editor = useRef<HTMLTextAreaElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef<string>(undefined)
  useLayoutEffect(() => {
    if (active) { editor.current?.focus(); return }
    if (restoreFocus.current) {
      container.current?.querySelector<HTMLButtonElement>(`[data-csv-cell="${restoreFocus.current}"]`)?.focus({ preventScroll: true })
      restoreFocus.current = undefined
    }
  }, [active])

  if (!parsed.rows) return <p className="team-error" role="alert" data-feedback="error">{parsed.error}</p>
  const rows = !parsed.rows.length && change ? [['列 1']] : parsed.rows
  if (!rows.length) return <p className="team-muted">{t('表格为空。', 'The table is empty.')}</p>
  const width = Math.max(...rows.map(row => row.length))
  const [header, ...values] = evaluateSheet(rows)
  const columns = Array.from({ length: Math.min(width, 80) }, (_, column) => column)
  const editable = !!change && rows.length <= editableSheetRows && width <= editableSheetColumns

  function replaceRow(row: number, replacement: string[]) {
    setError('')
    change?.(formatCsv(rows.map((current, index) => index === row ? replacement : current)), formatCsv(rows), presentation)
  }

  function appendRow() {
    try {
      const row = Array<string>(width).fill('')
      const next = adjustSheetReferences([...rows, row], 'row', 'insert', rows.length)
      const nextPresentation = presentation && adjustSheetPresentation(presentation, 'row', 'insert', rows.length)
      setError('')
      change?.(formatCsv(next), formatCsv(rows), nextPresentation)
      setActive({ row: rows.length, column: 0, originalRow: row })
    } catch (reason) { setError(formatError(reason)) }
  }

  function cell(value: string, row: number, column: number) {
    if (!editable) return value
    const key = `${row}:${column}`
    const label = t(`编辑第 ${row + 1} 行第 ${column + 1} 列`, `Edit row ${row + 1}, column ${column + 1}`)
    return active?.row === row && active.column === column
      ? <Textarea ref={editor} className="csv-inline-editor" aria-label={label} rows={1} maxLength={documentLimit} disabled={disabled}
        aria-description={t('Enter 结束编辑，Shift + Enter 换行，Escape 撤销本格修改。', 'Enter finishes editing, Shift + Enter adds a line, and Escape reverts this cell.')}
        value={rows[row][column] ?? ''} onChange={event => {
          const replacement = [...rows[row]]
          while (replacement.length < column) replacement.push('')
          replacement[column] = event.target.value
          replaceRow(row, replacement)
        }} onBlur={() => setActive(current => current === active ? undefined : current)} onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || (event.key !== 'Escape' && (event.key !== 'Enter' || event.shiftKey))) return
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Escape') replaceRow(row, active.originalRow)
          restoreFocus.current = key
          setActive(undefined)
        }} />
      : <Button type="button" variant="ghost" size="content" className="csv-preview-cell" data-csv-cell={key} disabled={disabled}
        aria-label={label} aria-description={value || t('空单元格', 'Empty cell')} onClick={() => setActive({ row, column, originalRow: rows[row] })}>
        {value || <span aria-hidden="true">&nbsp;</span>}
      </Button>
  }

  function style(row: number, column: number) {
    const style = presentation?.cells[`${row}:${column}`]
    return { fontWeight: style?.bold ? ('bold' as const) : undefined, textAlign: style?.align }
  }

  return <div ref={container} className="product-table-wrap csv-document-table">
    {(width > 80 || rows.length > 151) && <p className="team-muted">{t('预览最多显示 150 行与 80 列。可下载完整 CSV。', 'The preview shows up to 150 rows and 80 columns. Download the full CSV.')}</p>}
    <Table className="product-table" aria-label={t('文档表格', 'Document table')}>
      <TableHeader><TableRow>{columns.map(column => <TableHead key={column} scope="col" style={style(0, column)}>
        {cell(header[column] || t(`列 ${column + 1}`, `Column ${column + 1}`), 0, column)}
      </TableHead>)}</TableRow></TableHeader>
      <TableBody>{values.slice(0, 150).map((row, index) => <TableRow key={index}>{columns.map(column => <TableCell key={column} style={style(index + 1, column)}>
        {cell(row[column] ?? '', index + 1, column)}
      </TableCell>)}</TableRow>)}</TableBody>
    </Table>
    {editable && <Button type="button" variant="ghost" className="csv-preview-add" disabled={disabled || rows.length >= editableSheetRows} onClick={appendRow}>
      <Plus size={15} aria-hidden="true" />{t('添加一行', 'Add row')}
    </Button>}
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
  </div>
}
