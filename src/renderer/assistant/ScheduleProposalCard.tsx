// The cards of Schedules the Assistant proposes (worfy-schedules ticket 09; the spec's section «Assistant»; owner's
// decisions Q3, Q7 and Q9 of the grilling), in its chat and among its proposals:
//
// - A new Schedule: the fields of the editor (ScheduleFormFields), filled in by the Assistant and checked by main, which
//   the person may change on the card; «Next runs:» are the dates main counts (`schedules.nextRuns`), never the
//   Assistant's or the window's. Accept makes the Schedule (`schedules.create`, `from: chat` with the proposal), Edit…
//   opens the editor of the Schedules view with what is filled in on the card, a wrong field too (worfy-polish ticket
//   397), Dismiss drops the proposal.
// - A change «before → after»: each field as the Schedule has it now and as it would be, read from the Schedules the
//   window sees; a change of the prompt, the Project, the Vendor or the model says it needs a new Accept, and until then
//   the Schedule runs as it was. Accept saves or accepts it, pauses or resumes; a card of deletion has Delete, which asks
//   the question of the Schedules view (DeleteDialog). A change of the rule shows main's next three dates of the new rule.
// - An Accept that cannot go is inactive and says why right above the buttons (worfy-polish ticket 341): the check of the
//   editor and of the Assistant's tools, scheduleRefusal (src/shared/schedules/acceptance.ts).
// - A card whose Accept gives consent names the repositories a run works in, when the Project is over several
//   (worfy-polish ticket 343), and says when its prompt calls a skill of the Project a run on Codex does not have (369).
//   On Codex it says that a run calls MCP tools without asking (430).
// - A card never gives consent to what it does not show (review round 1): for a Schedule in Needs Accept, whose file may
//   hold a prompt or a model nobody accepted, Accept only saves the changed fields (`schedules.update`), and the card
//   sends the person to Review and Accept in the Schedules view.
//
// Only these clicks change a Schedule, through the channels of the Schedules view; after one the proposal is done and
// goes. Nothing here is sent to the Assistant.
import { useEffect, useId, useMemo, useState, type ReactElement } from 'react'
import { changedFields, consentChanges, fieldsAfter, needsAcceptLine, scheduleChangeRows, type ScheduleChangeProposal, type ScheduleProposal } from '../../shared/assistant/schedule-proposal'
import { scheduleRefusal } from '../../shared/schedules/acceptance'
import type { ScheduleFields } from '../../shared/schedules/schedule'
import type { WindowProposal } from '../../shared/assistant/window'
import { invoke } from '../ipc'
import { useProjects } from '../projects/useProjects'
import { DeleteDialog } from '../schedules/ScheduleCard'
import { CodexSkills, CodexTools, RunsIn, ScheduleFormFields, WhyInactive } from '../schedules/ScheduleEditor'
import { editScheduleDraft, READING_PROJECTS, useNextRuns, useReadingPlace, useScheduleForm, useSchedulePlace } from '../schedules/schedule-form'
import { readSchedules, reasonOf, useSchedules } from '../schedules/useSchedules'
import { dateWords } from '../schedules/words'
import { Icon, Spark } from './icons'
import { dismissProposal, keepFilled, useAssistant } from './useAssistant'

/** Where a Schedule runs, as the Schedules view says it. */
export const RUNS_ONLY_HERE = 'Runs only on this machine while worfy is open and the machine is awake.'

/** A change card of a Schedule in Needs Accept: its Accept saves, and consent is given in the Schedules view. */
export const REVIEW_IN_SCHEDULES = 'This schedule needs Review and Accept in the Schedules view: Accept here only saves this change.'

const machineZone = (timeZone: string | null): string => timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone

function Head({ proposal, hint }: { proposal: Pick<WindowProposal, 'title' | 'why'>; hint: string }): ReactElement {
  return (
    <>
      <div className="w-asst-change__head">
        <Spark />
        <span className="w-asst-change__title">{proposal.title}</span>
        <span className="w-asst-change__hint">{hint}</span>
      </div>
      {proposal.why === '' ? null : <div className="w-asst-change__why">{proposal.why}</div>}
    </>
  )
}

function Refused({ text }: { text: string | null }): ReactElement | null {
  return text === null ? null : (
    <p className="w-sch-error w-asst-schedule__refused" role="alert">
      {text}
    </p>
  )
}

/** What a card of a new Schedule that is no proposal does with its clicks and its filled in fields (ChangeCards.tsx, worfy-polish ticket 557). */
export interface ScheduleCardClicks {
  /** Accept with the fields on the card; answers why it did not go, null when it did. */
  accept(fields: ScheduleFields): Promise<string | null>
  dismiss(): void
  filled: ReturnType<typeof useAssistant.getState>['filled'][string] | undefined
  keepFilled: typeof keepFilled
  /** Stands above the buttons, inside the card. */
  correct: ReactElement
}

/** The card of a new Schedule: the fields of the editor, Accept, Edit… and Dismiss. With `clicks`, no proposal stands behind it, and Edit… is not there. */
export function NewScheduleCard({ proposal, fields, clicks }: { proposal: Pick<WindowProposal, 'id' | 'title' | 'why'>; fields: ScheduleFields; clicks?: ScheduleCardClicks }): ReactElement {
  const { timeZone } = useSchedules()
  const zone = machineZone(timeZone)
  // The fields as the Assistant left them when the card first drew: the person's changes are the card's from then on, and
  // the next card of the same proposal, on the other tab, opens with them.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const draft = useMemo(() => ({ fields, proposalId: proposal.id, filled: clicks === undefined ? useAssistant.getState().filled[proposal.id] : clicks.filled }), [proposal.id])
  const state = useScheduleForm({ draft, timeZone: zone })
  const { form, ruleTouched } = state
  const keep = clicks?.keepFilled ?? keepFilled
  useEffect(() => {
    keep(proposal.id, { form, ruleTouched })
  }, [keep, proposal.id, form, ruleTouched])
  const [pending, setPending] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const whyId = useId()
  const ready = state.complete && !pending

  const accept = async (): Promise<void> => {
    if (!ready || state.fields === null) return
    setPending(true)
    setRefused(null)
    if (clicks !== undefined) {
      setRefused(await clicks.accept(state.fields))
      setPending(false)
      return
    }
    const result = await invoke('schedules.create', { fields: state.fields, from: { kind: 'chat', proposalId: proposal.id } })
    setPending(false)
    if (!result.ok) {
      setRefused(reasonOf('schedules.create', result.error))
      return
    }
    await readSchedules()
    await dismissProposal(proposal.id)
  }

  const edit = (): void => editScheduleDraft({ ...draft, filled: { form, ruleTouched }, onAccepted: () => void dismissProposal(proposal.id) })

  return (
    <article className="w-asst-change w-asst-schedule" data-testid="assistant-schedule" data-proposal-id={proposal.id} aria-label={proposal.title}>
      <Head proposal={proposal} hint="new schedule" />
      <div className="w-asst-schedule__fields">
        <ScheduleFormFields state={state} timeZone={zone} />
        <p className="w-sch-muted">{RUNS_ONLY_HERE}</p>
      </div>
      <Refused text={refused} />
      <WhyInactive id={whyId} text={state.refusal} className="w-asst-schedule__why-inactive" />
      {clicks?.correct}
      <div className="w-asst-change__foot">
        <span className="w-asst-change__note">Nothing is scheduled until you press Accept.</span>
        <button type="button" className="w-asst-button w-asst-button--ghost" onClick={() => (clicks === undefined ? void dismissProposal(proposal.id) : clicks.dismiss())}>
          Dismiss
        </button>
        {clicks === undefined ? (
          <button type="button" className="w-asst-button" onClick={edit}>
            Edit…
          </button>
        ) : null}
        <button type="button" className="w-asst-button w-asst-button--assistant" aria-disabled={!ready} aria-describedby={state.refusal === null ? undefined : whyId} onClick={() => void accept()}>
          <Icon name="check" />
          Accept
        </button>
      </div>
    </article>
  )
}

/** The card «before → after» of a change of a Schedule: its rows, the line of a new Accept, Accept or Delete. */
function ScheduleChangeCard({ proposal, change }: { proposal: WindowProposal; change: ScheduleChangeProposal }): ReactElement {
  const { schedules, timeZone } = useSchedules()
  const projects = useProjects()
  const [pending, setPending] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const schedule = schedules?.find((each) => each.id === change.scheduleId)
  const fields = change.fields ?? {}
  const projectName = (id: string): string => projects?.projects.find((project) => project.id === id)?.name ?? id
  const rows = schedule === undefined ? [] : scheduleChangeRows(schedule, change, projectName)
  // A Schedule in Needs Accept waits for Review and Accept of all four consent fields, which this card does not show:
  // its Accept only saves the change, and the card names no consent of its own.
  const waiting = schedule?.state === 'Needs Accept' && change.action === 'edit'
  const consent = schedule === undefined || change.action !== 'edit' || waiting ? [] : consentChanges(schedule, fields)
  const line = needsAcceptLine(consent)
  const newRule = change.action === 'edit' && schedule !== undefined ? (fields.rule ?? null) : null
  // Accept gives consent, or saves another rule: then the check asks for the dates of the rule it leaves.
  const after = schedule !== undefined && (consent.length > 0 || newRule !== null) ? fieldsAfter(schedule, fields) : null
  const next = useNextRuns(after?.rule ?? null)
  const accepts = consent.length > 0
  const project = accepts ? projects?.projects.find(({ id }) => id === after?.projectId) : undefined
  const place = useSchedulePlace(project)
  const reading = useReadingPlace(project !== undefined && place === null)
  const refusal =
    after === null
      ? null
      : accepts && projects === undefined
        ? READING_PROJECTS
        : (scheduleRefusal({ ...after, next }, project === undefined ? undefined : { place }, { accepts, ruleChanged: newRule !== null }) ?? reading)
  const whyId = useId()
  const ready = !pending && refusal === null && (after === null || next !== null) && (!accepts || place !== null)

  const accept = async (): Promise<void> => {
    if (schedule === undefined || !ready) return
    setPending(true)
    setRefused(null)
    const { id } = schedule
    const [channel, result] =
      change.action === 'pause'
        ? (['schedules.pause', await invoke('schedules.pause', { id })] as const)
        : change.action === 'resume'
          ? (['schedules.resume', await invoke('schedules.resume', { id })] as const)
          : consent.length > 0
            ? (['schedules.accept', await invoke('schedules.accept', { id, fields: fieldsAfter(schedule, fields), from: { kind: 'chat', proposalId: proposal.id } })] as const)
            : (['schedules.update', await invoke('schedules.update', { id, fields: changedFields(schedule, fields) })] as const)
    setPending(false)
    if (!result.ok) {
      setRefused(reasonOf(channel, result.error))
      return
    }
    await readSchedules()
    await dismissProposal(proposal.id)
  }

  const removing = change.action === 'delete'
  return (
    <article className="w-asst-change w-asst-schedule" data-testid="assistant-schedule-change" data-proposal-id={proposal.id} aria-label={proposal.title}>
      <Head proposal={proposal} hint={schedule === undefined ? 'schedule' : `${schedule.name} · before → after`} />
      {schedules !== null && schedule === undefined ? <div className="w-asst-change__why">This schedule is no longer there.</div> : null}
      {rows.map((row, index) => (
        // Rows never move within a card: the place keeps the key apart.
        <div key={`${index}:${row.label}`} className="w-asst-change__row w-asst-schedule__row">
          <span className="w-asst-change__label">{row.label}</span>
          <span className="w-asst-change__before">{row.before}</span>
          <span className="w-asst-change__after">{row.after}</span>
        </div>
      ))}
      {newRule !== null ? (
        <div className="w-sch-editor__next" data-testid="schedule-next-runs">
          <span className="w-sch-field__label">Next runs:</span>
          {next?.ok === true ? (
            next.dates.length === 0 ? (
              <span className="w-sch-muted">No dates left</span>
            ) : (
              <ul className="w-sch-editor__dates">
                {next.dates.map((date) => (
                  <li key={date} data-testid="schedule-next-run">
                    {dateWords(date, { rule: newRule.timeZone, machine: machineZone(timeZone) })}
                  </li>
                ))}
              </ul>
            )
          ) : null}
        </div>
      ) : null}
      <RunsIn place={place} className="w-asst-schedule__runs-in" />
      {accepts && after !== null ? <CodexTools of={after} className="w-asst-schedule__runs-in" /> : null}
      {after !== null ? <CodexSkills of={after} place={place} className="w-asst-schedule__accept-line" /> : null}
      {waiting ? (
        <p className="w-sch-editor__accept-line w-asst-schedule__accept-line" data-testid="schedule-review-and-accept">
          {REVIEW_IN_SCHEDULES}
        </p>
      ) : null}
      {line !== null ? (
        <p className="w-sch-editor__accept-line w-asst-schedule__accept-line" data-testid="schedule-needs-accept">
          {line}
        </p>
      ) : null}
      <Refused text={refused} />
      <WhyInactive id={whyId} text={refusal} className="w-asst-schedule__why-inactive" />
      <div className="w-asst-change__foot">
        <span className="w-asst-change__note">{removing ? 'Nothing is deleted until you press Delete.' : 'Nothing changes until you press Accept.'}</span>
        <button type="button" className="w-asst-button w-asst-button--ghost" onClick={() => void dismissProposal(proposal.id)}>
          Not now
        </button>
        {schedule === undefined ? null : removing ? (
          <button type="button" className="w-asst-button" onClick={() => setDeleting(true)}>
            Delete
          </button>
        ) : (
          <button type="button" className="w-asst-button w-asst-button--assistant" aria-disabled={!ready} aria-describedby={refusal === null ? undefined : whyId} onClick={() => void accept()}>
            <Icon name="check" />
            Accept
          </button>
        )}
      </div>
      {deleting && schedule !== undefined ? <DeleteDialog schedule={schedule} onDelete={() => undefined} onClose={() => setDeleting(false)} onDeleted={() => void dismissProposal(proposal.id)} /> : null}
    </article>
  )
}

/** The card of a proposal about a Schedule. */
export function ScheduleProposalCard({ proposal, schedule }: { proposal: WindowProposal; schedule: ScheduleProposal }): ReactElement {
  return schedule.kind === 'new' ? <NewScheduleCard proposal={proposal} fields={schedule.fields} /> : <ScheduleChangeCard proposal={proposal} change={schedule} />
}
