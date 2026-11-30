import { createContext, useContext } from 'react'
import type { TaskStatusLocale } from '../../shared/project'

export const TaskStatusLanguage = createContext<TaskStatusLocale>('zh-CN')

export function useTaskStatusLanguage(): TaskStatusLocale {
  return useContext(TaskStatusLanguage)
}
