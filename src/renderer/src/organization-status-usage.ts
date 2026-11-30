import { taskStatusesForType } from '../../shared/project'
import type { ProjectView, TaskType } from '../../shared/project'
import type { Space } from '../../shared/workspace'
import { configFor } from './project-ui'

export function organizationStatusUsage(project: ProjectView, spaces: Space[], statusId: string): { space: Space; types: TaskType[] }[] {
  return spaces.filter(space => !!space.role && !space.archived).flatMap(space => {
    const config = configFor(project, space.id)
    if (!config.statuses.some(status => status.id === statusId)) return []
    return [{ space, types: config.types.filter(type => type.enabled !== false && taskStatusesForType(config, type.id).some(status => status.id === statusId)) }]
  })
}
