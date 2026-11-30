import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, relative, resolve } from 'node:path'

function stripCssComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '))
}

function lineNumberAt(text, index) {
  let line = 1
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1
  }
  return line
}

function listCssFiles(dir) {
  if (!existsSync(dir)) return []
  const result = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) result.push(...listCssFiles(full))
    else if (entry.name.endsWith('.css')) result.push(full)
  }
  return result
}

function parseCssDeclarations(body) {
  return body
    .split(';')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      const colon = part.indexOf(':')
      if (colon === -1) return null
      const prop = part.slice(0, colon).trim().toLowerCase()
      const value = part.slice(colon + 1).trim().toLowerCase().replace(/\s*!important$/, '').trim()
      return { prop, value }
    })
    .filter(Boolean)
}

function isZeroDimension(value) {
  return /^0(?:\.0+)?(?:px|em|rem|vh|vw|%)?$/.test(value)
}

function isHiddenScrollbarBlock(body) {
  const decls = parseCssDeclarations(body)
  let hasDisplayNone = false
  let hasZeroWidth = false
  let hasZeroHeight = false
  for (const { prop, value } of decls) {
    if (prop === 'display' && value === 'none') hasDisplayNone = true
    if (prop === 'width') {
      if (isZeroDimension(value)) hasZeroWidth = true
      else return false
    }
    if (prop === 'height') {
      if (isZeroDimension(value)) hasZeroHeight = true
      else return false
    }
  }
  return hasDisplayNone || (hasZeroWidth && hasZeroHeight)
}

function hasNonZeroHeight(body) {
  return parseCssDeclarations(body).some(({ prop, value }) => prop === 'height' && !isZeroDimension(value))
}

function isPropertyName(prop, name) {
  if (!prop || prop.computed) return false
  if (prop.key?.type === 'Identifier') return prop.key.name === name
  if (prop.key?.type === 'Literal') return prop.key.value === name
  return false
}

function stringLiteralValue(node) {
  if (!node) return undefined
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0]?.value?.cooked
  return undefined
}

function toPosix(filePath) {
  return normalize(filePath).replaceAll('\\', '/')
}

function resolveRendererRoot(filename) {
  const normalized = toPosix(filename)
  const marker = '/src/renderer/src/'
  const idx = normalized.indexOf(marker)
  if (idx === -1) return null
  return resolve(filename.slice(0, idx + marker.length))
}

function isRendererMain(filename) {
  return toPosix(filename).endsWith('/src/renderer/src/main.tsx')
}

function auditCssForVerticalScrollbars(cssPath, cssRaw, projectRoot) {
  const text = stripCssComments(cssRaw)
  const rel = toPosix(relative(projectRoot, cssPath))
  const errors = []

  const pseudoPartRegex = /::-webkit-scrollbar-(thumb|track|track-piece|button|corner)\b/g
  for (const match of text.matchAll(pseudoPartRegex)) {
    errors.push(`${rel}:${lineNumberAt(text, match.index)} 禁止样式化可见滚动条部件 "${match[0]}"（全局禁止出现任何竖向/横向滚动条）。`)
  }

  const scrollbarBlockRegex = /::-webkit-scrollbar(?![-\w])[^{]*\{([^}]*)\}/g
  for (const match of text.matchAll(scrollbarBlockRegex)) {
    if (!isHiddenScrollbarBlock(match[1])) {
      errors.push(`${rel}:${lineNumberAt(text, match.index)} 禁止显示可见滚动条，::-webkit-scrollbar 只能用于隐藏（display: none; width: 0; height: 0）。`)
    }
  }

  const scrollbarWidthRegex = /\bscrollbar-width\s*:\s*([^;}\n]+)/gi
  for (const match of text.matchAll(scrollbarWidthRegex)) {
    const val = match[1].trim().toLowerCase().replace(/\s*!important$/, '')
    if (val !== 'none') {
      errors.push(`${rel}:${lineNumberAt(text, match.index)} 禁止使用 "scrollbar-width: ${match[1].trim()}"，仅允许 "scrollbar-width: none"。`)
    }
  }

  const gutterOrColorRegex = /\b(scrollbar-gutter|scrollbar-color)\s*:/gi
  for (const match of text.matchAll(gutterOrColorRegex)) {
    errors.push(`${rel}:${lineNumberAt(text, match.index)} 禁止使用 "${match[1]}"（全局已禁止可见滚动条，不得预留或着色滚动条槽位）。`)
  }

  const overflowYScrollRegex = /\boverflow(?:-y)?\s*:\s*scroll\b/gi
  for (const match of text.matchAll(overflowYScrollRegex)) {
    errors.push(`${rel}:${lineNumberAt(text, match.index)} 禁止使用 "${match[0]}"（会强制显示滚动条），请改为 auto 或 hidden。`)
  }

  const hoverScrollbarRegex = /data-scrollbar-hover\b/g
  for (const match of text.matchAll(hoverScrollbarRegex)) {
    errors.push(`${rel}:${lineNumberAt(text, match.index)} 禁止使用 "data-scrollbar-hover" 悬停显示竖向滚动条。`)
  }

  return errors
}

function auditCssForHorizontalScrollbars(cssPath, cssRaw, projectRoot) {
  const text = stripCssComments(cssRaw)
  const rel = toPosix(relative(projectRoot, cssPath))
  const errors = []

  const overflowXScrollRegex = /\boverflow-x\s*:\s*scroll\b/gi
  for (const match of text.matchAll(overflowXScrollRegex)) {
    errors.push(`${rel}:${lineNumberAt(text, match.index)} 禁止使用 "overflow-x: scroll"（禁止横向滚动条），请改为 "overflow-x: auto" 并交由边缘渐隐与悬停箭头控制。`)
  }

  const overflowShorthandScrollXRegex = /\boverflow\s*:\s*(?:scroll\b|[^\s;}\n]+\s+scroll\b)/gi
  for (const match of text.matchAll(overflowShorthandScrollXRegex)) {
    errors.push(`${rel}:${lineNumberAt(text, match.index)} 禁止使用 "${match[0]}" 强制显示横向滚动条。`)
  }

  const scrollbarBlockRegex = /::-webkit-scrollbar(?![-\w])[^{]*\{([^}]*)\}/g
  for (const match of text.matchAll(scrollbarBlockRegex)) {
    if (hasNonZeroHeight(match[1])) {
      errors.push(`${rel}:${lineNumberAt(text, match.index)} 禁止在 ::-webkit-scrollbar 中设置非零 height 显示横向滚动条。`)
    }
  }

  return errors
}

function auditCssForHorizontalEdgeFadeArrows(cssPath, cssRaw, projectRoot) {
  const text = stripCssComments(cssRaw)
  const rel = toPosix(relative(projectRoot, cssPath))
  const errors = []

  if (!rel.endsWith('/scroll-surface.css')) {
    const disableFadeRegex = /\[data-scroll-fade-x(?:-[a-z]+)?[^\]]*\][^{]*\{[^}]*(?:mask-image\s*:\s*none|box-shadow\s*:\s*none)/gi
    for (const match of text.matchAll(disableFadeRegex)) {
      errors.push(`${rel}:${lineNumberAt(text, match.index)} 禁止覆盖关闭横向边缘渐隐样式（data-scroll-fade-x）。`)
    }

    const disableArrowRegex = /\.scroll-x-arrow\b[^{]*\{[^}]*(?:display\s*:\s*none|visibility\s*:\s*hidden)/gi
    for (const match of text.matchAll(disableArrowRegex)) {
      errors.push(`${rel}:${lineNumberAt(text, match.index)} 禁止在外部样式中隐藏横向悬停切换箭头（.scroll-x-arrow）。`)
    }
  }

  return errors
}

const noVerticalScrollbarRule = {
  meta: {
    type: 'problem',
    docs: {
      description: '禁止任何地方出现竖向滚动条或可见滚动条样式。',
    },
  },
  create(context) {
    const filename = context.filename ?? ''
    const rendererRoot = resolveRendererRoot(filename)
    const projectRoot = rendererRoot ? resolve(rendererRoot, '../../..') : process.cwd()
    const checkedCss = new Set()

    function checkCssFile(node, cssPath) {
      const resolved = resolve(cssPath)
      if (checkedCss.has(resolved) || !existsSync(resolved)) return
      checkedCss.add(resolved)
      const cssRaw = readFileSync(resolved, 'utf8')
      for (const message of auditCssForVerticalScrollbars(resolved, cssRaw, projectRoot)) {
        context.report({ node, message })
      }
    }

    return {
      Program(node) {
        if (!rendererRoot || !isRendererMain(filename)) return
        const stylesPath = join(rendererRoot, 'styles.css')
        if (existsSync(stylesPath)) {
          const stylesText = stripCssComments(readFileSync(stylesPath, 'utf8'))
          const hasGlobalNone = /\*\s*\{[^}]*scrollbar-width\s*:\s*none\b/i.test(stylesText)
          const hasGlobalWebkitNone = /\*::-webkit-scrollbar\s*\{[^}]*display\s*:\s*none\b/i.test(stylesText)
          if (!hasGlobalNone || !hasGlobalWebkitNone) {
            context.report({
              node,
              message: 'src/renderer/src/styles.css 必须包含全局隐藏滚动条规则（* { scrollbar-width: none; } 与 *::-webkit-scrollbar { display: none; width: 0; height: 0; }）。',
            })
          }
        }
        for (const cssPath of listCssFiles(rendererRoot)) {
          checkCssFile(node, cssPath)
        }
      },
      ImportDeclaration(node) {
        const spec = node.source?.value
        if (typeof spec === 'string' && spec.endsWith('.css') && spec.startsWith('.')) {
          checkCssFile(node, resolve(dirname(filename), spec))
        }
      },
      Property(node) {
        if (isPropertyName(node, 'scrollbarWidth')) {
          const val = stringLiteralValue(node.value)?.trim().toLowerCase()
          if (val !== 'none') {
            context.report({ node, message: '禁止在内联样式中启用可见滚动条（scrollbarWidth 仅允许 "none"）。' })
          }
        } else if (isPropertyName(node, 'scrollbarGutter') || isPropertyName(node, 'scrollbarColor')) {
          context.report({ node, message: '禁止使用 scrollbarGutter / scrollbarColor，全局不允许出现可见滚动条。' })
        } else if (isPropertyName(node, 'overflowY') || isPropertyName(node, 'overflow')) {
          const val = stringLiteralValue(node.value)?.trim().toLowerCase()
          if (val && /\bscroll\b/.test(val)) {
            context.report({ node, message: `禁止使用内联 ${node.key.name}: "${val}"，避免强制显示滚动条。` })
          }
        }
      },
      AssignmentExpression(node) {
        if (node.left?.type !== 'MemberExpression' || node.left.computed) return
        const prop = node.left.property?.name
        if (prop === 'scrollbarWidth') {
          const val = stringLiteralValue(node.right)?.trim().toLowerCase()
          if (val !== 'none') {
            context.report({ node, message: '禁止动态启用可见滚动条（style.scrollbarWidth 仅允许 "none"）。' })
          }
        } else if (prop === 'scrollbarGutter' || prop === 'scrollbarColor') {
          context.report({ node, message: `禁止设置 style.${prop}，全局禁止出现可见滚动条。` })
        } else if (prop === 'overflowY') {
          const val = stringLiteralValue(node.right)?.trim().toLowerCase()
          if (val === 'scroll') {
            context.report({ node, message: '禁止设置 style.overflowY = "scroll"。' })
          }
        }
      },
      CallExpression(node) {
        if (node.callee?.type !== 'MemberExpression' || node.callee.computed) return
        const method = node.callee.property?.name
        if (method === 'setAttribute' || method === 'removeAttribute') {
          const attr = stringLiteralValue(node.arguments?.[0])
          if (attr === 'data-scrollbar-hover') {
            context.report({ node, message: '禁止使用 data-scrollbar-hover 悬停显示竖向滚动条逻辑。' })
          }
        }
      },
    }
  },
}

const noHorizontalScrollbarRule = {
  meta: {
    type: 'problem',
    docs: {
      description: '禁止任何地方出现横向滚动条，横向溢出必须使用边缘渐隐与悬停可点击左右箭头。',
    },
  },
  create(context) {
    const filename = context.filename ?? ''
    const rendererRoot = resolveRendererRoot(filename)
    const projectRoot = rendererRoot ? resolve(rendererRoot, '../../..') : process.cwd()
    const checkedCss = new Set()

    function checkCssFile(node, cssPath) {
      const resolved = resolve(cssPath)
      if (checkedCss.has(resolved) || !existsSync(resolved)) return
      checkedCss.add(resolved)
      const cssRaw = readFileSync(resolved, 'utf8')
      for (const message of auditCssForHorizontalScrollbars(resolved, cssRaw, projectRoot)) {
        context.report({ node, message })
      }
    }

    return {
      Program(node) {
        if (!rendererRoot || !isRendererMain(filename)) return
        for (const cssPath of listCssFiles(rendererRoot)) {
          checkCssFile(node, cssPath)
        }
      },
      ImportDeclaration(node) {
        const spec = node.source?.value
        if (typeof spec === 'string' && spec.endsWith('.css') && spec.startsWith('.')) {
          checkCssFile(node, resolve(dirname(filename), spec))
        }
      },
      Property(node) {
        if (isPropertyName(node, 'overflowX') || isPropertyName(node, 'overflow')) {
          const val = stringLiteralValue(node.value)?.trim().toLowerCase()
          if (val && /\bscroll\b/.test(val)) {
            context.report({
              node,
              message: `禁止使用内联 ${node.key.name}: "${val}"（禁止横向滚动条），请使用 "auto" 并交由横向边缘渐隐与悬停箭头控制。`,
            })
          }
        }
      },
      AssignmentExpression(node) {
        if (node.left?.type !== 'MemberExpression' || node.left.computed) return
        if (node.left.property?.name === 'overflowX') {
          const val = stringLiteralValue(node.right)?.trim().toLowerCase()
          if (val === 'scroll') {
            context.report({ node, message: '禁止设置 style.overflowX = "scroll"（禁止横向滚动条）。' })
          }
        }
      },
    }
  },
}

const requireHorizontalEdgeFadeArrowsRule = {
  meta: {
    type: 'problem',
    docs: {
      description: '强制横向溢出交互启用边缘渐隐与悬停可点击左右切换箭头。',
    },
  },
  create(context) {
    const filename = context.filename ?? ''
    const rendererRoot = resolveRendererRoot(filename)
    const projectRoot = rendererRoot ? resolve(rendererRoot, '../../..') : process.cwd()
    const checkedCss = new Set()
    let importedScrollSurfaceCss = false
    let calledInitScrollSurfaces = false
    let renderedHorizontalArrows = false

    function checkCssFile(node, cssPath) {
      const resolved = resolve(cssPath)
      if (checkedCss.has(resolved) || !existsSync(resolved)) return
      checkedCss.add(resolved)
      const cssRaw = readFileSync(resolved, 'utf8')
      for (const message of auditCssForHorizontalEdgeFadeArrows(resolved, cssRaw, projectRoot)) {
        context.report({ node, message })
      }
    }

    return {
      ImportDeclaration(node) {
        const spec = node.source?.value
        if (typeof spec === 'string') {
          if (spec === './scroll-surface.css') importedScrollSurfaceCss = true
          if (spec.endsWith('.css') && spec.startsWith('.')) {
            checkCssFile(node, resolve(dirname(filename), spec))
          }
        }
      },
      CallExpression(node) {
        if (node.callee?.type === 'Identifier' && node.callee.name === 'initScrollSurfaces') {
          calledInitScrollSurfaces = true
        }
      },
      JSXOpeningElement(node) {
        if (node.name?.type === 'JSXIdentifier' && node.name.name === 'HorizontalScrollControls') {
          renderedHorizontalArrows = true
        }
      },
      Property(node) {
        if (isPropertyName(node, 'maskImage') || isPropertyName(node, 'WebkitMaskImage')) {
          const val = stringLiteralValue(node.value)?.trim().toLowerCase()
          if (val === 'none') {
            context.report({ node, message: '禁止在内联样式中用 maskImage: "none" 关闭边缘渐隐效果。' })
          }
        }
      },
      'Program:exit'(node) {
        if (!rendererRoot || !isRendererMain(filename)) return
        for (const cssPath of listCssFiles(rendererRoot)) {
          checkCssFile(node, cssPath)
        }
        if (!importedScrollSurfaceCss) {
          context.report({ node, message: 'main.tsx 必须引入 ./scroll-surface.css 以启用横向边缘渐隐与悬停箭头样式。' })
        }
        if (!calledInitScrollSurfaces) {
          context.report({ node, message: 'main.tsx 必须调用 initScrollSurfaces() 以启用全局横向边缘渐隐监听。' })
        }
        if (!renderedHorizontalArrows) {
          context.report({ node, message: 'main.tsx 必须挂载 <HorizontalScrollControls /> 以在横向溢出边缘悬停时提供可点击左右切换箭头。' })
        }

        const scrollCssPath = join(rendererRoot, 'scroll-surface.css')
        if (!existsSync(scrollCssPath)) {
          context.report({ node, message: '缺少 src/renderer/src/scroll-surface.css（横向边缘渐隐与悬停箭头样式）。' })
        } else {
          const scrollCss = stripCssComments(readFileSync(scrollCssPath, 'utf8'))
          const hasFade = /\[data-scroll-fade-x='left'\]/.test(scrollCss)
            && /\[data-scroll-fade-x='right'\]/.test(scrollCss)
            && /\[data-scroll-fade-x='both'\]/.test(scrollCss)
          const hasArrow = /\.scroll-x-arrow\b/.test(scrollCss)
          if (!hasFade) {
            context.report({ node, message: 'scroll-surface.css 必须定义 left / right / both 横向边缘渐隐规则（data-scroll-fade-x）。' })
          }
          if (!hasArrow) {
            context.report({ node, message: 'scroll-surface.css 必须定义横向悬停可点击切换箭头样式（.scroll-x-arrow）。' })
          }
        }

        const scrollTsPath = join(rendererRoot, 'scroll-surface.ts')
        if (!existsSync(scrollTsPath)) {
          context.report({ node, message: '缺少 src/renderer/src/scroll-surface.ts（横向边缘渐隐与悬停箭头控制器）。' })
        } else {
          const scrollTs = readFileSync(scrollTsPath, 'utf8')
          if (!scrollTs.includes('data-scroll-fade-x') || !scrollTs.includes('subscribeHorizontalHover')) {
            context.report({ node, message: 'scroll-surface.ts 必须维护 data-scroll-fade-x 状态并导出 subscribeHorizontalHover 供悬停左右箭头使用。' })
          }
        }
      },
    }
  },
}

export default {
  meta: {
    name: 'crewmesh-scroll',
  },
  rules: {
    'no-vertical-scrollbar': noVerticalScrollbarRule,
    'no-horizontal-scrollbar': noHorizontalScrollbarRule,
    'require-horizontal-edge-fade-arrows': requireHorizontalEdgeFadeArrowsRule,
  },
}
