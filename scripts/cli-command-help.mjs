import ts from 'typescript'

export function cliCommandHelp() {
  const id = 'virtual:crewmesh-command-help'
  return {
    name: 'crewmesh:cli-command-help',
    resolveId(source) { if (source === id) return '\0' + id },
    load(source) {
      if (source !== '\0' + id) return
      const files = ['src/shared/application-api.ts', 'src/shared/workspace.ts']
      const program = ts.createProgram(files, {
        module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
        target: ts.ScriptTarget.ES2023, strict: true, types: ['node'], skipLibCheck: true,
      })
      const checker = program.getTypeChecker()
      const show = type => checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.InTypeAlias)
      const methods = {}
      const variants = {}
      const api = program.getSourceFile(files[0]).statements.find(node => ts.isInterfaceDeclaration(node) && node.name.text === 'AssistantApi')
      for (const member of api.members) {
        const name = member.name.getText()
        if (!ts.isMethodSignature(member) || ['onSnapshot', 'onNotificationOpen', 'onWorkspaceDeepLink'].includes(name)) continue
        const signature = checker.getSignatureFromDeclaration(member)
        methods[name] = {
          arguments: member.parameters.map(parameter => ({
            name: parameter.name.getText(),
            type: show(checker.getTypeAtLocation(parameter)),
            optional: !!parameter.questionToken,
          })),
          returns: show(checker.getAwaitedType(signature.getReturnType()) ?? signature.getReturnType()),
        }
      }
      methods.workspaceDeepLinkDrain = { arguments: [], returns: 'DesktopDeepLink[]' }
      for (const [typeName, prefix] of [['WorkspaceCommand', 'workspace'], ['AccountCommand', 'account']]) {
        const definition = program.getSourceFile(files[1]).statements.find(node => ts.isTypeAliasDeclaration(node) && node.name.text === typeName)
        const union = checker.getTypeFromTypeNode(definition.type)
        for (const type of union.isUnion() ? union.types : [union]) {
          const key = type.getProperty('type')
          if (!key) continue
          const discriminator = checker.getTypeOfSymbol(key)
          const keys = discriminator.isUnion() ? discriminator.types : [discriminator]
          for (const item of keys) {
            if (!item.isStringLiteral()) continue
            const id = prefix + '.' + item.value
            const parameters = type.getProperties().filter(property => property.name !== 'type').map(property => ({
              name: property.name,
              type: show(checker.getTypeOfSymbol(property)),
              optional: !!(property.flags & ts.SymbolFlags.Optional),
            }))
            variants[id] = { input: 'object', parameters }
          }
        }
      }
      return `export const commandHelp = ${JSON.stringify({ methods, variants })}`
    },
  }
}
