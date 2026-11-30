declare module 'virtual:crewmesh-command-help' {
  type Parameter = { name: string; type: string; optional: boolean }
  export const commandHelp: {
    methods: Record<string, { arguments: Parameter[]; returns: string }>
    variants: Record<string, { input: 'object'; parameters: Parameter[] }>
  }
}
