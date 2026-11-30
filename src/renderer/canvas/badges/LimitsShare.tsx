import { useState } from 'react'
import type { LedgerScope, LedgerView } from '../../../shared/ipc/ledger'
import type { SlotProps, SlotSubject } from './index'
import { chipText, detailLines, limitsPeriod, limitsWords, sessionRow, ticketRow, useLimitsDetails, useLimitsLedger, type LedgerRow } from './limits-share'
import './limits-share.css'

// The chip of the share of the week on a Ticket card and a Session Node (Epic worfy-limits-ledger, ticket 10; the
// spec's places the ledger shows, 3): `≈3% · 91% cached`, or the tokens without a share — always when the ledger has
// tokens for the subject (owner's decision 2026-11-28, Q5 (a)). Its tooltip has the share with the window it is counted
// at, the tokens, the API dollars («API-equivalent», Q2 (a)), and — read when the pointer comes to it — the first pass
// and rework, the roles, the models and the cache losses of that Ticket or Session. Codex work weighs nothing in
// Claude's window: its chip has tokens, never a share or dollars (limits-share.ts).
//
// On a card the chip has a line of its own under the badges and actions (limits-share.css); ticket-card.ts gives that
// line (LIMITS_LINE) only to a card the same snapshot names (limitsLinesOf), so the chip shows on no other card. An
// Epic frame draws no badges: no chip there.
export const order = 50

/** What the chip counts: a Ticket's or a Session's row of the snapshot, and the scope of its own ledger. */
interface Target {
  scope: LedgerScope
  pick: (view: LedgerView | undefined) => LedgerRow | undefined
}

function targetOf(subject: SlotSubject): Target | null {
  const period = limitsPeriod(Date.now())
  if (subject.kind === 'ticket') {
    const { ticket } = subject
    return { scope: { kind: 'ticket', ticket: `${ticket.epic}/${String(ticket.num).padStart(2, '0')}`, period }, pick: (view) => ticketRow(view, ticket) }
  }
  if (subject.kind === 'session') return { scope: { kind: 'session', session: subject.sessionId, period }, pick: (view) => sessionRow(view, subject.sessionId) }
  return null
}

function Chip({ subject, target }: { subject: SlotSubject; target: Target }) {
  const view = useLimitsLedger(subject.projectId)
  const [want, setWant] = useState(false)
  const row = target.pick(view)
  // The Ticket's own key in the ledger (`demo/05` or `demo/5`), as the snapshot spelled it.
  const scope: LedgerScope = target.scope.kind === 'ticket' && row !== undefined ? { ...target.scope, ticket: row.key } : target.scope
  const details = useLimitsDetails(subject.projectId, scope, want && row !== undefined)
  const words = limitsWords(row, view?.calibration)
  if (words === null) return null
  const more = details === undefined ? (want ? ['Counting the rounds, roles, models and cache losses…'] : []) : detailLines(details)
  return (
    <span
      className="w-limits-share"
      data-testid="limits-share"
      data-share={words.share ? 'true' : undefined}
      title={[...words.lines, ...more].join('\n')}
      onPointerEnter={() => setWant(true)}
      onFocus={() => setWant(true)}
    >
      {chipText(words)}
    </span>
  )
}

export default function LimitsShare({ subject }: SlotProps) {
  const target = targetOf(subject)
  return target === null ? null : <Chip subject={subject} target={target} />
}
