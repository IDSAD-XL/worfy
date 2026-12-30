// "Accept by use" (worfy-guided-acceptance ticket 08): the cards above the groups of the Acceptance view, one for each
// Epic of worfy itself that ran in the owner's Stable copy for two weeks without a complaint. main decides which Epics
// and which checks (src/shared/acceptance/by-use.ts) and computes the card again at the click. The card says what worfy
// does not know, lists every check with a box to untick, and those that stay with the owner with the reason. Nothing is
// closed without the click, and there is no notification and no count for these cards.
import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { STAY_TEXT, daysText } from '../../shared/acceptance/by-use'
import { OWNER_CHECK_AUTOPILOT_HINT } from '../../shared/actions/render-template'
import type { ByUseCard, ByUseItem } from '../../shared/ipc/acceptance'
import { invoke, readableReason } from '../ipc'
import { Button } from '../theme/Button'
import { Checkbox } from '../theme/kit/Checkbox'
import { showToast } from '../toast/toasts'
import { plainText } from './item-text'
import { focusAcceptance, useAutopilotRuns } from './useAcceptance'

/** How many cards are shown before "Show N more". */
const SHOWN = 3

const EPIC_LINE_WAITS = 'Closed only together with every other check of the Epic'

const checks = (count: number): string => `${count} check${count === 1 ? '' : 's'}`
const refOf = ({ num, item }: ByUseItem): string => `${String(num).padStart(2, '0')} · ${item}`
/** By its text too: another check that takes the number is not the one unticked. */
const keyOf = ({ num, item, text }: ByUseItem): string => `${num} ${item} ${text}`
const cardKey = ({ projectId, epic }: ByUseCard): string => `${projectId} ${epic}`
const textOf = ({ text }: ByUseItem): string => plainText({ text, manual: true })

function Card({ card, onWrong, onAnswered }: { card: ByUseCard; onWrong: (item: ByUseItem) => void; onAnswered: (taken: boolean) => void }) {
  const { projectId, epic, items, epicLine, stay } = card
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set())
  const [sending, setSending] = useState(false)
  const autopilot = useAutopilotRuns(projectId)
  const isTicked = (item: ByUseItem): boolean => !unticked.has(keyOf(item))
  const whole = items.every(isTicked)
  const lineTicked = epicLine !== null && whole && isTicked(epicLine)
  const picked = [...items.filter(isTicked), ...(lineTicked ? [epicLine] : [])]
  const blocked = autopilot ? OWNER_CHECK_AUTOPILOT_HINT : sending ? 'Sending…' : null
  const reason = blocked ?? (picked.length === 0 ? 'Tick a check first' : null)
  const tick = (item: ByUseItem, next: boolean): void =>
    setUnticked((before) => {
      const after = new Set(before)
      if (next) after.delete(keyOf(item))
      else after.add(keyOf(item))
      return after
    })

  // The card goes with the first check sent, so what became of the click is said by a toast.
  const accept = async (): Promise<void> => {
    setSending(true)
    onAnswered(true)
    const result = await invoke('acceptance.byUseAccept', { projectId, epic, items: picked })
    setSending(false)
    if (!result.ok) onAnswered(false)
    // The toast shows three lines, so what became of the click stands in the first.
    if (!result.ok) showToast({ kind: 'error', text: `Nothing was accepted: ${readableReason(result.error)}` })
    else if (result.value.refused !== null) showToast({ kind: 'error', text: `Only ${result.value.sent} of ${checks(result.value.total)} sent: ${result.value.refused}` })
    else showToast({ kind: 'success', text: `${checks(result.value.sent)} of ${epic} went to the Orchestrator as accepted by use` })
  }
  const notYet = async (): Promise<void> => {
    setSending(true)
    onAnswered(true)
    const result = await invoke('acceptance.byUseNotYet', { projectId, epic })
    setSending(false)
    if (result.ok) return
    onAnswered(false)
    showToast({ kind: 'error', text: readableReason(result.error) })
  }

  const wrong = (item: ByUseItem) => (
    <Button variant="link" className="w-by-use__wrong" aria-label={`Something is wrong with ${refOf(item)}`} title="Open this check below, where Fail asks for your words" onClick={() => onWrong(item)} data-testid="by-use-wrong">
      Something is wrong
    </Button>
  )
  return (
    <section className="w-by-use" tabIndex={-1} aria-label={`Accept ${epic} by use`} data-testid="by-use-card" data-epic={epic}>
      <h2 className="w-by-use__title">
        {epic}: in your Stable copy for {daysText(card.days)}, worfy used on {card.used} of them. No Fail and no open rework Ticket.
      </h2>
      <p className="w-acc-muted">worfy does not know whether you used this feature itself. It only saw no Fail.</p>
      <ul className="w-by-use__items">
        {items.map((item) => (
          <li key={keyOf(item)} data-testid="by-use-item">
            <Checkbox checked={isTicked(item)} onCheckedChange={(next) => tick(item, next)}>
              <span className="w-by-use__ref">{refOf(item)}</span> {textOf(item)}
            </Checkbox>
            {wrong(item)}
          </li>
        ))}
        {epicLine !== null ? (
          <li data-testid="by-use-epic-line">
            <Checkbox checked={lineTicked} disabled={!whole} title={whole ? undefined : EPIC_LINE_WAITS} onCheckedChange={(next) => tick(epicLine, next)}>
              <span className="w-by-use__ref">{refOf(epicLine)}</span> {textOf(epicLine)}
            </Checkbox>
            {wrong(epicLine)}
          </li>
        ) : null}
      </ul>
      {stay.length > 0 ? (
        <>
          <h3 className="w-acc-pane__subtitle">Stay for you</h3>
          <ul className="w-by-use__items" data-testid="by-use-stay">
            {stay.map((item) => (
              <li key={keyOf(item)}>
                <span className="w-by-use__stays">
                  <span className="w-by-use__ref">{refOf(item)}</span> {textOf(item)} <span className="w-by-use__reason">— {STAY_TEXT[item.reason]}</span>
                </span>
                {wrong(item)}
              </li>
            ))}
          </ul>
          <p className="w-acc-muted" data-testid="by-use-open">
            {checks(stay.length)} {stay.length === 1 ? 'stays' : 'stay'} for you, so the Epic stays open
          </p>
        </>
      ) : null}
      <div className="w-by-use__bar">
        <Button variant="primary" aria-disabled={reason !== null} title={reason ?? 'Send these checks to the Orchestrator as “accepted by use, not checked”'} onClick={() => (reason === null ? void accept() : undefined)} data-testid="by-use-accept">
          Accept {checks(picked.length)} by use
        </Button>
        <Button aria-disabled={sending} title="Hide this card for 14 days, or until new work of the Epic is merged" onClick={() => (sending ? undefined : void notYet())} data-testid="by-use-not-yet">
          Not yet
        </Button>
        {autopilot ? <span className="w-acc-muted">{OWNER_CHECK_AUTOPILOT_HINT}</span> : null}
      </div>
    </section>
  )
}

/**
 * The cards; nothing without one. `focusWords`: puts the focus into the comment of the check selected in the panes below;
 * `focusList`: onto the list there.
 */
export function ByUseCards({ cards, focusWords, focusList }: { cards: readonly ByUseCard[]; focusWords: () => void; focusList: () => void }) {
  const [all, setAll] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  /** The card the owner answered last and its place: it goes when main sends the queue, and takes the focus with it. None once main has refused. */
  const answered = useRef<{ key: string; at: number } | null>(null)
  const answer = (key: string, at: number, taken: boolean): void => {
    if (taken) answered.current = { key, at }
    else if (answered.current?.key === key) answered.current = null
  }
  useLayoutEffect(() => {
    if (answered.current === null || cards.some((card) => cardKey(card) === answered.current?.key)) return
    const { at } = answered.current
    answered.current = null
    // The owner went on to something else meanwhile: the focus stays there.
    if (document.activeElement !== null && document.activeElement !== document.body) return
    const drawn = list.current?.querySelectorAll<HTMLElement>('[data-testid="by-use-card"]')
    const next = drawn?.[Math.min(at, drawn.length - 1)]
    if (next === undefined) focusList()
    else next.focus()
  }, [cards, focusList])
  if (cards.length === 0) return null
  const shown = all ? cards : cards.slice(0, SHOWN)
  const wrong = ({ projectId, epic }: ByUseCard, { num, item }: ByUseItem): void => {
    // Drawn at once: the comment of the check has to be there to take the focus.
    if (flushSync(() => focusAcceptance({ projectId, epic, num, item }))) focusWords()
    else showToast({ kind: 'error', text: 'This check is not in the list any more' })
  }
  return (
    <div ref={list} className="w-by-use-list" data-testid="by-use">
      {shown.map((card, at) => (
        <Card key={cardKey(card)} card={card} onWrong={(item) => wrong(card, item)} onAnswered={(taken) => answer(cardKey(card), at, taken)} />
      ))}
      {cards.length > shown.length ? (
        <Button variant="link" onClick={() => setAll(true)} data-testid="by-use-more">
          Show {cards.length - shown.length} more
        </Button>
      ) : null}
    </div>
  )
}
