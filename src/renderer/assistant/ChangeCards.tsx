// The card of the changes the chat proposes (worfy-polish ticket 557, point 6; the owner's decision of 2026-12-28): what
// will happen, as main reads it from the call that will run and from the state now; Accept, Dismiss, and a field for what
// should be different, whose words go to the chat as a message. Nothing changes before Accept.
//
// - One change: its title heads the card. Several of one message: a list on one card with one Accept, run in their order.
// - A new Schedule alone is the card of the Schedules (ScheduleProposalCard.tsx): the same fields, to change on the card,
//   and main's next dates.
// - A setting is shown «before → after», as the card of the Assistant's own settings is. A long text — a prompt — is folded
//   to its first line and opens whole.
// - After Accept each change says what became of it: done, with a link to the place and Undo where worfy can take it back;
//   or not, with the reason of its handler, and Try again for what did not run.
import { useId, useState, type ReactElement } from 'react'
import type { CardChangeView, CardLink, CardRow, ChangeCardView } from '../../shared/assistant/change-cards'
import { readableReason } from '../ipc'
import { setView } from '../session/navigation'
import { openSettings } from '../settings/settings-window'
import { showToast } from '../toast/toasts'
import { Icon, Spark } from './icons'
import { openTarget } from './open'
import { NewScheduleCard } from './ScheduleProposalCard'
import { acceptCard, dismissCard, keepFilledCard, undoCardChange, useChangeCards } from './useChangeCards'
import './change-cards.css'

/** A text longer than this, or of several lines, is folded. */
const FOLD_CHARS = 140

const LINK_WORDS: Readonly<Record<CardLink['kind'], string>> = { session: 'Open the Session', pr: 'Open the PR', pipeline: 'Open the Pipeline', project: 'Open the Project', url: 'Open', health: 'Open the Health check', schedules: 'Open Schedules', settings: 'Open Settings' }

/** Opens the place of a change. */
async function openLink(link: CardLink): Promise<void> {
  if (link.kind === 'schedules') return setView('schedules')
  if (link.kind === 'settings') return openSettings(link.section ?? undefined)
  const problem = await openTarget(link)
  if (problem !== undefined) showToast({ kind: 'error', key: 'assistant:change:open', text: `Open: ${readableReason(problem)}` })
}

/** A value; a long one shows its first line, and the rest on a click. */
function Value({ text, className }: { text: string; className: string }): ReactElement {
  const [open, setOpen] = useState(false)
  const long = text.length > FOLD_CHARS || text.includes('\n')
  if (!long) return <span className={className}>{text}</span>
  const first = text.split('\n').find((line) => line.trim() !== '') ?? text
  return (
    <span className={`${className} w-asst-changes__long`} data-open={open}>
      <span className="w-asst-changes__text">{open ? text : `${first.slice(0, FOLD_CHARS)}…`}</span>
      <button type="button" className="w-link w-asst-link" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Show less' : 'Show all'}
      </button>
    </span>
  )
}

function Row({ row }: { row: CardRow }): ReactElement {
  if (row.before === null) {
    return (
      <div className="w-asst-change__row w-asst-changes__row" data-testid="assistant-card-row">
        <span className="w-asst-change__label">{row.label}</span>
        <Value text={row.after} className="w-asst-changes__value" />
      </div>
    )
  }
  return (
    <div className="w-asst-change__row" data-testid="assistant-card-row">
      <span className="w-asst-change__label">{row.label}</span>
      <Value text={row.before} className="w-asst-change__before w-asst-changes__cell" />
      <Value text={row.after} className="w-asst-change__after w-asst-changes__cell" />
    </div>
  )
}

const STATE_WORDS: Readonly<Record<CardChangeView['state'], string>> = { waiting: 'Not run', running: 'Working…', done: 'Done', failed: 'Not done' }

/** One change: what it does, and what became of it. */
function Change({ card, change, several }: { card: ChangeCardView; change: CardChangeView; several: boolean }): ReactElement {
  const [refused, setRefused] = useState<string | null>(null)
  const [undoing, setUndoing] = useState(false)
  const started = card.changes.some(({ state }) => state !== 'waiting')
  const undo = async (): Promise<void> => {
    setUndoing(true)
    setRefused(await undoCardChange(card.id, change.id))
    setUndoing(false)
  }
  const { link } = change
  return (
    <section className="w-asst-changes__change" data-testid="assistant-card-change" data-state={change.state} aria-label={change.title}>
      {several ? (
        <h4 className="w-asst-changes__name">
          {change.title}
          {change.machine === null ? null : <span className="w-asst-change__hint"> on {change.machine}</span>}
        </h4>
      ) : null}
      {change.about === null ? null : <p className="w-asst-change__why w-asst-changes__about">{change.about}</p>}
      {change.list.length === 0 ? null : (
        <ul className="w-asst-changes__list">
          {change.list.map((each, index) => (
            // Two Sessions may share a name; the list never moves within a card.
            <li key={`${index}:${each}`}>{each}</li>
          ))}
        </ul>
      )}
      {change.rows.map((row, index) => (
        <Row key={`${index}:${row.label}`} row={row} />
      ))}
      {change.note === null || change.state === 'done' ? null : <p className="w-asst-changes__note">{change.note}</p>}
      {started && (card.state !== 'dismissed' || change.state !== 'waiting') ? (
        <div className="w-asst-changes__outcome" data-state={change.state} role="status">
          {change.state === 'done' ? <Icon name="check" /> : change.state === 'failed' ? <Icon name="ci" /> : null}
          <span className="w-asst-changes__became">{change.undo === 'done' ? 'Undone' : STATE_WORDS[change.state]}</span>
          {link !== null && change.state === 'done' ? (
            <button type="button" className="w-link w-asst-link" onClick={() => void openLink(link)}>
              {LINK_WORDS[link.kind]}
            </button>
          ) : null}
          {change.undo === 'offered' ? (
            <button type="button" className="w-asst-button" disabled={undoing} onClick={() => void undo()}>
              <Icon name="undo" />
              Undo
            </button>
          ) : null}
        </div>
      ) : null}
      {change.result === null ? null : (
        <p className="w-asst-changes__note" data-testid="assistant-card-result">
          {change.result}
        </p>
      )}
      {change.error === null ? null : (
        <p className="w-asst-changes__error" role="alert">
          {change.error}
        </p>
      )}
      {refused === null ? null : (
        <p className="w-asst-changes__error" role="alert">
          {refused}
        </p>
      )}
    </section>
  )
}

const ASKS = 'What should be different?'

/** What should be different, in the person's words: it goes to the chat, and the card with it. */
function Correction({ cardId, onRefused }: { cardId: string; onRefused(reason: string | null): void }): ReactElement {
  const [text, setText] = useState('')
  const id = useId()
  const send = async (): Promise<void> => {
    if (text.trim() !== '') onRefused(await dismissCard(cardId, text.trim()))
  }
  return (
    <form
      className="w-asst-changes__correct"
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
    >
      {/* The tooltip: the least width of the sidebar cuts the placeholder. */}
      <input id={id} type="text" value={text} maxLength={4_000} placeholder={ASKS} aria-label={ASKS} title={ASKS} autoComplete="off" onChange={(event) => setText(event.target.value)} />
      <button type="submit" className="w-asst-button" disabled={text.trim() === ''}>
        Send
      </button>
    </form>
  )
}

function Refusal({ text }: { text: string | null }): ReactElement | null {
  return text === null ? null : (
    <p className="w-asst-changes__error" role="alert">
      {text}
    </p>
  )
}

/** One card of changes. */
export function ChangesCard({ card }: { card: ChangeCardView }): ReactElement {
  const [refused, setRefused] = useState<string | null>(null)
  const several = card.changes.length > 1
  const [only] = card.changes
  const tried = card.changes.some(({ state }) => state === 'failed')
  const filled = useChangeCards.getState().filled[card.id]

  // The ready card of a new Schedule, while it waits for the first Accept and shows what main shows.
  if (!several && only !== undefined && only.schedule !== null && card.state === 'waiting' && !tried) {
    return (
      <div className="w-asst-changes__ready" data-testid="assistant-changes" data-card-id={card.id} data-state={card.state}>
        {card.notice === null ? null : <p className="w-asst-changes__notice">{card.notice}</p>}
        <NewScheduleCard proposal={{ id: card.id, title: only.title, why: '' }} fields={only.schedule} clicks={{ accept: (fields) => acceptCard(card, fields), dismiss: () => void dismissCard(card.id).then(setRefused), filled, keepFilled: keepFilledCard, correct: <Correction cardId={card.id} onRefused={setRefused} /> }} />
        <Refusal text={refused} />
      </div>
    )
  }

  const title = several ? `${card.changes.length} changes` : (only?.title ?? '')
  // Dismissed with a part of it done: that part stands, with its Undo.
  const partly = card.state === 'dismissed' && card.changes.some(({ state }) => state === 'done')
  const hint = partly ? 'partly done' : card.state === 'dismissed' ? 'dismissed' : card.state === 'done' ? 'done' : !several && only?.machine != null ? `on ${only.machine}` : 'waits for you'
  return (
    <article className={`w-asst-change w-asst-changes${card.state === 'dismissed' && !partly ? ' w-asst-changes--gone' : ''}`} data-testid="assistant-changes" data-card-id={card.id} data-state={card.state} aria-label={title}>
      <div className="w-asst-change__head">
        <Spark />
        <span className="w-asst-change__title">{title}</span>
        <span className="w-asst-change__hint">{hint}</span>
      </div>
      {card.notice === null ? null : <p className="w-asst-changes__notice">{card.notice}</p>}
      {card.changes.map((change) => (
        <Change key={change.id} card={card} change={change} several={several} />
      ))}
      <Refusal text={refused} />
      {card.state === 'waiting' ? (
        <>
          <Correction cardId={card.id} onRefused={setRefused} />
          <div className="w-asst-change__foot">
            <span className="w-asst-change__note">{tried ? 'Only what was not done runs again.' : 'Nothing changes until you press Accept.'}</span>
            <button type="button" className="w-asst-button w-asst-button--ghost" onClick={() => void dismissCard(card.id).then(setRefused)}>
              Dismiss
            </button>
            <button type="button" className="w-asst-button w-asst-button--assistant" onClick={() => void acceptCard(card).then(setRefused)}>
              <Icon name="check" />
              {tried ? 'Try again' : 'Accept'}
            </button>
          </div>
        </>
      ) : null}
    </article>
  )
}

/** The cards under one answer of the chat, or at its end. */
export function ChangeCards({ cards }: { cards: readonly ChangeCardView[] | undefined }): ReactElement | null {
  return cards === undefined || cards.length === 0 ? null : (
    <>
      {cards.map((card) => (
        <ChangesCard key={card.id} card={card} />
      ))}
    </>
  )
}
