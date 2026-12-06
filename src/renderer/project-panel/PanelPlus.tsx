// «+» of the Project panel (worfy-results ticket 09; ADR-0120, point 1; Q26): two items — Scheduled tasks opens the
// Schedules view (schedules/SchedulesView.tsx, which lists the open Project first), Pin a Card lists the Project's Cards
// in place of the panel's tab, and the one chosen becomes the tab Pinned Card. A window of a Linked machine pins nothing:
// Pin a Card stays in the menu inactive, with the reason under its name. The items bring no class: they take the kit's
// look (theme/kit/menu.css), the reason its note (worfy-polish ticket 222).
import { useState } from 'react'
import { setView } from '../session/navigation'
import { Menu, MenuItem } from '../theme/kit/Menu'
import { pinRefusal, setPinnedCard } from './pinned-card'
import { useResults } from './results-store'

export function PanelPlus({ onPinACard }: { onPinACard: () => void }) {
  const [open, setOpen] = useState(false)
  const refusal = pinRefusal()
  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      label="Add to the Project panel"
      align="end"
      testId="project-panel-plus-menu"
      trigger={
        <button type="button" className="w-project-panel__collapse" aria-label="Add to the Project panel" title="Add to the Project panel" data-testid="project-panel-plus">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="M8 3v10M3 8h10" />
          </svg>
        </button>
      }
    >
      <MenuItem onClick={() => setView('schedules')}>Scheduled tasks</MenuItem>
      <MenuItem disabled={refusal !== null} onClick={onPinACard} {...(refusal === null ? {} : { 'aria-description': refusal })}>
        Pin a Card
        {refusal === null ? null : (
          <span className="w-kit-menu__note" data-testid="pin-a-card-refused">
            {refusal}
          </span>
        )}
      </MenuItem>
    </Menu>
  )
}

/** Pin a Card: the Project's Cards, newest first, in place of the tab; a choice pins it and opens the tab Pinned Card. */
export function PinChooser({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const results = useResults(projectId)
  const [failed, setFailed] = useState<string | null>(null)
  const cards = (results ?? []).flatMap((result) => (result.open.kind === 'card' ? [{ id: result.id, cardId: result.open.cardId, title: result.title }] : []))
  const pin = (cardId: string) => {
    setFailed(null)
    void setPinnedCard(projectId, cardId).then((reason) => {
      if (reason === undefined) onDone()
      else setFailed(reason)
    })
  }
  return (
    <div className="w-project-panel__detail" data-testid="pin-chooser">
      <button type="button" className="w-link w-project-panel__back" aria-label="Back without pinning" onClick={onDone}>
        <span aria-hidden="true">←</span> Back
      </button>
      <h2 className="w-project-panel__detail-title">Pin a Card</h2>
      {results === null ? null : cards.length === 0 ? (
        <p className="w-in-work__gone">This Project has no Cards yet.</p>
      ) : (
        <ul className="w-pin-chooser">
          {cards.map((card) => (
            <li key={card.id}>
              <button type="button" className="w-link w-in-work__action" data-card={card.cardId} onClick={() => pin(card.cardId)}>
                {card.title}
              </button>
            </li>
          ))}
        </ul>
      )}
      {failed === null ? null : (
        <p className="w-in-work__gone" role="status">
          {failed}
        </p>
      )}
    </div>
  )
}
