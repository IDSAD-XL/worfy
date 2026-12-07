// harness/lib/tickets-place.cjs: ticketOfBranch, the ticket a branch names by the profile's tickets.branch, which
// `land --check` reads. It lived in harness/lib/ticket-trail.cjs until the reader of a ticket's trail went with the
// verification paths (worfy-polish 231); its tests moved here with it. ticketsPlace and baseBranch are tested by
// harness/bin/tests/land-check.test.sh.
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

type Ticket = { epic: string; nn: string }
type TicketsPlace = { ticketOfBranch: (branch: unknown, template: unknown) => Ticket | null }

const tp = createRequire(import.meta.url)('../../harness/lib/tickets-place.cjs') as TicketsPlace

describe('ticketOfBranch', () => {
  it('reads the epic and the number by the template of the profile', () => {
    expect(tp.ticketOfBranch('worfy-harness-guarantees/04', '<epic>/<NN>')).toEqual({ epic: 'worfy-harness-guarantees', nn: '04' })
    expect(tp.ticketOfBranch('pay-flow/07-retry', '<epic>/<NN>-<slug>')).toEqual({ epic: 'pay-flow', nn: '07' })
  })

  it('gives no ticket for a branch off the template, or with no template', () => {
    expect(tp.ticketOfBranch('fix-ci-by-hand', '<epic>/<NN>')).toBeNull()
    expect(tp.ticketOfBranch('worfy-harness-guarantees/04-extra', '<epic>/<NN>')).toBeNull()
    expect(tp.ticketOfBranch('a/b/04', '<epic>/<NN>')).toBeNull()
    expect(tp.ticketOfBranch('e/04', null)).toBeNull()
    expect(tp.ticketOfBranch('e/04', '<epic>/x')).toBeNull()
    expect(tp.ticketOfBranch('', '<epic>/<NN>')).toBeNull()
  })

  it('reads the literal parts of the template as text, not as a pattern', () => {
    expect(tp.ticketOfBranch('t.e/04', 't.<epic>/<NN>')).toEqual({ epic: 'e', nn: '04' })
    expect(tp.ticketOfBranch('txe/04', 't.<epic>/<NN>')).toBeNull()
    expect(tp.ticketOfBranch('t+e/04', 't+<epic>/<NN>')).toEqual({ epic: 'e', nn: '04' })
    expect(tp.ticketOfBranch('tte/04', 't+<epic>/<NN>')).toBeNull()
  })
})
