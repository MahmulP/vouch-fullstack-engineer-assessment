import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyError, type FastifyServerOptions, LogController } from 'fastify'
import { handoverRequest } from './domain/schema.ts'
import { createHandover, GenerationError, type Interpret } from './handover.ts'

const root = join(import.meta.dirname, '..')

export async function buildApp(interpret: Interpret, logger: FastifyServerOptions['logger'] = true) {
  const app = Fastify({
    logger,
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    genReqId: () => randomUUID(),
    bodyLimit: 2_000_000,
    // Only a proxy on the same machine or network may set the client address.
    trustProxy: ['loopback', 'uniquelocal'],
  })
  const generate = createHandover(interpret)

  await app.register(rateLimit, { global: false })
  await app.register(fastifyStatic, { root: join(root, 'public') })
  await app.register(fastifyStatic, { root: join(root, 'data'), prefix: '/data/', decorateReply: false })

  app.setErrorHandler<FastifyError>((error, request, reply) => {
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
      log.error({ stage: 'interpret', event: 'generation_failed', reason: String((error as Error).cause ?? error) })
      throw error
    }
  })

  return app
}
