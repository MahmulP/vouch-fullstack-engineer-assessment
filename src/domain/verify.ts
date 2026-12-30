import type { Entry, Interpretation, Thread } from './schema.ts'

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const CHINESE_DIGITS = '零一二三四五六七八九十'
const UNVERIFIED = 'Shown as originally logged, because an automatic summary could not be verified.'

export function verify({ threads, notOperational }: Interpretation, entries: Entry[]) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const guests = entries.flatMap((entry) => entry.event?.guest ?? [])
  const problems: { ids: string[]; reason: string }[] = []
  const accepted: Thread[] = []

  const checked = threads.map((thread): Thread => {
    const ids = thread.entries.map((entry) => entry.id)
    const cited = ids.flatMap((id) => byId.get(id) ?? [])
    const evidence = JSON.stringify(cited.map(({ id, ...facts }) => facts))
      .toLowerCase()
      .replace(/(?<=\d),(?=\d)/g, '')
    const numbers = new Set((evidence.match(/\d+/g) ?? []).map(Number))
    NUMBER_WORDS.forEach((word, n) => {
      if (new RegExp(`\\b${word}\\b`).test(evidence) || evidence.includes(CHINESE_DIGITS[n]!)) numbers.add(n)
    })

    const claim = [thread.summary, thread.action, ...thread.unclear].join('. ').replace(/(?<=\d),(?=\d)/g, '')
    const unsupported = [
      ...(claim.match(/\d+/g) ?? []).filter((n) => !numbers.has(Number(n))),
      ...guests.filter((name) => claim.includes(name) && !evidence.includes(name.toLowerCase())),
      // A capital in mid-sentence is most likely a name, day or month.
      ...(claim.match(/(?<=[a-z,;] )[A-Z][a-z]{2,}/g) ?? []).filter(
        (word) => word !== 'Room' && !evidence.includes(word.toLowerCase()),
      ),
    ]
    const unknown = ids.filter((id) => !byId.has(id))
    if (!unsupported.length && !unknown.length && ids.length) {
      accepted.push(thread)
      return thread
    }

    problems.push({
      ids,
      reason: `not in the cited sources: ${[...new Set([...unknown, ...unsupported])].join(', ') || 'no source cited'}`,
    })
    // Keep the history, but show the original words instead of the unverified ones.
    return {
      ...thread,
      entries: thread.entries.filter((entry) => byId.has(entry.id)),
      summary: cited.map((entry) => entry.text).join(' / '),
      action: null,
      unclear: [UNVERIFIED],
    }
  })

  // The model may only leave out prose. Every structured event must be reported.
  const leftOut = notOperational.filter((id) => byId.has(id) && !byId.get(id)!.event)
  const covered = new Set([...leftOut, ...checked.flatMap((thread) => thread.entries.map((entry) => entry.id))])
  const missed = entries.filter((entry) => !covered.has(entry.id))
  if (missed.length) problems.push({ ids: missed.map((entry) => entry.id), reason: 'not reported' })

  return {
    problems,
    accepted,
    missed,
    leftOut,
    threads: [
      ...checked.filter((thread) => thread.entries.length),
      ...missed.map(
        (entry): Thread => ({
          entries: [{ id: entry.id, effect: entry.event?.status === 'resolved' ? 'info' : 'opens' }],
          summary: entry.text,
          action: null,
          unclear: [UNVERIFIED],
          urgentBecause: [],
        }),
      ),
    ],
  }
}
