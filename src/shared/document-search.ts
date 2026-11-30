export interface SearchRange {
  start: number
  end: number
}

const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' })
const ascii = /^[\x00-\x7f]*$/

export function normalizeSearchText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replaceAll('ς', 'σ')
}

type FoldedSegment = SearchRange & { foldedEnd: number }

function projection(segments: Intl.Segments, folded: string): FoldedSegment[] | undefined {
  const parts: FoldedSegment[] = []
  let foldedEnd = 0
  for (const { index, segment } of segments) {
    const key = normalizeSearchText(segment)
    if (!folded.startsWith(key, foldedEnd)) return
    foldedEnd += key.length
    parts.push({ start: index, end: index + segment.length, foldedEnd })
  }
  return foldedEnd === folded.length ? parts : undefined
}

function projectedSegment(parts: FoldedSegment[], offset: number): SearchRange {
  let low = 0, high = parts.length - 1
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2)
    if (parts[middle].foldedEnd <= offset) low = middle + 1
    else high = middle
  }
  return parts[low]
}

// Locate a match in the original string. Normalization may expand, combine, or
// reorder code units, so its offsets are measured only at grapheme boundaries.
function originalSegment(value: string, segments: Intl.Segments, foldedOffset: number): Intl.SegmentData {
  let low = 0, high = value.length
  while (low < high) {
    const segment = segments.containing(low + Math.floor((high - low) / 2))!
    const end = segment.index + segment.segment.length
    if (normalizeSearchText(value.slice(0, end)).length <= foldedOffset) low = end
    else high = segment.index
  }
  return segments.containing(Math.min(low, value.length - 1))!
}

function sourceRange(value: string, folded: string, start: number, end: number, segments?: Intl.Segments): SearchRange {
  if (!segments) return { start, end }
  const first = originalSegment(value, segments, start)
  const last = originalSegment(value, segments, end - 1)
  let from = first.index, to = last.index + last.segment.length
  // Compatibility characters can join across their source grapheme boundary.
  while (from > 0 && !folded.startsWith(normalizeSearchText(value.slice(0, from)))) from = segments.containing(from - 1)!.index
  while (to < value.length && !folded.startsWith(normalizeSearchText(value.slice(0, to)))) {
    const next = segments.containing(to)!
    to = next.index + next.segment.length
  }
  return { start: from, end: to }
}

export function createSearchMatcher(query: string) {
  const key = normalizeSearchText(query.trim())

  function* find(value: string, all = false): Generator<SearchRange, undefined> {
    if (!key) return
    const folded = normalizeSearchText(value)
    let at = folded.indexOf(key)
    if (at < 0) return
    const segments = ascii.test(value) ? undefined : graphemes.segment(value)
    const unchanged = value === folded
    const parts = all && segments && !unchanged ? projection(segments, folded) : undefined
    while (at >= 0) {
      const end = at + key.length
      if (segments && unchanged) {
        const last = segments.containing(end - 1)!
        yield { start: segments.containing(at)!.index, end: last.index + last.segment.length }
      } else if (parts) {
        yield { start: projectedSegment(parts, at).start, end: projectedSegment(parts, end - 1).end }
      } else yield sourceRange(value, folded, at, end, segments)
      at = folded.indexOf(key, at + key.length)
    }
  }

  return {
    matches: (value: string): boolean => !!key && normalizeSearchText(value).includes(key),
    range: (value: string): SearchRange | undefined => find(value).next().value,
    ranges: (value: string): SearchRange[] => {
      const ranges: SearchRange[] = []
      for (const range of find(value, true)) {
        const previous = ranges.at(-1)
        if (previous && range.start < previous.end) previous.end = Math.max(previous.end, range.end)
        else ranges.push(range)
      }
      return ranges
    },
  }
}

export function searchExcerpt(value: string, range: SearchRange): string {
  const segments = graphemes.segment(value)
  const start = segments.containing(Math.max(0, range.start - 36))?.index ?? 0
  const last = segments.containing(Math.min(value.length - 1, range.end + 77))
  const end = last ? last.index + last.segment.length : value.length
  const excerpt = value.slice(start, end).trim()
  return `${start > 0 ? '…' : ''}${excerpt}${end < value.length ? '…' : ''}`
}
