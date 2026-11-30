import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateSheet } from '../src/shared/spreadsheet.ts'
import { parseCsv, formatCsv } from '../src/shared/csv.ts'

test('formulas calculate locally with references, ranges and errors', () => {
  const rows = [['2', '3', '=A1+B1*2', '=SUM(A1:B1)', '=AVERAGE(A1:B1)', '=COUNT(A1:B1)'], ['=A1^2', '=1/0', '=C2', '=XFE1', '=evil()', '=A1+']]
  const result = evaluateSheet(rows)
  assert.deepEqual(result[0], ['2', '3', '8', '5', '2.5', '2'])
  assert.deepEqual(result[1], ['4', '#DIV/0!', '#CYCLE!', '#REF!', '#NAME?', '#ERROR!'])
  assert.equal(rows[0][2], '=A1+B1*2')
})

test('CSV keeps internal blank rows and formula text through a round trip', () => {
  const rows = parseCsv('header\r\n\r\n=1+2\r\n')
  assert.deepEqual(rows, [['header'], [''], ['=1+2']])
  assert.deepEqual(parseCsv(formatCsv(rows)), rows)
  assert.equal(evaluateSheet(rows)[2][0], '3')
})

test('bounded ranges and dependent cycles return errors', () => {
  assert.equal(evaluateSheet([['=SUM(A1:T100)']])[0][0], '#REF!')
  assert.deepEqual(evaluateSheet([['=B1', '=A1']])[0], ['#CYCLE!', '#CYCLE!'])
})

test('structural changes preserve references and reject split ranges', async () => {
  const { adjustSheetReferences: adjust } = await import('../src/shared/spreadsheet.ts')
  assert.deepEqual(adjust([['=A2+SUM(B1:B3)']], 'row', 'insert', 1), [['=A3+SUM(B1:B4)']])
  assert.deepEqual(adjust([['=A2+SUM(B1:B3)']], 'row', 'delete', 1), [['=#REF!+SUM(B1:B2)']])
  assert.equal(evaluateSheet(adjust([['=A2']], 'row', 'delete', 1))[0][0], '#REF!')
  assert.deepEqual(adjust([['=A1+B1']], 'column', 'swap', 0, 1), [['=B1+A1']])
  assert.throws(() => adjust([['=SUM(A1:A2)']], 'row', 'swap', 1, 2), /范围拆开/)
  assert.deepEqual(parseCsv(formatCsv(adjust([['=A2']], 'row', 'insert', 1))), [['=A3']])
})

test('presentation follows structural edits and empty formatted rows survive CSV', async () => {
  const { adjustSheetPresentation: adjust } = await import('../src/shared/spreadsheet.ts')
  const styles = { version: 1, cells: { '1:0': { bold: true }, '2:1': { align: 'right' } } }
  assert.deepEqual(adjust(styles, 'row', 'insert', 1).cells, { '2:0': { bold: true }, '3:1': { align: 'right' } })
  assert.deepEqual(adjust(styles, 'column', 'swap', 0, 1).cells, { '1:1': { bold: true }, '2:0': { align: 'right' } })
  assert.deepEqual(adjust(styles, 'row', 'delete', 1).cells, { '1:1': { align: 'right' } })
  assert.deepEqual(parseCsv(formatCsv([['header'], ['']])), [['header'], ['']])
})
