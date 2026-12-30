import { createHash } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import type { FastifyBaseLogger } from 'fastify'
import { decide } from './domain/decide.ts'
import { normalize } from './domain/normalize.ts'
import type { Entry, Handover, HandoverRequest, Interpretation } from './domain/schema.ts'
import { verify } from './domain/verify.ts'

type Verified = ReturnType<typeof verify>
// An empty redo means report every entry.
type Input = { morningDate: string; entries: Entry[]; redo: string[]; problems: Verified['problems'] }
export type Interpret = (input: Input, log: FastifyBaseLogger) => Promise<Interpretation>

export class GenerationError extends Error {}
export class NotReadyError extends Error {}

const CACHE_LIMIT = 200

export function createHandover(interpret: Interpret, replyWithinMs: number) {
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

    const verified = pending.catch((cause) => {
      cache.delete(key)
      throw new GenerationError('The handover could not be generated.', { cause })
    })
    // The model run goes on after this reply, so the next request picks it up.
    const tooSlow = setTimeout(replyWithinMs, undefined, { ref: false }).then(() => {
      throw new NotReadyError('The handover is still being prepared. Send the same request again.')
    })
    const { threads, leftOut, problems } = await Promise.race([verified, tooSlow])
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
  const attempt = async (redo: string[], problems: Verified['problems'], kept: Interpretation) => {
    const reply = await interpret({ morningDate, entries, redo, problems }, log)
    const asked = (id: string) => !redo.length || redo.includes(id)
    const result = verify(
      {
        threads: [...kept.threads, ...reply.threads.filter((thread) => thread.entries.some(({ id }) => asked(id)))],
        notOperational: [...kept.notOperational, ...reply.notOperational.filter(asked)],
      },
      entries,
    )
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

  const first = await attempt([], [], nothing).catch(logFailure)
  if (!first) return attempt([], [], nothing)
  if (!first.problems.length) return first

  // Rewriting everything is slow, so redo only the rejected entries.
  // A missed entry may belong to any thread, so that needs a full rewrite.
  const known = new Set(entries.map(({ id }) => id))
  const redo = first.missed.length ? [] : first.problems.flatMap(({ ids }) => ids).filter((id) => known.has(id))
  const kept = redo.length ? { threads: first.accepted, notOperational: first.leftOut } : nothing
  const second = attempt(redo, first.problems, kept)
  // A partly verified first reply is still safe to show if the second attempt fails.
  return (await second.catch(logFailure)) ?? first
}
