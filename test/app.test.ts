import { readFileSync } from 'node:fs'
import { describe, expect, test, vi } from 'vitest'
import { buildApp } from '../src/app.ts'
import type { Handover, Interpretation } from '../src/domain/schema.ts'
import type { Interpret } from '../src/handover.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const { hotel, events } = JSON.parse(read('../data/events.json'))
const empty = { hotel, events: [], proseText: '', morningDate: '2026-05-30' }

async function post(payload: unknown, interpret = vi.fn<Interpret>(), replyWithinMs?: number) {
  const app = await buildApp(interpret, false, replyWithinMs)
  const send = async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/handover',
      headers: { 'content-type': 'application/json' },
      payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
    })
    return {
      status: response.statusCode,
      headers: response.headers,
      body: response.json() as Handover & { error?: string; requestId: string },
    }
  }
  return { ...(await send()), send, interpret }
}

const thread = (id: string, summary: string): Interpretation['threads'][number] => ({
  entries: [{ id, effect: 'opens' }],
  summary,
  action: null,
  unclear: [],
  urgentBecause: [],
})

describe('requests', () => {
  test.each<[string, unknown]>([
    ['malformed JSON', '{"hotel":'],
    ['a missing field', { ...empty, proseText: undefined }],
    ['an impossible date', { ...empty, morningDate: '2026-02-30' }],
    ['an unknown timezone', { ...empty, hotel: { ...hotel, timezone: 'Singapore' } }],
    ['a timestamp without an offset', { ...empty, events: [{ ...events[0], timestamp: '2026-05-25T23:14:00' }] }],
    ['a wrong field type', { ...empty, events: [{ ...events[0], description: 42 }] }],
  ])('rejects %s', async (_name, payload) => {
    const { status, body, interpret } = await post(payload)
    expect(status).toBe(400)
    expect(body.requestId).toBeTruthy()
    expect(interpret).not.toHaveBeenCalled()
  })

  test('warns about an empty feed without calling the model', async () => {
    const { status, body, interpret } = await post(empty)
    expect(status).toBe(200)
    expect(body).toMatchObject({ items: [], sources: {}, warnings: ['No input received; verify the feed.'] })
    expect(interpret).not.toHaveBeenCalled()
  })

  test('reports a failed generation, then recovers on retry', async () => {
    const interpret = vi
      .fn<Interpret>()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue({ threads: [], notOperational: [] })
    const { status, body, send } = await post({ ...empty, events: [events[0]] }, interpret)
    expect(status).toBe(502)
    expect(body).not.toHaveProperty('items')
    expect((await send()).status).toBe(200)
  })

  test('asks the caller to retry when the model is slow, then returns the same run', async () => {
    let finish = (_reply: Interpretation) => {}
    const interpret = vi.fn<Interpret>(() => new Promise((resolve) => (finish = resolve)))
    const { status, headers, body, send } = await post({ ...empty, events: [events[0]] }, interpret, 20)
    expect(status).toBe(503)
    expect(headers['retry-after']).toBe('1')
    expect(body.requestId).toBeTruthy()
    expect(body).not.toHaveProperty('items')

    finish({ threads: [thread(events[0].id, 'Checked in.')], notOperational: [] })
    expect((await send()).body.items[0]!.summary).toBe('Checked in.')
    expect(interpret).toHaveBeenCalledTimes(1)
  })

  test('keeps a partly verified reply when the second attempt fails', async () => {
    const interpret = vi
      .fn<Interpret>()
      .mockResolvedValueOnce({ threads: [], notOperational: [] })
      .mockRejectedValue(new Error('timeout'))
    const { status, body } = await post({ ...empty, events: [events[0]] }, interpret)
    expect(status).toBe(200)
    expect(body.items[0]!.summary).toBe(events[0].description)
    expect(body.warnings).toContainEqual(expect.stringContaining('could not be verified'))
  })

  test('redoes the rejected entries only, but with the whole log to read', async () => {
    const [good, bad] = [events[0], events[1]]
    const interpret = vi
      .fn<Interpret>()
      .mockResolvedValueOnce({
        threads: [thread(good.id, 'Checked in.'), thread(bad.id, 'Stays 4 nights.')],
        notOperational: [],
      })
      .mockResolvedValueOnce({
        threads: [thread(bad.id, 'Aircon not cooling.'), thread(good.id, 'Reported twice.')],
        notOperational: [],
      })
    const { body } = await post({ ...empty, events: [good, bad] }, interpret)
    expect(interpret.mock.calls.map(([input]) => input.redo)).toEqual([[], [bad.id]])
    for (const [input] of interpret.mock.calls) {
      expect(input.entries.map(({ id }) => id)).toEqual([good.id, bad.id])
    }
    expect(body.items.map(({ summary }) => summary).sort()).toEqual(['Aircon not cooling.', 'Checked in.'])
  })

  test('asks once more after a bad reply, then shows the original text', async () => {
    const interpret = vi.fn<Interpret>().mockResolvedValue({ threads: [], notOperational: [] })
    const { body, send } = await post({ ...empty, events: [events[0]] }, interpret)
    expect(interpret).toHaveBeenCalledTimes(2)
    expect(body.items[0]!.summary).toBe(events[0].description)
    await send()
    expect(interpret).toHaveBeenCalledTimes(2)
  })
})

test('logs why a summary was rejected, without the guest name', async () => {
  const lines: string[] = []
  const reply = { entries: [{ id: 'evt_0001', effect: 'info' as const }], action: null, unclear: [], urgentBecause: [] }
  const app = await buildApp(
    async () => ({ threads: [{ ...reply, summary: 'Paid SGD 999 by Marcus.' }], notOperational: [] }),
    {
      stream: { write: (line: string) => void lines.push(line) },
    },
  )
  await app.inject({ method: 'POST', url: '/handover', payload: { ...empty, events: [events[0]] } })

  const rejected = lines.map((line) => JSON.parse(line)).find((line) => line.event === 'grounding_failed')
  expect(rejected).toMatchObject({
    hotelId: 'lumen-sg',
    morningDate: '2026-05-30',
    stage: 'verify',
    sourceIds: ['evt_0001'],
  })
  expect(rejected.reason).toContain('999')
  expect(lines.join()).not.toMatch(/Marcus|Tan Wei Ming/)
})
