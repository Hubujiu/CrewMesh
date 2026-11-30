import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

const root = join(process.cwd(), 'src', 'renderer', 'src')
const protectedTags = new Set(['button', 'select', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'input', 'textarea', 'menu', 'dialog', 'details', 'summary'])
const roles = new Set(['button', 'menu', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'combobox', 'listbox', 'option', 'grid', 'gridcell', 'treegrid', 'table', 'rowgroup', 'row', 'cell', 'columnheader', 'rowheader', 'dialog', 'switch', 'checkbox', 'radio'])
const nativeAdapters = new Map([
  ['ui-kit/Input.tsx', new Set(['input'])], ['ui-kit/Textarea.tsx', new Set(['textarea'])],
  ['ui-kit/Select.tsx', new Set(['select'])], ['ui-kit/Table.tsx', new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td'])],
  ['ui-kit/Dialog.tsx', new Set(['dialog'])],
])
const registrySources = new Map([
  ['ui-kit/Badge.tsx', 'https://v1.reui.io/r/badge.json'],
  ['ui-kit/Button.tsx', 'https://v1.reui.io/r/button.json'],
  ['ui-kit/Calendar.tsx', 'https://v1.reui.io/r/calendar.json'],
  ['ui-kit/DropdownMenu.tsx', 'https://v1.reui.io/r/dropdown-menu.json'],
  ['ui-kit/Select.tsx', 'https://v1.reui.io/r/select.json'],
  ['ui-kit/Sortable.tsx', 'https://v1.reui.io/r/sortable.json'],
  ['ui-kit/Table.tsx', 'https://v1.reui.io/r/table.json'],
])

function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(join(directory, entry.name)) : /\.[jt]sx?$/.test(entry.name) ? [join(directory, entry.name)] : [])
}
function attr(node, name) {
  return node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText() === name)
}
function literal(attribute) {
  const value = attribute?.initializer
  const expression = value && ts.isJsxExpression(value) ? value.expression : value
  return expression && ts.isStringLiteralLike(expression) ? expression.text : undefined
}
function isHiddenFile(node) { return literal(attr(node, 'type')) === 'file' && !!attr(node, 'hidden') }

test('renderer controls originate in ReUI/beUI adapters', () => {
  const violations = []
  for (const [file, registry] of registrySources) {
    if (!readFileSync(join(root, file), 'utf8').includes(registry)) violations.push(`${file}: missing ${registry}`)
  }
  for (const path of files(root)) {
    const file = relative(root, path).replaceAll('\\', '/'), text = readFileSync(path, 'utf8')
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const report = (node, why) => { const pos = source.getLineAndCharacterOfPosition(node.getStart(source)); violations.push(`${file}:${pos.line + 1}: ${why}`) }
    if (nativeAdapters.has(file) && file !== 'ui-kit/Dialog.tsx' && !/https:\/\/v1\.reui\.io\/r\/[a-z-]+\.json/.test(text)) report(source, 'native adapter missing ReUI registry attribution')
    if (file === 'ui-kit/DateField.tsx' && !text.includes('https://reui.io/components/calendar/c-calendar-24')) report(source, 'DateField adapter missing ReUI attribution')
    if (file === 'ui-kit/Dialog.tsx' && !text.includes('https://reui.io/components/dialog')) report(source, 'Dialog adapter missing ReUI attribution')
    function visit(node) {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(source), allowed = nativeAdapters.get(file)?.has(tag)
        if (protectedTags.has(tag) && !allowed && !(tag === 'input' && isHiddenFile(node))) report(node, `native <${tag}>`)
        if (allowed && file === 'ui-kit/Select.tsx' && (!attr(node, 'aria-hidden') || !attr(node, 'tabIndex'))) report(node, 'native select must remain hidden form bridge')
        const role = literal(attr(node, 'role'))
        if (role?.split(/\s+/).some(value => roles.has(value)) && !file.startsWith('ui-kit/')) report(node, `custom role=${role}`)
        const type = literal(attr(node, 'type'))
        if (tag === 'Input' && ['date', 'datetime-local', 'time', 'month', 'week'].includes(type) &&
          !(file === 'ui-kit/DateField.tsx' && type === 'date')) report(node, 'native date/time Input')
      }
      if (ts.isCallExpression(node) && node.expression.getText(source).endsWith('createElement') && node.arguments[0] && ts.isStringLiteral(node.arguments[0]) && protectedTags.has(node.arguments[0].text)) report(node, `dynamic native ${node.arguments[0].text}`)
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  assert.deepEqual(violations, [], `Unattributed renderer controls:\n${violations.join('\n')}`)
})
