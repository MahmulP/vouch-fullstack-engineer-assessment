import type { Entry, HandoverRequest } from './schema.ts'

const DAY = 86_400_000
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MONTH = `(?:${MONTHS.join('|')})[a-z]*`
const DATE = new RegExp(
  `(?<iso>\\d{4}-\\d{2}-\\d{2})|(?<d1>\\d{1,2})(?:st|nd|rd|th)?\\s+(?<m1>${MONTH})|\\b(?<m2>${MONTH})\\s+(?<d2>\\d{1,2})\\b|(?<m3>\\d{1,2})月(?<d3>\\d{1,2})日`,
  'gi',
)
const HEADING = /^#|^\**night of\b/i
// Split on blank lines, before headings and list items, and after heading lines.
const BLOCKS = /\r?\n\s*\r?\n|\r?\n(?=\s*(?:#|[-*•]\s|\d+[.)]\s))|(?<=^(?:#|\**night of\b)[^\n]*)\r?\n/im

export function normalize({ hotel, events, proseText, morningDate }: HandoverRequest) {
  const warnings: string[] = []
  const entries: Entry[] = []
  const morning = Date.parse(morningDate)

  const [hours, minutes] = hotel.timezone.slice(1).split(':').map(Number) as [number, number]
  const offset = (hotel.timezone.startsWith('-') ? -1 : 1) * (hours * 60 + minutes) * 60_000

  for (const { id, timestamp, description, ...event } of events.toSorted(
    (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp),
  )) {
    // A night runs from just after 07:00 to 07:00 the next day, hotel time.
    const localTime = Date.parse(timestamp) + offset
    const shiftEnds = new Date(Math.ceil((localTime - 7 * 3_600_000) / DAY) * DAY).toISOString().slice(0, 10)
    entries.push({ id, text: description, shiftEnds, event: { loggedAt: timestamp, ...event } })
  }

  let shiftEnds: string | null = null
  let count = 0
  for (const block of proseText.split(BLOCKS)) {
    const text = block.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()
    if (!/[\p{L}\p{N}]/u.test(text)) continue

    if (HEADING.test(text)) {
      const dates = [...text.matchAll(DATE)].flatMap(({ groups: g = {} }) => {
        if (g.iso) return Date.parse(g.iso) || []
        const month = g.m3 ? Number(g.m3) - 1 : MONTHS.indexOf((g.m1 ?? g.m2)!.slice(0, 3).toLowerCase())
        const day = Number(g.d1 ?? g.d2 ?? g.d3)
        if (month < 0 || month > 11 || day < 1 || day > 31) return []
        // Headings rarely carry a year, so take the one closest to the requested morning.
        const year = new Date(morning).getUTCFullYear()
        return [year - 1, year, year + 1]
          .map((y) => Date.UTC(y, month, day))
          .sort((a, b) => Math.abs(a - morning) - Math.abs(b - morning))[0]!
      })
      if (dates.length) {
        const end = dates.length > 1 || /morning/i.test(text) ? dates.at(-1)! : dates[0]! + DAY
        shiftEnds = new Date(end).toISOString().slice(0, 10)
        continue
      }
      if (/night|shift/i.test(text)) shiftEnds = null
    }
    entries.push({ id: `prose-${++count}`, text, shiftEnds })
  }

  const kept = entries
    .filter((entry) => !entry.shiftEnds || entry.shiftEnds <= morningDate)
    .sort((a, b) => (a.shiftEnds ?? morningDate).localeCompare(b.shiftEnds ?? morningDate))
  const seen = new Set<string>()
  for (const entry of kept) {
    if (seen.has(entry.id)) {
      warnings.push(`Two entries share the ID ${entry.id}; both were kept.`)
      entry.id = `${entry.id}-${seen.size}`
    }
    seen.add(entry.id)
  }

  if (!events.length && !proseText.trim()) {
    warnings.push('No input received; verify the feed.')
  } else if (!kept.some((entry) => entry.shiftEnds === morningDate)) {
    warnings.push(`No entries found for the shift ending ${morningDate}; verify the feed.`)
  }
  return { entries: kept, excluded: entries.filter((entry) => !kept.includes(entry)).map((entry) => entry.id), warnings }
}
