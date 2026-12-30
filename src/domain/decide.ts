import type { Entry, Item, Thread } from './schema.ts'

const PRIORITY_ORDER = { act: 0, pending: 1, fyi: 2 }

export function decide(threads: Thread[], entries: Entry[], morningDate: string): Item[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const isUnresolved = (id: string) => ['unresolved', 'pending'].includes(byId.get(id)?.event?.status ?? '')

  // An entry logged as unresolved has to leave something open, whatever the model says.
  const keptOpen = new Set(
    threads.flatMap((thread) => thread.entries.filter((e) => ['opens', 'reopens', 'updates'].includes(e.effect)).map((e) => e.id)),
  )

  return threads
    .map((thread): Item => {
      const order = entries.filter((entry) => thread.entries.some(({ id }) => id === entry.id))
      // Undated prose is treated as tonight's, so it is not mistaken for old news.
      const history = order
        .map(({ id, night }) => ({ id, night: night ?? morningDate, effect: thread.entries.find((e) => e.id === id)!.effect }))
        .sort((a, b) => a.night.localeCompare(b.night))

      let open = false
      let resolvedOn = ''
      for (const { id, night, effect } of history) {
        if (effect === 'opens' || effect === 'reopens' || (isUnresolved(id) && (effect === 'updates' || !keptOpen.has(id)))) {
          open = true
        } else if (effect === 'resolves') {
          open = false
          resolvedOn = night
        }
      }

      const isNew = history[0]!.night === morningDate
      const unclear = [...thread.unclear]
      if (order.some((entry) => !entry.night)) unclear.push('The log does not say which night this happened.')

      return {
        text: [thread.summary, thread.action && `Next: ${thread.action}`, ...unclear.map((note) => `Unclear: ${note}`)].filter(Boolean).join(' '),
        summary: thread.summary,
        action: thread.action,
        unclear,
        priority: !open ? 'fyi' : thread.urgentBecause.length ? 'act' : 'pending',
        state: isNew ? 'new_tonight' : open ? 'still_open' : resolvedOn === morningDate ? 'newly_resolved' : 'resolved_earlier',
        refs: history.map(({ id }) => id),
      }
    })
    .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority])
}
