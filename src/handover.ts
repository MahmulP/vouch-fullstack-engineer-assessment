import { createHash } from 'node:crypto'
import type { FastifyBaseLogger } from 'fastify'
import { decide } from './domain/decide.ts'
import { normalize } from './domain/normalize.ts'
import type { Entry, Handover, HandoverRequest, Interpretation } from './domain/schema.ts'
import { verify } from './domain/verify.ts'

type Problems = ReturnType<typeof verify>['problems']
export type Interpret = (
  input: { morningDate: string; entries: Entry[]; problems: Problems },
  log: FastifyBaseLogger,
) => Promise<Interpretation>

export class GenerationError extends Error {}

const CACHE_LIMIT = 200

export function createHandover(interpret: Interpret) {
  const verified = new Map<string, Promise<ReturnType<typeof verify>>>()

  const interpretAndVerify = async (morningDate: string, entries: Entry[], log: FastifyBaseLogger) => {
    let result: ReturnType<typeof verify> | undefined
    for (const attempt of [1, 2]) {
      const labels = await interpret({ morningDate, entries, problems: result?.problems ?? [] }, log)
      result = verify(labels, entries)
      for (const { ids, reason } of result.problems) {
        // Capitalised words may be guest names, which must stay out of the logs.
        log.warn({ stage: 'verify', event: 'grounding_failed', attempt, sourceIds: ids, reason: reason.replace(/\p{Lu}\p{Ll}+/gu, '[name]') })
      }
      if (!result.problems.length) break
    }
    return result!
  }

  return async (request: HandoverRequest, log: FastifyBaseLogger): Promise<Handover> => {
    const { morningDate, hotel } = request
    const { entries, excluded, warnings } = normalize(request)
    log.info({ stage: 'normalize', event: 'entries_read', events: request.events.length, kept: entries.length })
    if (excluded.length) log.info({ stage: 'normalize', event: 'entry_excluded', reason: 'after_cutoff', sourceIds: excluded })
    for (const reason of warnings) log.warn({ stage: 'normalize', event: 'feed_warning', reason })
    if (!entries.length) return { morningDate, items: [], sources: {}, leftOut: [], warnings }

    const key = createHash('sha256').update(JSON.stringify([hotel.id, morningDate, entries])).digest('hex')
    let pending = verified.get(key)
    log.info({ stage: 'interpret', event: pending ? 'cache_hit' : 'cache_miss' })
    if (!pending) {
      pending = interpretAndVerify(morningDate, entries, log)
      verified.set(key, pending)
      pending.catch(() => verified.delete(key))
      if (verified.size > CACHE_LIMIT) verified.delete(verified.keys().next().value!)
    }

    const { threads, leftOut, problems } = await pending.catch((cause) => {
      throw new GenerationError('The handover could not be generated.', { cause })
    })
    if (problems.length) warnings.push('Some items show the original log text, because their summary could not be verified.')

    log.info({ stage: 'verify', event: 'labels_accepted', threads: threads.map(({ entries, urgentBecause }) => ({ entries, urgentBecause })) })

    const items = decide(threads, entries, morningDate)
    for (const { refs, state, priority } of items) {
      log.info({ stage: 'decide', event: 'item_decided', sourceIds: refs, state, priority })
    }
    const sources = Object.fromEntries(entries.map(({ id, text, shiftEnds, event }) => [id, { text, shiftEnds, loggedAt: event?.loggedAt }]))
    return { morningDate, items, sources, leftOut, warnings }
  }
}
