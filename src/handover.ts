import { createHash } from 'node:crypto'
import type { FastifyBaseLogger } from 'fastify'
import { decide } from './domain/decide.ts'
import { normalize } from './domain/normalize.ts'
import type { Entry, Handover, HandoverRequest, Interpretation } from './domain/schema.ts'
import { verify } from './domain/verify.ts'

type Verified = ReturnType<typeof verify>
type Input = { morningDate: string; entries: Entry[]; problems: Verified['problems'] }
export type Interpret = (input: Input, log: FastifyBaseLogger) => Promise<Interpretation>

export class GenerationError extends Error {}

const CACHE_LIMIT = 200

export function createHandover(interpret: Interpret) {
  const cache = new Map<string, Promise<Verified>>()

  return async (request: HandoverRequest, log: FastifyBaseLogger): Promise<Handover> => {
    const { morningDate, hotel } = request
    const { entries, excluded, warnings } = normalize(request)
    log.info({ stage: 'normalize', event: 'entries_read', received: request.events.length, kept: entries.length })
    log.info({ stage: 'normalize', event: 'entries_excluded', reason: 'after_cutoff', sourceIds: excluded })
    if (warnings.length) log.warn({ stage: 'normalize', event: 'feed_warning', reason: warnings })
    if (!entries.length) return { morningDate, items: [], sources: {}, leftOut: [], warnings }

    const key = createHash('sha256')
      .update(JSON.stringify([hotel.id, morningDate, entries]))
      .digest('hex')
    const cached = cache.get(key)
    log.info({ stage: 'interpret', event: cached ? 'cache_hit' : 'cache_miss' })
    const pending = cached ?? interpretAndVerify(interpret, morningDate, entries, log)
    cache.set(key, pending)
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!)

    const { threads, leftOut, problems } = await pending.catch((cause) => {
      cache.delete(key)
      throw new GenerationError('The handover could not be generated.', { cause })
    })
    if (problems.length) {
      warnings.push('Some items show the original log text, because their summary could not be verified.')
    }

    const items = decide(threads, entries, morningDate)
    log.info({
      stage: 'decide',
      event: 'items_decided',
      threads: threads.map(({ entries, urgentBecause }) => ({ entries, urgentBecause })),
      items: items.map(({ refs, state, priority }) => ({ sourceIds: refs, state, priority })),
    })
    const sources = Object.fromEntries(
      entries.map(({ id, text, shiftEnds, event }) => [id, { text, shiftEnds, loggedAt: event?.loggedAt }]),
    )
    return { morningDate, items, sources, leftOut, warnings }
  }
}

async function interpretAndVerify(
  interpret: Interpret,
  morningDate: string,
  entries: Entry[],
  log: FastifyBaseLogger,
): Promise<Verified> {
  const attempt = async (asked: Entry[], problems: Verified['problems'], kept: Interpretation) => {
    const reply = await interpret({ morningDate, entries: asked, problems }, log)
    const threads = [...kept.threads, ...reply.threads]
    const result = verify({ threads, notOperational: [...kept.notOperational, ...reply.notOperational] }, entries)
    for (const { ids, reason } of result.problems) {
      // Capitalised words may be guest names, which must stay out of the logs.
      const safeReason = reason.replace(/\p{Lu}\p{Ll}+/gu, '[name]')
      log.warn({ stage: 'verify', event: 'grounding_failed', sourceIds: ids, reason: safeReason })
    }
    return result
  }
  const logFailure = (error: Error) => {
    log.warn({ stage: 'interpret', event: 'attempt_failed', reason: error.message })
  }
  const nothing: Interpretation = { threads: [], notOperational: [] }

  const first = await attempt(entries, [], nothing).catch(logFailure)
  if (!first) return attempt(entries, [], nothing)
  if (!first.problems.length) return first

  // Redoing everything is slow, so send only the rejected entries.
  // A missed entry may belong to any thread, so that needs the full log.
  const rejected = first.problems.flatMap(({ ids }) => ids)
  const asked = first.missed.length ? [] : entries.filter(({ id }) => rejected.includes(id))
  const second = asked.length
    ? attempt(asked, first.problems, { threads: first.accepted, notOperational: first.leftOut })
    : attempt(entries, first.problems, nothing)
  // A partly verified first reply is still safe to show if the second attempt fails.
  return (await second.catch(logFailure)) ?? first
}
