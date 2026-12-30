import { describe, expect, test } from 'vitest'
import { decide } from '../src/domain/decide.ts'
import { normalize } from '../src/domain/normalize.ts'
import type { Entry, Thread } from '../src/domain/schema.ts'
import { verify } from '../src/domain/verify.ts'

const hotel = { id: 'h', name: 'H', timezone: '+08:00' }
const event = (id: string, timestamp: string, status = 'unresolved') => ({
  id,
  timestamp,
  type: 'note',
  description: `about ${id}`,
  status,
})
const entry = (id: string, shiftEnds: string | null, text = 'text', extra = {}): Entry => ({
  id,
  shiftEnds,
  text,
  event: { loggedAt: '', type: 'note', ...extra },
})
const thread = (entries: [string, Thread['entries'][number]['effect']][], extra = {}): Thread => ({
  entries: entries.map(([id, effect]) => ({ id, effect })),
  summary: 'Summary',
  action: null,
  unclear: [],
  urgentBecause: [],
  ...extra,
})

describe('normalize', () => {
  test('ends the night at 07:00 hotel time, whatever offset was logged', () => {
    const events = [
      event('at-cutoff', '2026-05-29T07:00:00+08:00'),
      event('utc', '2026-05-28T22:59:00Z'),
      event('too-late', '2026-05-29T07:00:01+08:00'),
      event('night-before', '2026-05-28T07:00:00+08:00'),
    ]
    const { entries, excluded } = normalize({ hotel, events, proseText: '', morningDate: '2026-05-29' })
    expect(entries.map((e) => [e.id, e.shiftEnds])).toEqual([
      ['night-before', '2026-05-28'],
      ['utc', '2026-05-29'],
      ['at-cutoff', '2026-05-29'],
    ])
    expect(excluded).toEqual(['too-late'])
  })

  test.each([
    ['## Night of Wed 27 May → morning Thu 28 May', '2026-05-28'],
    ['## Night of 27 May', '2026-05-28'],
    ['## Morning of May 28', '2026-05-28'],
    ['## 2026-05-27 night shift', '2026-05-28'],
    ['## 5月27日 夜班', '2026-05-28'],
    ['Night of Wed 27 May', '2026-05-28'],
    ['## Thursday night', null],
  ])('dates prose under "%s"', (heading, night) => {
    const { entries } = normalize({
      hotel,
      events: [],
      proseText: `${heading}\nTap drips.\n- Lift stuck.`,
      morningDate: '2026-05-29',
    })
    expect(entries.filter((e) => !e.text.startsWith('#')).map((e) => [e.text, e.shiftEnds])).toEqual([
      ['Tap drips.', night],
      ['Lift stuck.', night],
    ])
  })

  test('picks the closest year across new year', () => {
    const { entries } = normalize({
      hotel,
      events: [],
      proseText: '## Night of 31 Dec\n\nQuiet.',
      morningDate: '2027-01-01',
    })
    expect(entries[0]!.shiftEnds).toBe('2027-01-01')
  })

  test('keeps both entries when IDs repeat, and warns', () => {
    const events = [event('x', '2026-05-29T01:00:00+08:00'), event('x', '2026-05-29T02:00:00+08:00')]
    const { entries, warnings } = normalize({ hotel, events, proseText: '', morningDate: '2026-05-29' })
    expect(new Set(entries.map((e) => e.id)).size).toBe(2)
    expect(warnings).toHaveLength(1)
  })
})

describe('decide', () => {
  const entries = [
    entry('mon', '2026-05-26'),
    entry('tue', '2026-05-27'),
    entry('fri', '2026-05-29'),
    entry('fri-unresolved', '2026-05-29', 'text', { status: 'unresolved' }),
  ]

  test.each<[string, Parameters<typeof thread>[0], string, string]>([
    ['opened earlier', [['mon', 'opens']], 'still_open', 'pending'],
    [
      'fixed tonight',
      [
        ['mon', 'opens'],
        ['fri', 'resolves'],
      ],
      'newly_resolved',
      'fyi',
    ],
    [
      'fixed earlier',
      [
        ['mon', 'opens'],
        ['tue', 'resolves'],
      ],
      'resolved_earlier',
      'fyi',
    ],
    [
      'fixed, then disputed',
      [
        ['mon', 'opens'],
        ['tue', 'resolves'],
        ['fri', 'reopens'],
      ],
      'still_open',
      'pending',
    ],
    ['opened tonight', [['fri', 'opens']], 'new_tonight', 'pending'],
    [
      'unresolved entry mislabelled as closed',
      [
        ['mon', 'opens'],
        ['fri-unresolved', 'resolves'],
      ],
      'still_open',
      'pending',
    ],
  ])('%s', (_name, history, state, priority) => {
    expect(decide([thread(history)], entries, '2026-05-29')[0]).toMatchObject({ state, priority })
  })

  test('puts safety first, then an appointment, then money', () => {
    const items = decide(
      [
        thread([['mon', 'opens']], { urgentBecause: ['money'] }),
        thread([['fri', 'opens']], { urgentBecause: ['appointment'] }),
        thread([['tue', 'opens']], { urgentBecause: ['money', 'safety'] }),
      ],
      entries,
      '2026-05-29',
    )
    expect(items.map((item) => item.refs[0])).toEqual(['tue', 'fri', 'mon'])
    expect(items.map((item) => item.priority)).toEqual(['act', 'act', 'act'])
  })

  test('only open issues can be urgent', () => {
    const urgent = { urgentBecause: ['safety'] }
    const items = decide([thread([['mon', 'info']], urgent), thread([['mon', 'opens']], urgent)], entries, '2026-05-29')
    expect(items.map((item) => item.priority)).toEqual(['act', 'fyi'])
  })
})

describe('verify', () => {
  const entries = [
    entry('a', '2026-05-29', 'Leak near room 215. One bucket used, SGD 1,000 quoted.', { guest: 'Ana Lim' }),
    entry('b', '2026-05-29', 'Late check-in', { guest: 'Bo Tan' }),
  ]
  const check = (summary: string) =>
    verify({ threads: [thread([['a', 'opens']], { summary }), thread([['b', 'info']])], notOperational: [] }, entries)
      .problems

  test.each(['Leak near room 215.', '1 bucket used for Ana Lim.', 'Quote is SGD 1000.'])('accepts "%s"', (summary) => {
    expect(check(summary)).toEqual([])
  })

  test.each([
    'Leak near room 216.',
    'Bo Tan reported a leak.',
    'The leak was fixed by Marcus.',
    'It leaked on Sunday, 31 May.',
  ])('rejects "%s"', (summary) => {
    expect(check(summary)).toHaveLength(1)
  })

  test('shows the original text when a claim is not grounded', () => {
    const { threads } = verify(
      {
        threads: [thread([['a', 'opens']], { summary: 'SGD 999 approved' }), thread([['b', 'info']])],
        notOperational: [],
      },
      entries,
    )
    expect(threads[0]).toMatchObject({ summary: entries[0]!.text, action: null })
  })

  test('reports every event the model skipped or tried to leave out', () => {
    const { threads, leftOut } = verify({ threads: [], notOperational: ['a'] }, entries)
    expect(threads.map((t) => t.entries[0]!.id)).toEqual(['a', 'b'])
    expect(leftOut).toEqual([])
  })
})
