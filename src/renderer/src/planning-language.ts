import { hasIterationSchedule, iterationStatusNames } from '../../shared/project'
import type { Iteration, IterationSchedule } from '../../shared/project'
import type { UiLanguage } from '../../shared/ui-language'
export { taskPriorityLabel as planningPriorityLabel } from '../../shared/project'

const englishIterationStatuses: Record<Iteration['status'], string> = {
  planned: 'Planned',
  active: 'In progress',
  completed: 'Completed',
  canceled: 'Canceled',
}

export function iterationStatusLabel(status: Iteration['status'], language: UiLanguage): string {
  return language === 'en' ? englishIterationStatuses[status] : iterationStatusNames[status]
}

export function iterationScheduleLabel(iteration: IterationSchedule, language: UiLanguage): string {
  if (!hasIterationSchedule(iteration)) return language === 'en' ? 'Unscheduled' : '未排期'
  return `${iteration.startDate} ${language === 'en' ? '–' : '至'} ${iteration.endDate}`
}

