import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const renderer = fileURLToPath(new URL('../src/renderer/src/', import.meta.url))
const nativeControls = new Set(['button', 'select', 'table'])

test('renderer pages use shared ReUI controls for buttons, selects, tables and date selection', async () => {
  const entries = await readdir(renderer, { recursive: true, withFileTypes: true })
  const violations = []

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.tsx')) continue
    const path = join(entry.parentPath, entry.name)
    const label = relative(renderer, path)
    if (label.startsWith(`ui-kit${sep}`)) continue

    const source = ts.createSourceFile(label, await readFile(path, 'utf8'), ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX)
    function visit(node) {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(source)
        const dateInput = tag === 'input' && node.attributes.properties.some(attribute => {
          if (!ts.isJsxAttribute(attribute) || attribute.name.getText(source) !== 'type') return false
          const value = attribute.initializer
          if (!value) return false
          const literal = ts.isJsxExpression(value) ? value.expression : value
          return !!literal && ts.isStringLiteral(literal) && literal.text === 'date'
        })
        if (nativeControls.has(tag) || dateInput) {
          const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
          violations.push(`${label}:${line + 1} <${tag}>`)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }

  assert.deepEqual(violations.sort(), [])
})
