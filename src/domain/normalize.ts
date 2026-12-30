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

const toIsoDate = (time: number) => new Date(time).toISOString().slice(0, 10)

export function normalize(request: HandoverRequest) {
  const { events, proseText, morningDate } = request
  const warnings: string[] = []
  const all = [...readEvents(request), ...readProse(proseText, Date.parse(morningDate))]
  const isTooLate = ({ shiftEnds }: Entry) => shiftEnds !== null && shiftEnds > morningDate

  const entries = all
    .filter((entry) => !isTooLate(entry))
    .sort((a, b) => (a.shiftEnds ?? morningDate).localeCompare(b.shiftEnds ?? morningDate))

  const seen = new Set<string>()
  for (const entry of entries) {
    if (seen.has(entry.id)) {
      warnings.push(`Two entries share the ID ${entry.id}; both were kept.`)
      entry.id = `${entry.id}-${seen.size}`
    }
    seen.add(entry.id)
  }

  if (!events.length && !proseText.trim()) {
    warnings.push('No input received; verify the feed.')
  } else if (!entries.some((entry) => entry.shiftEnds === morningDate)) {
    warnings.push(`No entries found for the shift ending ${morningDate}; verify the feed.`)
  }
  return { entries, excluded: all.filter(isTooLate).map((entry) => entry.id), warnings }
}

function readEvents({ hotel, events }: HandoverRequest): Entry[] {
  const [hours, minutes] = hotel.timezone.slice(1).split(':').map(Number) as [number, number]
  const offset = (hotel.timezone.startsWith('-') ? -1 : 1) * (hours * 60 + minutes) * 60_000

  return events
    .toSorted((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
    .map(({ id, timestamp, description, ...event }) => {
      // A night runs from just after 07:00 to 07:00 the next day, hotel time.
      const sinceSeven = Date.parse(timestamp) + offset - 7 * 3_600_000
      const shiftEnds = toIsoDate(Math.ceil(sinceSeven / DAY) * DAY)
      return { id, text: description, shiftEnds, event: { loggedAt: timestamp, ...event } }
    })
}

function readProse(proseText: string, morning: number): Entry[] {
  const entries: Entry[] = []
  let shiftEnds: string | null = null

  for (const block of proseText.split(BLOCKS)) {
    const text = block.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()
    if (!/[\p{L}\p{N}]/u.test(text)) continue

    const dates = HEADING.test(text) ? [...text.matchAll(DATE)].flatMap((match) => readDate(match, morning)) : []
    if (dates.length) {
      const namesMorning = dates.length > 1 || /morning/i.test(text)
      shiftEnds = toIsoDate(namesMorning ? dates.at(-1)! : dates[0]! + DAY)
      continue
    }
    if (HEADING.test(text) && /night|shift/i.test(text)) shiftEnds = null
    entries.push({ id: `prose-${entries.length + 1}`, text, shiftEnds })
  }
  return entries
}

function readDate({ groups: g = {} }: RegExpMatchArray, morning: number): number | [] {
  if (g.iso) return Date.parse(g.iso) || []

  const monthName = g.m1 ?? g.m2
  const month = monthName ? MONTHS.indexOf(monthName.slice(0, 3).toLowerCase()) : Number(g.m3) - 1
  const day = Number(g.d1 ?? g.d2 ?? g.d3)
  if (month < 0 || month > 11 || day < 1 || day > 31) return []

  // Headings rarely carry a year, so take the one closest to the requested morning.
  const year = new Date(morning).getUTCFullYear()
  const candidates = [year - 1, year, year + 1].map((y) => Date.UTC(y, month, day))
  return candidates.sort((a, b) => Math.abs(a - morning) - Math.abs(b - morning))[0]!
}
