// Discover new containers in changed subtrees and remeasure enclosing containers
// whose content changed size without resizing the container itself.
export function observeLayoutChanges(selector: string, attributes: string[],
  update: (elements: Set<HTMLElement>, removed: boolean) => void) {
  const collect = (root: HTMLElement, elements: Set<HTMLElement>) => {
    if (root.matches(selector)) elements.add(root)
    if (root.childElementCount) {
      for (const el of root.querySelectorAll<HTMLElement>(selector)) elements.add(el)
    }
  }
  const observer = new MutationObserver(records => {
    const roots = new Set<HTMLElement>()
    const elements = new Set<HTMLElement>()
    let removed = false
    for (const record of records) {
      const target = record.target instanceof HTMLElement ? record.target : record.target.parentElement
      if (!target?.isConnected) continue
      for (let el = target.closest<HTMLElement>(selector); el && !elements.has(el); el = el.parentElement?.closest(selector) ?? null) {
        elements.add(el)
      }
      if (record.type === 'attributes') {
        roots.add(target)
      } else if (record.type === 'childList') {
        for (const node of record.addedNodes) if (node instanceof HTMLElement && node.isConnected) roots.add(node)
        if (!removed) removed = Array.from(record.removedNodes).some(node => node instanceof HTMLElement)
      }
    }
    for (const root of roots) {
      let parent = root.parentElement
      while (parent && !roots.has(parent)) parent = parent.parentElement
      if (!parent) collect(root, elements)
    }
    if (elements.size || removed) update(elements, removed)
  })
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributeFilter: attributes })
  const initial = new Set<HTMLElement>()
  collect(document.body, initial)
  update(initial, false)
  return observer
}
