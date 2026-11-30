import { taskTypeEmojis, taskTypeImageLimit, taskTypeImagePrefix, taskTypeImageSize } from '../shared/task-type-appearance.js'
import { validPng } from '../shared/png-image.js'

export function validateTaskTypeAppearance(command: { emoji?: unknown; image?: unknown }, previous?: { emoji?: string; image?: string }) {
  const emoji = command.emoji === undefined ? previous?.emoji : command.emoji ?? undefined
  const image = command.image === undefined ? previous?.image : command.image ?? undefined
  if (emoji !== undefined && (typeof emoji !== 'string' || !taskTypeEmojis.some(([symbol]) => symbol === emoji))) throw new Error('请选择可用的表情。')
  if (image !== undefined && (typeof image !== 'string' || !validPng(image, { prefix: taskTypeImagePrefix, limit: taskTypeImageLimit, size: taskTypeImageSize }))) throw new Error('请上传有效的任务类型 PNG 图标。')
  if (emoji && image) throw new Error('请选择一种任务类型图标。')
  return { emoji, image }
}
