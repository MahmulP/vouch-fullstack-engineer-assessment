import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { llmInterpreter } from '../src/llm.ts'

const log = Fastify({ logger: false }).log
const input = {
  morningDate: '2026-05-30',
  entries: [{ id: 'a', text: 'Tap drips.', shiftEnds: '2026-05-30' }],
  redo: ['a'],
  problems: [],
}
const valid = { threads: [], notOperational: ['a'] }

let provider: FastifyInstance
let choice: object
let received: { model: string; messages: { role: string; content: string }[] }

beforeEach(async () => {
  provider = Fastify()
  provider.post<{ Body: typeof received }>('/v1/chat/completions', async ({ body }) => {
    received = body
    return { choices: [choice], usage: { prompt_tokens: 1, completion_tokens: 1 } }
  })
  vi.stubEnv('OPENAI_BASE_URL', `${await provider.listen({ port: 0, host: '127.0.0.1' })}/v1`)
  vi.stubEnv('OPENAI_API_KEY', 'test')
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await provider.close()
})

test('sends the entries as data to the configured provider', async () => {
  choice = { finish_reason: 'stop', message: { content: JSON.stringify(valid) } }
  expect(await llmInterpreter('some-model')(input, log)).toEqual(valid)
  expect(received.model).toBe('some-model')
  expect(received.messages.map(({ role }) => role)).toEqual(['system', 'user'])
  expect(received.messages[0]!.content).not.toContain('Tap drips.')
  expect(JSON.parse(received.messages[1]!.content)).toMatchObject({ entries: input.entries, redo: ['a'] })
})

test.each([
  ['cut short', { finish_reason: 'length', message: { content: JSON.stringify(valid) } }],
  ['not JSON', { finish_reason: 'stop', message: { content: 'All clear!' } }],
  ['the wrong shape', { finish_reason: 'stop', message: { content: '{"items":[]}' } }],
  ['empty', { finish_reason: 'stop', message: { content: null } }],
])('rejects a reply that is %s', async (_name, bad) => {
  choice = bad
  await expect(llmInterpreter('some-model')(input, log)).rejects.toThrow()
})
