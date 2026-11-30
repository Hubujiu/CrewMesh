const functionTypes = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])
const controls = /^(?:button|input|select|textarea|Button|IconButton|Input|Select|Checkbox|Combobox|Switch|RadioGroup|Slider|Toggle(?:Group)?|[A-Z]\w*(?:Button|Action|Actions|Trigger|Controls))$/
const floating = /^(?:Modal|Dialog|PopoverContent|TooltipContent|DropdownMenuContent|WorkspaceDrawer)$/

function walk(node, visit, parent, field) {
  if (!node?.type || visit(node, parent, field) === false) return
  for (const [key, child] of Object.entries(node)) {
    if (key === 'parent') continue
    if (Array.isArray(child)) child.forEach(item => walk(item, visit, node, key))
    else walk(child, visit, node, key)
  }
}

function callName(node) {
  if (node?.type !== 'CallExpression') return undefined
  return node.callee.type === 'Identifier' ? node.callee.name
    : node.callee.type === 'MemberExpression' && !node.callee.computed ? node.callee.property.name : undefined
}

function isControl(node) {
  return node.type === 'JSXElement' && controls.test(node.openingElement.name.name ?? '')
}

function hasControl(node) {
  let found = false
  walk(node, child => {
    if (child.type === 'JSXAttribute' ||
        child.type === 'JSXElement' && floating.test(child.openingElement.name.name ?? '')) return false
    found ||= isControl(child)
    return !found
  })
  return found
}

function hasLayout(node) {
  return node.type === 'JSXElement' || node.type === 'JSXFragment'
}

function returnsNothing(node) {
  const result = node.type === 'BlockStatement' && node.body.length === 1 ? node.body[0] : node
  if (result.type !== 'ReturnStatement') return false
  return !result.argument || result.argument.type === 'Literal' && result.argument.value == null
}

function checkComponent(component, report) {
  const setters = new Map()
  const locals = new Map()
  const effects = []
  walk(component.body, node => {
    if (node.type === 'FunctionDeclaration' && node.id) locals.set(node.id.name, node)
    if (functionTypes.has(node.type)) return false
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) locals.set(node.id.name, node.init)
    if (node.type === 'VariableDeclarator' && node.id.type === 'ArrayPattern' && callName(node.init) === 'useState') {
      const [state, setter] = node.id.elements
      if (state?.type === 'Identifier' && setter?.type === 'Identifier') setters.set(setter.name, state.name)
    }
    if (['useEffect', 'useLayoutEffect'].includes(callName(node))) effects.push(node.arguments[0])
  })
  if (!setters.size || !effects.length) return

  const asyncState = new Set()
  const scanned = [new Set(), new Set()]
  function scan(callback, delayed = false) {
    if (callback?.type === 'Identifier') {
      if (delayed && setters.has(callback.name)) asyncState.add(setters.get(callback.name))
      callback = locals.get(callback.name)
    }
    if (callName(callback) === 'useCallback') callback = callback.arguments[0]
    if (!functionTypes.has(callback?.type)) return
    const visited = scanned[Number(delayed)]
    if (visited.has(callback)) return
    visited.add(callback)
    let firstAwait = Infinity
    walk(callback.body, node => {
      if (functionTypes.has(node.type)) return false
      if (node.type === 'AwaitExpression') firstAwait = Math.min(firstAwait, node.range[0])
    })
    walk(callback.body, node => {
      if (functionTypes.has(node.type)) return false
      const name = callName(node)
      if (!name) return
      const afterWait = delayed || node.range[1] > firstAwait
      if (afterWait && setters.has(name)) asyncState.add(setters.get(name))
      if (['then', 'setTimeout', 'setInterval', 'requestAnimationFrame'].includes(name)) scan(node.arguments[0], true)
      if (node.callee.type === 'Identifier') scan(locals.get(name), afterWait)
    })
  }
  effects.forEach(effect => scan(effect))
  if (!asyncState.size) return

  function readsAsyncState(node, seen = new Set()) {
    let found = false
    walk(node, (child, parent, field) => {
      if (child.type !== 'Identifier' || seen.has(child.name)) return !found
      if ((parent?.type === 'MemberExpression' && field === 'property' || parent?.type === 'Property' && field === 'key') && !parent.computed) return
      seen.add(child.name)
      found ||= asyncState.has(child.name) || readsAsyncState(locals.get(child.name), seen)
      return !found
    })
    return found
  }

  if (component.body.type === 'BlockStatement' &&
      component.body.body.some(node => node.type === 'ReturnStatement' && hasControl(node.argument))) {
    for (const node of component.body.body) {
      if (node.type === 'IfStatement' && returnsNothing(node.consequent) && readsAsyncState(node.test)) report(node)
    }
  }

  walk(component.body, node => {
    if (node.type === 'JSXAttribute') {
      if (['triggerLabel', 'machineLabel'].includes(node.name.name) && node.value?.type === 'JSXExpressionContainer' &&
          readsAsyncState(node.value.expression)) report(node)
      return false
    }
    if (node.type === 'JSXExpressionContainer') {
      const expression = node.expression
      if (expression.type === 'LogicalExpression' && expression.operator === '&&' &&
          readsAsyncState(expression.left) && hasControl(expression.right)) report(expression)
      if (expression.type === 'ConditionalExpression' && readsAsyncState(expression.test) &&
          ((hasControl(expression.consequent) && !hasLayout(expression.alternate)) ||
           (hasControl(expression.alternate) && !hasLayout(expression.consequent)))) report(expression)
    }
  })
}

const rule = {
  meta: { type: 'problem', docs: { description: 'Prevent layout controls from appearing only after an asynchronous effect.' } },
  create(context) {
    if (!/\.[jt]sx$/.test(context.filename ?? '')) return {}
    function report(expression) {
      context.report({ node: expression,
        message: '异步结果不可决定占位控件的布局。请在首帧渲染并按状态禁用，或者预先加载数据、保留等尺寸占位。' })
    }
    return {
      'Program:exit'(program) {
        walk(program, node => {
          if (functionTypes.has(node.type)) checkComponent(node, report)
        })
      },
    }
  },
}

export default {
  meta: { name: 'crewmesh-layout' },
  rules: { 'no-async-layout-controls': rule },
}
