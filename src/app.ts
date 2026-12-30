import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyError, type FastifyServerOptions, LogController } from 'fastify'
import { handoverRequest } from './domain/schema.ts'
import { createHandover, GenerationError, type Interpret, NotReadyError } from './handover.ts'

const root = join(import.meta.dirname, '..')

// Proxies such as Cloudflare drop a request after about two minutes.
const REPLY_WITHIN_MS = 100_000

export async function buildApp(
  interpret: Interpret,
  logger: FastifyServerOptions['logger'] = true,
  replyWithinMs = REPLY_WITHIN_MS,
) {
  const app = Fastify({
    logger,
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    genReqId: () => randomUUID(),
    bodyLimit: 2_000_000,
    // Only a proxy on the same machine or network may set the client address.
    trustProxy: ['loopback', 'uniquelocal'],
  })
  const generate = createHandover(interpret, replyWithinMs)

  await app.register(rateLimit, { global: false })
  await app.register(fastifyStatic, { root: join(root, 'public') })
  await app.register(fastifyStatic, { root: join(root, 'data'), prefix: '/data/', decorateReply: false })

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error instanceof NotReadyError) {
      return reply.code(503).header('retry-after', '1').send({ error: error.message, requestId: request.id })
    }
    const status = error instanceof GenerationError ? 502 : (error.statusCode ?? 500)
    request.log.error({ stage: 'respond', event: 'request_failed', status, err: error })
    return reply
      .code(status)
      .send({ error: status === 500 ? 'Unexpected error.' : error.message, requestId: request.id })
  })

  app.post('/handover', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { success, data, error } = handoverRequest.safeParse(request.body)
    if (!success) {
      const details = error.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
      request.log.warn({ stage: 'validate', event: 'request_rejected', reason: details })
      return reply.code(400).send({ error: 'Invalid request.', details, requestId: request.id })
    }

    const log = request.log.child({ hotelId: data.hotel.id, morningDate: data.morningDate })
    try {
      const handover = await generate(data, log)
      log.info({
        stage: 'respond',
        event: 'handover_ready',
        items: handover.items.length,
        warnings: handover.warnings.length,
      })
      return { requestId: request.id, ...handover }
    } catch (error) {
      if (error instanceof NotReadyError) log.warn({ stage: 'respond', event: 'still_preparing' })
      else
        log.error({ stage: 'interpret', event: 'generation_failed', reason: String((error as Error).cause ?? error) })
      throw error
    }
  })

  return app
}
