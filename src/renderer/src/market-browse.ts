/** Sorting uses only the actual bundled catalog fields; the default preserves editorial order. */
export type MarketSort = 'catalog' | 'name-asc' | 'name-desc' | 'category'
type CatalogEntry = { name: string; category: string }
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
export function sortMarketEntries<T extends CatalogEntry>(entries: readonly T[], sort: MarketSort): T[] {
  const result = [...entries]
  if (sort === 'name-asc') result.sort((a, b) => collator.compare(a.name, b.name))
  if (sort === 'name-desc') result.sort((a, b) => collator.compare(b.name, a.name))
  if (sort === 'category') result.sort((a, b) => collator.compare(a.category, b.category) || collator.compare(a.name, b.name))
  return result
}
