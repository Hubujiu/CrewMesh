export const zentaoBugCsv = Buffer.from('QnVnseC6xSxCdWex6sziLEJ1Z9e0zKws08XPyLy2LNbYz9ayvdboDQo3LM7et6ixo7TmLNLRveK+9iwyLCK147v3yLfIzyy0sL/audix1SINCg==', 'base64')

export function trelloBoardFixture(count = 3) {
  const id = (prefix, number) => prefix + number.toString(16).padStart(23, '0')
  const review = id('a', 1), todo = id('a', 2), archived = id('a', 3), labelId = id('b', 1)
  const cards = Array.from({ length: count }, (_, index) => ({
    id: id('c', index + 1), idList: index % 2 === 0 ? review : todo,
    name: `验收卡片 ${index + 1}`, closed: false,
    shortUrl: `https://trello.com/c/${index.toString(36).padStart(8, 'A')}`,
    ...(index === 0 ? { desc: '卡片原描述', start: '2026-11-20T00:00:00.000Z', due: '2026-11-22T00:00:00.000Z', idLabels: [labelId] } : {}),
  }))
  return {
    id: id('d', 1), name: '迁移验收看板',
    lists: [{ id: review, name: 'Review queue', closed: false }, { id: todo, name: 'To Do', closed: false }, { id: archived, name: 'Archived', closed: true }],
    cards: [...cards, { id: id('c', count + 1), idList: todo, name: '已归档卡片', closed: true },
      { id: id('c', count + 2), idList: archived, name: '已归档列表的卡片', closed: false }],
    labels: [{ id: labelId, name: '交付', color: 'green' }],
    checklists: [{ id: id('e', 1), idCard: cards[0]?.id, name: '交付验收',
      checkItems: [{ name: '确认范围', state: 'complete' }, { name: '发布', state: 'incomplete' }] }],
  }
}
