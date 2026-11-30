export const taskTypeEmojis = [
  ['📋', '清单'], ['🎯', '目标'], ['🐛', '缺陷'], ['🔎', '调查'], ['💡', '创意'], ['🚀', '发布'],
  ['🧪', '测试'], ['🔧', '维修'], ['🧰', '工具'], ['📝', '笔记'], ['📚', '资料'], ['📦', '交付'],
  ['⚡', '快速'], ['🎨', '设计'], ['🛡️', '安全'], ['📅', '日程'], ['💬', '沟通'], ['🏁', '里程碑'],
  ['🌱', '成长'], ['🔗', '链接'], ['🤝', '协作'], ['📊', '数据'], ['⚙️', '设置'], ['🌐', '全球'],
] as const

export const taskTypeSwatch = {
  green: { name: '绿色', color: '#16865c' }, blue: { name: '蓝色', color: '#3374c9' },
  purple: { name: '紫色', color: '#8855c9' }, orange: { name: '橙色', color: '#c46a1d' },
  red: { name: '红色', color: '#c94848' }, teal: { name: '青色', color: '#138c8d' },
  cyan: { name: '天蓝色', color: '#087fa9' }, yellow: { name: '金色', color: '#a66d09' },
  pink: { name: '玫红色', color: '#bf4776' }, brown: { name: '棕色', color: '#8b5b3d' },
  gray: { name: '石板灰', color: '#64748b' },
} as const

export const taskTypeImageSize = 64
export const taskTypeImageLimit = 32 * 1024
export const taskTypeImagePrefix = 'data:image/png;base64,'
