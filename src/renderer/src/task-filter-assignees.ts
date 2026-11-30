import { taskFilterChoices } from '../../shared/project.ts'
import type { TaskFilters } from '../../shared/project.ts'

export type AssigneeFilterFacet = 'assignee' | 'agent' | 'crew'

/** Three presentation facets share the existing OR-based assignee field. */
export function assigneeFacetContains(facet: AssigneeFilterFacet, id: string): boolean {
  if (facet === 'agent' || facet === 'crew') return id.startsWith(`${facet}:`)
  return !id.startsWith('agent:') && !id.startsWith('crew:')
}

export function replaceAssigneeFacet(filters: TaskFilters, facet: AssigneeFilterFacet, selected: readonly string[]): TaskFilters {
  const values = [...taskFilterChoices(filters, 'assignee').filter(id => !assigneeFacetContains(facet, id)), ...selected].slice(0, 100)
  const choices = { ...filters.choices }
  if (values.length) choices.assignee = values
  else delete choices.assignee
  return { ...filters, assignee: undefined, choices: Object.keys(choices).length ? choices : undefined }
}
