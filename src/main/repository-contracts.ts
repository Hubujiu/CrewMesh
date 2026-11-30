import ts from 'typescript'
import { LineCounter, parseDocument } from 'yaml'

type Json = Record<string, unknown>
type Endpoint = { method: string; route: string; status: string }
type Field = Endpoint & { field: string; line: number; signature: string }

function record(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
}

export function contractRoute(value: string): string | undefined {
  const path = value.split(/[?#]/, 1)[0].replace(/\/$/, '') || '/'
  if (!path.startsWith('/') || path.startsWith('//') || /[\s\\]/.test(path)) return
  return path.replace(/\{[^/{}]+\}/g, '{}')
}

function fieldKey(endpoint: Endpoint, field: string) {
  return `${endpoint.method} ${endpoint.route} ${endpoint.status} ${field}`
}

export function openApiResponseFields(text: string | undefined): Map<string, Field> | undefined {
  const result = new Map<string, Field>()
  if (!text || !/\bopenapi["']?\s*:/.test(text)) return
  try {
    const lines = new LineCounter()
    const document = parseDocument(text, { lineCounter: lines, prettyErrors: false })
    if (document.errors.length) return
    const root = record(document.toJS({ maxAliasCount: 20 }))
    if (typeof root.openapi !== 'string' || !root.openapi.startsWith('3.')) return
    let incomplete = false
    const dereference = (value: unknown, path: string[], refs: string[]) => {
      const schema = record(value)
      const ref = schema.$ref
      if (typeof ref !== 'string') return { schema, path, refs }
      if (!ref.startsWith('#/') || refs.length >= 12) { incomplete = true; return { schema: {}, path, refs } }
      if (refs.includes(ref)) return { schema: {}, path, refs }
      const pointer = ref.slice(2).split('/').map(key => decodeURIComponent(key).replaceAll('~1', '/').replaceAll('~0', '~'))
      const target = pointer.reduce<unknown>((node, key) => Object.hasOwn(record(node), key) ? record(node)[key] : undefined, root)
      return { schema: record(target), path: pointer, refs: [...refs, ref] }
    }
    let remaining = 8_000
    const visit = (value: unknown, path: string[], prefix: string, refs: string[], endpoint: Endpoint, depth: number) => {
      if (depth > 16 || --remaining <= 0) { incomplete = true; return }
      const expanded = dereference(value, path, refs)
      const { schema } = expanded
      for (const [name, raw] of Object.entries(record(schema.properties))) {
        const property = dereference(raw, [...expanded.path, 'properties', name], expanded.refs)
        const location = document.getIn(property.path, true) as { range?: number[] } | undefined
        const field = prefix ? `${prefix}.${name}` : name
        const signature = JSON.stringify([property.schema.type, property.schema.format, property.schema.nullable,
          Array.isArray(schema.required) && schema.required.includes(name)])
        result.set(fieldKey(endpoint, field), { ...endpoint, field, signature, line: lines.linePos(location?.range?.[0] ?? 0).line })
        visit(raw, [...expanded.path, 'properties', name], field, expanded.refs, endpoint, depth + 1)
      }
      if (schema.items) visit(schema.items, [...expanded.path, 'items'], prefix + '[]', expanded.refs, endpoint, depth + 1)
      if (Array.isArray(schema.allOf)) schema.allOf.forEach((child, i) => visit(child, [...expanded.path, 'allOf', String(i)], prefix, expanded.refs, endpoint, depth + 1))
    }
    for (const [rawRoute, pathItem] of Object.entries(record(root.paths))) {
      const route = contractRoute(rawRoute)
      if (!route) continue
      for (const [verb, operation] of Object.entries(record(pathItem))) {
        if (!/^(get|put|post|delete|patch|options|head|trace)$/.test(verb)) continue
        for (const [status, output] of Object.entries(record(record(operation).responses))) {
          if (!/^2(?:\d\d|XX)$/.test(status)) continue
          const response = dereference(output, ['paths', rawRoute, verb, 'responses', status], [])
          for (const [media, value] of Object.entries(record(response.schema.content))) {
            if (media === 'application/json' || media.endsWith('+json')) {
              visit(record(value).schema, [...response.path, 'content', media, 'schema'], '', response.refs, { method: verb.toUpperCase(), route, status }, 0)
            }
          }
        }
      }
    }
    return incomplete ? undefined : result
  } catch { return undefined }
}

export function changedResponseFields(before: Map<string, Field>, after: Map<string, Field>) {
  return [...before].flatMap(([key, previous]) => {
    const current = after.get(key)
    if (previous.signature === current?.signature) return []
    return [{ key, field: current ?? previous, action: current ? 'changed' as const : 'removed' as const }]
  })
}

type Origin = Endpoint & { stage: 'response' | 'data'; field: string }
type Consumer = { key: string; expression: string; line: number; endpoint: Endpoint; field: string }
const arrayCallbacks = new Set(['every', 'filter', 'find', 'findIndex', 'flatMap', 'forEach', 'map', 'reduce', 'some', 'sort'])

export function responseConsumers(path: string, text?: string): Consumer[] {
  if (!text) return []
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const uses: Consumer[] = []
  const property = (node: ts.Expression) => ts.isPropertyAccessExpression(node) ? node.name.text
    : ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined
  const infer = (input: ts.Expression | undefined, bindings: Map<string, Origin>): Origin | undefined => {
    if (!input) return
    if (ts.isParenthesizedExpression(input) || ts.isAsExpression(input) || ts.isAwaitExpression(input) || ts.isNonNullExpression(input) || ts.isSatisfiesExpression(input)) return infer(input.expression, bindings)
    if (ts.isIdentifier(input)) return bindings.get(input.text)
    if (ts.isPropertyAccessExpression(input) || ts.isElementAccessExpression(input)) {
      const parent = infer(input.expression, bindings)
      if (parent?.stage !== 'data') return
      const name = property(input)
      if (name) return { ...parent, field: parent.field ? `${parent.field}.${name}` : name }
      if (ts.isElementAccessExpression(input) && ts.isNumericLiteral(input.argumentExpression)) return { ...parent, field: parent.field + '[]' }
      return
    }
    if (!ts.isCallExpression(input)) return
    const target = input.expression
    if ((ts.isIdentifier(target) && target.text === 'fetch' || ts.isPropertyAccessExpression(target) && target.name.text === 'fetch' &&
      ts.isIdentifier(target.expression) && ['window', 'globalThis'].includes(target.expression.text)) && !bindings.has('fetch')) {
      const [url, options] = input.arguments
      if (!url || !ts.isStringLiteralLike(url)) return
      const route = contractRoute(url.text)
      if (!route) return
      let method = 'GET'
      if (options && !ts.isObjectLiteralExpression(options)) return
      if (options) {
        if (options.properties.some(ts.isSpreadAssignment)) return
        const item = options.properties.find(candidate => candidate.name?.getText(file).replace(/["']/g, '') === 'method')
        if (item && (!ts.isPropertyAssignment(item) || !ts.isStringLiteralLike(item.initializer))) return
        if (item && ts.isPropertyAssignment(item) && ts.isStringLiteralLike(item.initializer)) method = item.initializer.text.toUpperCase()
      }
      return { method, route, status: '200', stage: 'response', field: '' }
    }
    if (!ts.isPropertyAccessExpression(target)) return
    const origin = infer(target.expression, bindings)
    if (!origin) return
    if (target.name.text === 'json' && origin.stage === 'response') return { ...origin, stage: 'data' }
    if (target.name.text === 'filter' && origin.stage === 'data') return origin
    if (target.name.text === 'find' && origin.stage === 'data') return { ...origin, field: origin.field + '[]' }
  }
  const use = (name: ts.Node, origin: Origin, expression: string) => {
    const endpoint = { method: origin.method, route: origin.route, status: origin.status }
    uses.push({ key: fieldKey(endpoint, origin.field), endpoint, field: origin.field, expression,
      line: file.getLineAndCharacterOfPosition(name.getStart(file)).line + 1 })
  }
  const bind = (name: ts.BindingName, origin: Origin | undefined, bindings: Map<string, Origin>) => {
    if (ts.isIdentifier(name)) { if (origin) bindings.set(name.text, origin); else bindings.delete(name.text); return }
    for (const element of name.elements) {
      if (!ts.isBindingElement(element)) continue
      const key = element.propertyName ?? element.name
      if (!origin || element.dotDotDotToken || !ts.isIdentifier(key) && !ts.isStringLiteralLike(key)) { bind(element.name, undefined, bindings); continue }
      const field = ts.isArrayBindingPattern(name) ? origin.field + '[]' : origin.field ? `${origin.field}.${key.text}` : key.text
      const child = { ...origin, field }
      if (origin.stage === 'data') use(key, child, element.getText(file))
      bind(element.name, child, bindings)
    }
  }
  const walk = (node: ts.Node, bindings: Map<string, Origin>) => {
    if (ts.isVariableDeclaration(node)) {
      if (node.initializer) walk(node.initializer, bindings)
      bind(node.name, infer(node.initializer, bindings), bindings)
      return
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment && ts.isIdentifier(node.left)) {
      walk(node.right, bindings)
      bind(node.left, node.operatorToken.kind === ts.SyntaxKind.EqualsToken ? infer(node.right, bindings) : undefined, bindings)
      return
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const origin = infer(node.expression.expression, bindings)
      const method = node.expression.name.text
      if (origin && (method === 'then' || origin.stage === 'data' && arrayCallbacks.has(method))) {
        walk(node.expression.expression, bindings)
        for (const [i, arg] of node.arguments.entries()) {
          if (i === 0 && (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg))) {
            const scoped = new Map(bindings)
            const item = method === 'then' ? origin : { ...origin, field: origin.field + '[]' }
            arg.parameters.forEach((param, ordinal) => bind(param.name, ordinal === (method === 'reduce' ? 1 : 0) ? item : undefined, scoped))
            walk(arg.body, scoped)
          } else walk(arg, bindings)
        }
        return
      }
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const origin = infer(node, bindings)
      if (origin?.stage === 'data' && origin.field && property(node)) use(ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression, origin, node.getText(file))
    }
    if (ts.isFunctionLike(node)) {
      const scoped = new Map(bindings)
      for (const param of node.parameters) bind(param.name, undefined, scoped)
      ts.forEachChild(node, child => walk(child, scoped))
      return
    }
    const scoped = ts.isBlock(node) ? new Map(bindings) : bindings
    ts.forEachChild(node, child => walk(child, scoped))
  }
  walk(file, new Map())
  return uses
}

export function addedResponseConsumers(path: string, before?: string, after?: string) {
  const seen = new Map<string, number>()
  const identity = ({ key, expression }: Consumer) => `${key}\0${expression}`
  for (const use of responseConsumers(path, before)) {
    const key = identity(use)
    seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  return responseConsumers(path, after).filter(use => {
    const key = identity(use), count = seen.get(key) ?? 0
    if (count) seen.set(key, count - 1)
    return count === 0
  })
}
