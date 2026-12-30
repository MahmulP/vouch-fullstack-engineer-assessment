import { z } from 'zod'

export const handoverRequest = z.object({
  hotel: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    timezone: z.string().regex(/^[+-](0\d|1[0-4]):[0-5]\d$/, 'Expected an offset such as +08:00'),
  }),
  events: z.array(
    z.object({
      id: z.string().min(1),
      timestamp: z.iso.datetime({ offset: true }),
      type: z.string(),
      room: z.string().nullish(),
      guest: z.string().nullish(),
      description: z.string(),
      status: z.string().nullish(),
    }),
  ),
  proseText: z.string(),
  morningDate: z.iso.date(),
})

export const URGENCY = ['safety', 'departing_guest', 'legal_deadline', 'property', 'appointment', 'money'] as const

export const interpretation = z.object({
  threads: z.array(
    z.object({
      entries: z.array(
        z.object({
          id: z.string(),
          effect: z.enum(['opens', 'updates', 'resolves', 'reopens', 'info']),
        }),
      ),
      summary: z.string(),
      action: z.string().nullable(),
      unclear: z.array(z.string()),
      urgentBecause: z.array(z.enum(URGENCY)),
    }),
  ),
  notOperational: z.array(z.string()),
})

export type HandoverRequest = z.infer<typeof handoverRequest>
export type Interpretation = z.infer<typeof interpretation>
export type Thread = Interpretation['threads'][number]

export type Entry = {
  id: string
  text: string
  // The morning the shift ended, or null when the log gives no readable date.
  shiftEnds: string | null
  event?: { loggedAt: string; type: string; room?: string | null; guest?: string | null; status?: string | null }
}

export type Item = {
  text: string
  summary: string
  action: string | null
  unclear: string[]
  priority: 'act' | 'pending' | 'fyi'
  state: 'still_open' | 'newly_resolved' | 'new_tonight' | 'resolved_earlier'
  refs: string[]
}

export type Handover = {
  morningDate: string
  items: Item[]
  sources: Record<string, { text: string; shiftEnds: string | null; loggedAt?: string }>
  leftOut: string[]
  warnings: string[]
}
