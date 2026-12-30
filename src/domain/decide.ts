import { type Entry, type Item, type Thread, URGENCY } from './schema.ts'

const PRIORITIES = ['act', 'pending', 'fyi']
const LEAVES_OPEN = ['opens', 'reopens', 'updates']

export function decide(threads: Thread[], entries: Entry[], morningDate: string): Item[] {
  // Most urgent reason first, so the top of "Act now" is the right place to start.
  const urgency = ({ urgentBecause }: Thread) =>
    Math.min(...urgentBecause.map((reason) => URGENCY.indexOf(reason)), URGENCY.length)
  const keptOpen = new Set(
    threads.flatMap((thread) => thread.entries.filter((e) => LEAVES_OPEN.includes(e.effect)).map((e) => e.id)),
  )

  return threads
    .toSorted((a, b) => urgency(a) - urgency(b))
    .map((thread): Item => {
      const { summary, action, urgentBecause } = thread
      const cited = entries.filter((entry) => thread.entries.some(({ id }) => id === entry.id))
      const { open, state } = replay(thread, cited, keptOpen, morningDate)

      const unclear = [...thread.unclear]
      if (cited.some((entry) => !entry.shiftEnds)) unclear.push('The log does not say which night this happened.')

      return {
        text: [summary, action && `Next: ${action}`, ...unclear.map((note) => `Unclear: ${note}`)]
          .filter(Boolean)
          .join(' '),
        summary,
        action,
        unclear,
        priority: !open ? 'fyi' : urgentBecause.length ? 'act' : 'pending',
        state,
        refs: cited.map(({ id }) => id),
      }
    })
    .sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority))
}

function replay(thread: Thread, cited: Entry[], keptOpen: Set<string>, morningDate: string) {
  let open = false
  let resolvedOn = ''

  // Undated prose counts as tonight's, so it is not mistaken for old news.
  for (const { id, shiftEnds, event } of cited) {
    const { effect } = thread.entries.find((entry) => entry.id === id)!
    const unresolved = event?.status === 'unresolved' || event?.status === 'pending'

    // An entry logged as unresolved has to leave something open, whatever the model says.
    if (effect === 'opens' || effect === 'reopens' || (unresolved && (effect === 'updates' || !keptOpen.has(id)))) {
      open = true
    } else if (effect === 'resolves') {
      open = false
      resolvedOn = shiftEnds ?? morningDate
    }
  }

  let state: Item['state'] = 'resolved_earlier'
  if ((cited[0]!.shiftEnds ?? morningDate) === morningDate) state = 'new_tonight'
  else if (open) state = 'still_open'
  else if (resolvedOn === morningDate) state = 'newly_resolved'
  return { open, state }
}
