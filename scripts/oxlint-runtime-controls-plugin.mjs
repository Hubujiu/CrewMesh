// Desktop and paired runs differ in their data and callbacks. Their composer
// triggers and menus belong to the same components, including in this module.
const owners = {
  'workspace-anchor': ['WorkspaceButton'],
  'workspace-selection-menu': ['RuntimeControls'],
  'permissions-anchor': ['PermissionControl'],
  'permission-selection-menu': ['PermissionControl'],
  'model-anchor': ['CodexModelControl', 'RuntimeControls'],
}
const labels = {
  '工作目录': 'workspace-anchor',
  'Working directory': 'workspace-anchor',
  '权限模式': 'permissions-anchor',
  'Permission mode': 'permissions-anchor',
  '选择模型': 'model-anchor',
  'Choose model': 'model-anchor',
  '选择模型与思考模式': 'model-anchor',
  'Choose model and reasoning effort': 'model-anchor',
}

function strings(node) {
  if (!node) return []
  switch (node.type) {
    case 'JSXExpressionContainer': return strings(node.expression)
    case 'Literal': return typeof node.value === 'string' ? [node.value] : []
    case 'TemplateLiteral': return node.quasis.map(part => part.value.cooked ?? '')
    case 'ConditionalExpression': return [...strings(node.consequent), ...strings(node.alternate)]
    case 'LogicalExpression':
    case 'BinaryExpression': return [...strings(node.left), ...strings(node.right)]
    case 'CallExpression': return node.arguments.flatMap(strings)
    default: return []
  }
}

function attribute(element, name) {
  return element.attributes.find(item => item.type === 'JSXAttribute' && item.name.name === name)?.value
}

function classes(element) {
  return strings(attribute(element, 'className')).flatMap(value => value.split(/\s+/))
}

export default {
  meta: { name: 'crewmesh-runtime' },
  rules: {
    'reuse-conversation-runtime-controls': {
      meta: { type: 'problem', docs: { description: 'Keep conversation runtime controls in their shared components.' } },
      create(context) {
        const filename = context.filename?.replaceAll('\\', '/') ?? ''
        if (!/\.[jt]sx$/.test(filename)) return {}
        const canonical = /(?:^|\/)src\/renderer\/src\/RuntimeControls\.tsx$/.test(filename)
        const seen = new Set()
        return {
          JSXOpeningElement(node) {
            const reserved = new Set(classes(node).filter(name => Object.hasOwn(owners, name)))
            const namedControl = ['Button', 'button', 'Combobox'].includes(node.name.name)
              ? [...strings(attribute(node, 'aria-label')), ...strings(attribute(node, 'label'))]
                .filter(label => Object.hasOwn(labels, label)) : []
            if (!reserved.size && !namedControl.length) return
            const ancestors = context.sourceCode.getAncestors(node)
            if (canonical || ancestors.some(parent => parent.type === 'JSXElement' && classes(parent.openingElement).includes('composer-toolbar'))) {
              for (const label of namedControl) reserved.add(labels[label])
            }
            const owner = ancestors.findLast(parent => parent.type === 'FunctionDeclaration')?.id?.name
            for (const name of reserved) {
              const key = owner + ':' + name
              if (!canonical || !owners[name].includes(owner) || seen.has(key)) {
                context.report({ node, message: `会话运行控件 ${name} 必须复用 RuntimeControls 中的 ${owners[name].join(' / ')}。请传入执行目标的数据和回调。` })
              } else seen.add(key)
            }
          },
        }
      },
    },
  },
}
