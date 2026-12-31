// "Prepare older checks" in the Acceptance view (worfy-guided-acceptance ticket 05): the checks that wait for the owner and have no
// Check recipe, so worfy cannot open them. The person ticks PREPARE_MAX of one Project at most and the Orchestrator of the
// Project is asked, in one message, to write the recipes (src/main/acceptance/sitting.ts, askToPrepare). How much the agent
// will read stands beside the button before it is pressed: it spends Limits.
//
// The checks of an acceptance Ticket come first and are ticked as the window opens. One that was asked about is marked and
// cannot be ticked again until its recipe comes or worfy starts again: main keeps that in its memory.
import { useId, useState } from 'react'
import { itemRows, rowCheckKey, checkKeyOf, countOf, refText, rowOf, toPrepare } from '../../shared/acceptance/sitting'
import { OWNER_CHECK_AUTOPILOT_HINT } from '../../shared/actions/render-template'
import { PREPARE_MAX, type AcceptanceItemRow, type AcceptanceState } from '../../shared/ipc/acceptance'
import { Button } from '../theme/Button'
import { Checkbox } from '../theme/kit/Checkbox'
import { Dialog } from '../theme/kit/Dialog'
import { Select } from '../theme/Select'
import { plainText } from './item-text'
import { useAutopilotRuns } from './useAcceptance'
import { askToPrepare, useSitting } from './useSitting'

const FULL = `${PREPARE_MAX} checks at a time: untick one first`

/** An item with its words: one with other words by now is another thing to prepare. */
const keyOf = (row: AcceptanceItemRow): string => `${checkKeyOf(rowCheckKey(row))}\n${row.item.text}`
const askedText = (at: string): string => (new Date(at).toDateString() === new Date().toDateString() ? 'Asked today' : 'Asked before')

/** The button under the groups of the Sitting; nothing while every check that can be looked at has a recipe. */
export function PrepareChecks({ queue }: { queue: AcceptanceState | null }) {
  const [open, setOpen] = useState(false)
  const count = toPrepare(queue).length
  if (count === 0) {
    // The window went with the last check: it does not come up by itself with the next one.
    if (open) setOpen(false)
    return null
  }
  return (
    <div className="w-prepare-bar" data-testid="prepare-bar">
      <Button onClick={() => setOpen(true)} data-testid="prepare-open">
        Prepare older checks
      </Button>
      <span className="w-acc-muted">{countOf(count, 'check has', 'checks have')} no place worfy can open yet</span>
      {open ? <PrepareWindow queue={queue} onClose={() => setOpen(false)} /> : null}
    </div>
  )
}

function PrepareWindow({ queue, onClose }: { queue: AcceptanceState | null; onClose: () => void }) {
  const titleId = useId()
  const projectId = useId()
  const { state: sitting } = useSitting()
  const [sending, setSending] = useState(false)
  const waiting = toPrepare(queue)
  const projects = [...new Map(waiting.map(({ row }) => [row.ticket.projectId, row.ticket.projectName]))]
  const rows = itemRows(queue)
  const asked = new Map((sitting?.asked ?? []).map((each) => [rowOf(rows, each), each.at]))
  /** Of an acceptance, as many as go in one request. */
  const first = (id: string): ReadonlySet<string> => new Set(waiting.filter(({ row, acceptance }) => acceptance && row.ticket.projectId === id && !asked.has(row)).slice(0, PREPARE_MAX).map(({ row }) => keyOf(row)))
  const [wanted, setWanted] = useState(projects[0]?.[0] ?? '')
  // Every check of the wanted Project may have got its recipe while the window is open.
  const chosen = projects.some(([id]) => id === wanted) ? wanted : (projects[0]?.[0] ?? '')
  const [ticked, setTicked] = useState(() => first(chosen))
  const own = waiting.filter(({ row }) => row.ticket.projectId === chosen)
  const picked = own.map(({ row }) => row).filter((row) => ticked.has(keyOf(row)) && !asked.has(row))
  const autopilot = useAutopilotRuns(chosen)
  const tickets = new Set(picked.map(({ ticket }) => `${ticket.epic}\n${ticket.num}`)).size
  const reason = sending ? 'Asking…' : autopilot ? OWNER_CHECK_AUTOPILOT_HINT : picked.length === 0 ? 'Tick a check first' : null

  const project = (id: string): void => {
    setWanted(id)
    setTicked(first(id))
  }
  const tick = (row: AcceptanceItemRow, on: boolean): void => {
    if (on && picked.length >= PREPARE_MAX) return
    const next = new Set(ticked)
    if (on) next.add(keyOf(row))
    else next.delete(keyOf(row))
    setTicked(next)
  }
  const ask = async (): Promise<void> => {
    setSending(true)
    const taken = await askToPrepare(chosen, picked)
    setSending(false)
    if (taken) onClose()
  }

  const list = (title: string, some: readonly { row: AcceptanceItemRow }[]) =>
    some.length === 0 ? null : (
      <section>
        <h3 className="w-acc-pane__subtitle">{title}</h3>
        <ul className="w-prepare__items">
          {some.map(({ row }) => {
            const at = asked.get(row)
            const on = picked.includes(row)
            const full = !on && picked.length >= PREPARE_MAX
            return (
              <li key={keyOf(row)} data-testid="prepare-item">
                <Checkbox checked={on} disabled={at !== undefined || full} title={at === undefined && full ? FULL : undefined} onCheckedChange={(next) => tick(row, next)}>
                  <span className="w-by-use__ref">{refText(rowCheckKey(row))}</span> {plainText(row.item)}
                </Checkbox>
                {at === undefined ? null : <span className="w-prepare__asked">{askedText(at)}</span>}
              </li>
            )
          })}
        </ul>
      </section>
    )

  return (
    <Dialog open onClose={onClose} labelledBy={titleId} className="w-prepare" data-testid="prepare-window">
      <header className="w-prepare__head">
        <h2 id={titleId} className="w-prepare__title">
          Prepare older checks
        </h2>
        <p className="w-acc-muted">worfy cannot open these checks for you yet. An agent writes for each what to open and where to look. A check that a test proves already does not need you, and the agent closes it.</p>
        {projects.length > 1 ? (
          <div className="w-prepare__project">
            <label htmlFor={projectId}>Project</label>
            <Select id={projectId} value={chosen} options={projects.map(([value, label]) => ({ value, label }))} onChange={project} data-testid="prepare-project" />
          </div>
        ) : (
          <p className="w-prepare__project">Project: {projects[0]?.[1]}</p>
        )}
      </header>
      <div className="w-prepare__body">
        {list('The acceptance of an Epic', own.filter(({ acceptance }) => acceptance))}
        {list('Other checks', own.filter(({ acceptance }) => !acceptance))}
      </div>
      <footer className="w-prepare__foot">
        <div className="w-prepare__cost">
          <p data-testid="prepare-cost">{picked.length === 0 ? 'Tick the checks the agent is to prepare.' : `The agent reads ${countOf(tickets, 'Ticket')}. This spends Limits.`}</p>
          <p className="w-acc-muted">
            {countOf(picked.length, 'check')} ticked, {PREPARE_MAX} at most
          </p>
          {autopilot ? <p className="w-acc-muted">{OWNER_CHECK_AUTOPILOT_HINT}</p> : null}
        </div>
        <Button onClick={onClose} data-testid="prepare-cancel">
          Cancel
        </Button>
        <Button variant="primary" aria-disabled={reason !== null} title={reason ?? 'Send one message to the Orchestrator of this Project'} onClick={() => void ask()} data-testid="prepare-ask">
          Ask the agent
        </Button>
      </footer>
    </Dialog>
  )
}
