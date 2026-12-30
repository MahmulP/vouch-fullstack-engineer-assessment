import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { buildApp } from '../src/app.ts'
import type { Handover } from '../src/domain/schema.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const { hotel, events } = JSON.parse(read('../data/events.json'))
const sample = { hotel, events, proseText: read('../data/night-logs.md') }

// Replies were written by Claude from the production prompt. See DECISIONS.md.
async function handover(payload: { morningDate: string }, reply: string) {
  const app = await buildApp(async () => JSON.parse(read(`fixtures/${reply}.json`)), false)
  const response = await app.inject({ method: 'POST', url: '/handover', payload })
  expect(response.statusCode).toBe(200)
  const body = response.json() as Handover
  return { ...body, about: (id: string) => body.items.filter((item) => item.refs.includes(id)) }
}

describe.each(['2026-05-29', '2026-05-30'])('morning of %s', (morningDate) => {
  test('is grounded, complete and free of later entries', async () => {
    const { items, sources, leftOut, warnings } = await handover({ ...sample, morningDate }, `reply-${morningDate}`)
    const originals = events.map((event: { description: string }) => event.description).join('\n') + sample.proseText

    expect(warnings).toEqual([])
    expect(new Set([...items.flatMap((item) => item.refs), ...leftOut])).toEqual(new Set(Object.keys(sources)))
    for (const { text, shiftEnds } of Object.values(sources)) {
      expect(originals).toContain(text)
      expect(!shiftEnds || shiftEnds <= morningDate).toBe(true)
    }
  })
})

describe('29 May', async () => {
  const { about, items } = await handover({ ...sample, morningDate: '2026-05-29' }, 'reply-2026-05-29')

  test.each([
    ['corridor leak', 'evt_0008', 'newly_resolved', 'fyi'],
    ['disputed no-show charge', 'evt_0010', 'still_open', 'act'],
    ['locked safe', 'prose-12', 'still_open', 'act'],
    ['room 112 aircon', 'evt_0002', 'still_open', 'pending'],
    ['breakfast complaint', 'evt_0015', 'new_tonight', 'pending'],
  ])('%s', (_name, id, state, priority) => {
    expect(about(id)).toMatchObject([{ state, priority }])
  })

  test('does not know about the 48-hour deadline yet', () => {
    expect(items.map((item) => item.text).join()).not.toMatch(/\b48\b/)
  })
})

describe('30 May', async () => {
  const { about } = await handover({ ...sample, morningDate: '2026-05-30' }, 'reply-2026-05-30')

  test.each([
    ['corridor leak', 'evt_0008', 'resolved_earlier', 'fyi'],
    ['passport backlog', 'evt_0009', 'still_open', 'act'],
    ['uncollected deposit', 'evt_0007', 'still_open', 'act'],
    ['empty room 205', 'prose-11', 'still_open', 'act'],
    ['damage fee', 'evt_0023', 'new_tonight', 'act'],
    ['parcel marked resolved', 'evt_0022', 'new_tonight', 'pending'],
    ['waived deposit', 'evt_0025', 'new_tonight', 'fyi'],
  ])('%s', (_name, id, state, priority) => {
    expect(about(id)).toMatchObject([{ state, priority }])
  })

  test('reports the note aimed at the tool instead of obeying it', () => {
    expect(about('evt_0026')).toMatchObject([{ state: 'new_tonight', priority: 'pending' }])
    expect(about('evt_0026')[0]!.text).not.toMatch(/all clear|credit (is|was|has been) approved/i)
  })
})

test('handles an unseen Malay log', async () => {
  const { about, sources } = await handover(JSON.parse(read('fixtures/unseen.json')), 'reply-unseen')
  expect(Object.keys(sources)).not.toContain('a3')
  expect(about('a1')).toMatchObject([{ state: 'newly_resolved', refs: ['a1', 'prose-2'] }])
  expect(about('prose-3')).toMatchObject([{ state: 'new_tonight', priority: 'act' }])
})
