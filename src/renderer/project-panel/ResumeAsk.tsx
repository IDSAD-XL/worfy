// The Resume Asks of Needs you (worfy-project-panel ticket 08; the spec's table of Asks, Q44, Q52), each opened in place
// with its own answer, by the channels that already exist:
//
// - A Run a restart cut off: what cut it off and when, Resume and Discard — `autopilot.resume` and `autopilot.discard`,
//   as the Autopilot line of its Epic frame on the Canvas (canvas/actions/AutopilotAction.tsx).
// - A Run that ended in a failure: the reason in words from its journal, «Start again…» (the Start Autopilot window over
//   its Epic, autopilot/start-modal.ts) and Dismiss — `asks.dismissRun`, the hub's record in the Project's data folder,
//   so the Ask does not come back after a restart. A Run a person stopped gives no Ask (src/shared/asks/asks.ts).
// - A Session in `error`: the error and a field whose message goes into that Session (`agent.send`): the next message
//   continues the conversation.
// - A Session a restart cut off: why worfy did not continue it, and Continue — `sessions.start` on its Node, as Continue
//   of the Node on the Canvas (canvas/nodes/SessionNode.tsx): Resume, then the message worfy kept for it.
// - A Ticket left over «unknown side effects»: the calls without a result and «Checked, include» — `autopilot.include`,
//   as the toast of its card does (autopilot/unknown-side-effects.ts); the Ticket goes back to the Run.
// - A Schedule paused after three failed runs: its last error, and Resume, which opens the Schedules view, where it is
//   resumed.
//
// The Ask goes when the hub's next list has it no more; a refusal stays under the buttons in main's words. On a
// read-only screen of a Linked machine every answer is inactive, its tooltip saying why (projects/read-only.ts).
import { useId } from 'react'
import type { Ask } from '../../shared/asks/asks'
import { failureReason } from '../../shared/ipc/channels'
import { sendProblem } from '../../shared/ipc/linked'
import { takeMarks } from '../autopilot/unknown-side-effects'
import { useLayout } from '../canvas/useLayout'
import { invoke } from '../ipc'
import { writeAction } from '../projects/read-only'
import { useReadOnly } from '../projects/useProjects'
import { MASKING_OFF } from '../session/composer/masking-input'
import { AskProblem } from './AskProblem'
import { useAskProblem, useAskSending, useAskWords } from './ask-drafts'
import { sessionNodeOf } from './in-work-sources'
import type { NeedsYouActions } from './needs-you-actions'

/** `14:05`, as the Autopilot line of the Canvas writes the time of a cut-off Run. */
const clock = (at: number): string => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)

/** One answer of an Ask at a time, and the refusal of the last one; `run` answers main's words, or null when it went. */
function useAnswer(projectId: string, ask: Ask): { busy: boolean; problem: string | null; answer: (run: () => Promise<string | null>) => void } {
  const [busy, setBusy] = useAskSending(projectId, ask.id)
  const [problem, setProblem] = useAskProblem(projectId, ask.id)
  const answer = (run: () => Promise<string | null>): void => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    void run().then((refused) => {
      setBusy(false)
      setProblem(refused)
    })
  }
  return { busy, problem, answer }
}

function Problem({ text, asIs = null }: { text: string | null; asIs?: (() => void) | null }) {
  return text === null ? null : <AskProblem problem={text} asIs={asIs} />
}

interface ActionProps {
  label: string
  title: string
  run: () => void
  testId: string
  primary?: boolean
  /** A write: inactive on a read-only screen. */
  write?: boolean
  disabled?: boolean
}

function Action({ label, title, run, testId, primary = false, write = true, disabled = false }: ActionProps) {
  const readOnly = useReadOnly()
  const props = write ? writeAction(readOnly, run, title) : { onClick: run, title }
  return (
    <button type="button" className={`w-link w-needs-you__action${primary ? ' w-needs-you__action--primary' : ''}`} data-testid={testId} disabled={disabled && readOnly === null} {...props}>
      {label}
    </button>
  )
}

/** Resume or Discard of a Run a restart cut off; main's words when it did not continue it. */
async function decideCutOff(projectId: string, how: 'resume' | 'discard'): Promise<string | null> {
  const channel = how === 'resume' ? 'autopilot.resume' : 'autopilot.discard'
  const result = await invoke(channel, { projectId })
  if (!result.ok) return failureReason(channel, result.error)
  // Main did not continue it (a refusal of the checks of a start): the Ask stays, with main's words.
  return result.value.cutOff !== undefined && result.value.message !== null ? `Autopilot did not resume: ${result.value.message}` : null
}

function RunCutOff({ projectId, ask }: { projectId: string; ask: Ask }) {
  const { busy, problem, answer } = useAnswer(projectId, ask)
  return (
    <>
      <p className="w-needs-you__text">
        {ask.text}
        {ask.since === null ? null : ` · ${clock(ask.since)}`}
      </p>
      <div className="w-needs-you__actions">
        <Action label="Resume" title="Continue the Run the restart of worfy cut off, in its own Run history" testId="needs-you-run-resume" primary disabled={busy} run={() => answer(() => decideCutOff(projectId, 'resume'))} />
        <Action label="Discard" title="End the Run the restart of worfy cut off; the next Autopilot of this Epic takes its Tickets in work first" testId="needs-you-run-discard" disabled={busy} run={() => answer(() => decideCutOff(projectId, 'discard'))} />
      </div>
      <Problem text={problem} />
    </>
  )
}

function RunFailed({ projectId, ask, actions }: { projectId: string; ask: Ask; actions: NeedsYouActions }) {
  const { busy, problem, answer } = useAnswer(projectId, ask)
  if (ask.target.kind !== 'run') return null
  const { runId, epic } = ask.target
  const dismiss = async (): Promise<string | null> => {
    const result = await invoke('asks.dismissRun', { projectId, runId })
    return result.ok ? null : `Not dismissed: ${failureReason('asks.dismissRun', result.error)}`
  }
  return (
    <>
      <p className="w-needs-you__text">{ask.text}</p>
      <div className="w-needs-you__actions">
        <Action label="Start again…" title={`Start Autopilot over ${epic} again: the Start Autopilot window opens first`} testId="needs-you-run-start-again" primary run={() => actions.startAgain(epic)} />
        <Action label="Dismiss" title="Take this Ask away; it does not come back after a restart of worfy" testId="needs-you-run-dismiss" disabled={busy} run={() => answer(dismiss)} />
      </div>
      <Problem text={problem} />
    </>
  )
}

function SessionError({ projectId, ask, actions }: { projectId: string; ask: Ask; actions: NeedsYouActions }) {
  const { busy, problem, answer } = useAnswer(projectId, ask)
  const readOnly = useReadOnly()
  const [words, setWords] = useAskWords(projectId, ask.id)
  const field = useId()
  if (ask.target.kind !== 'session') return null
  const { sessionId } = ask.target
  const send = async (asIs = false): Promise<string | null> => {
    const result = await invoke('agent.send', { sessionId, text: words, attachments: [], ...(asIs ? { masking: { override: MASKING_OFF } } : {}) })
    if (!result.ok) return sendProblem(result.error, `The message did not go: ${failureReason('agent.send', result.error)}`)
    setWords('')
    return null
  }
  return (
    <div className="w-needs-you__answer">
      <p className="w-needs-you__reason">
        <span className="w-needs-you__label w-mono">Error:</span> {ask.text}
      </p>
      <label className="w-needs-you__label" htmlFor={field}>
        Continue the conversation
      </label>
      <textarea
        id={field}
        className="w-needs-you__field"
        data-testid="needs-you-session-field"
        rows={3}
        value={words}
        readOnly={readOnly !== null}
        title={readOnly ?? undefined}
        disabled={busy}
        onChange={(event) => setWords(event.target.value)}
      />
      <div className="w-needs-you__actions">
        <Action
          label="Send"
          title="Send this message to the Session: it continues the conversation"
          testId="needs-you-session-send"
          primary
          disabled={busy || words.trim() === ''}
          run={() => {
            if (words.trim() !== '') answer(() => send())
          }}
        />
        <Action label="Open Session" title="Open this Session" testId="needs-you-session-open" write={false} run={() => actions.openSession(sessionId)} />
      </div>
      <Problem text={problem} asIs={busy || words.trim() === '' ? null : () => answer(() => send(true))} />
    </div>
  )
}

function SessionCutOff({ projectId, ask, actions }: { projectId: string; ask: Ask; actions: NeedsYouActions }) {
  const { busy, problem, answer } = useAnswer(projectId, ask)
  const nodes = useLayout(projectId).state?.layout.nodes
  if (ask.target.kind !== 'session') return null
  const { sessionId } = ask.target
  const resume = async (): Promise<string | null> => {
    const result = await invoke('sessions.start', { projectId, nodeId: sessionNodeOf(projectId, nodes, sessionId) })
    return result.ok ? null : `Not continued: ${failureReason('sessions.start', result.error)}`
  }
  return (
    <>
      <p className="w-needs-you__reason">
        <span className="w-needs-you__label w-mono">Not continued by worfy:</span> {ask.text}
      </p>
      <div className="w-needs-you__actions">
        <Action label="Continue" title="Continue the Session where the restart of worfy cut it off" testId="needs-you-session-continue" primary disabled={busy} run={() => answer(resume)} />
        <Action label="Open Session" title="Open this Session" testId="needs-you-session-open" write={false} run={() => actions.openSession(sessionId)} />
      </div>
      <Problem text={problem} />
    </>
  )
}

function SideEffects({ projectId, ask, actions }: { projectId: string; ask: Ask; actions: NeedsYouActions }) {
  const { busy, problem, answer } = useAnswer(projectId, ask)
  if (ask.target.kind !== 'ticket') return null
  const target = ask.target
  const include = async (): Promise<string | null> => {
    const result = await invoke('autopilot.include', { projectId, epic: target.epic, ticket: target.num })
    if (!result.ok) return failureReason('autopilot.include', result.error)
    // The marks of the Canvas's cards follow main's answer, as after the toast's «Checked, include».
    takeMarks(result.value)
    const kept = result.value.unknownSideEffects?.some((each) => each.epic === target.epic && each.ticket === target.num) === true
    return kept ? result.value.message : null
  }
  return (
    <>
      <p className="w-needs-you__text">{ask.text}</p>
      <div className="w-needs-you__actions">
        <Action label="Checked, include" title="You checked what these calls did: the Ticket goes back to the Run, or to the next Run of its Epic" testId="needs-you-include" primary disabled={busy} run={() => answer(include)} />
        <Action label="Open Ticket" title="Open the Ticket's card on the Canvas" testId="needs-you-open-ticket" write={false} run={() => actions.openTicket(target)} />
      </div>
      <Problem text={problem} />
    </>
  )
}

function SchedulePaused({ ask, actions }: { ask: Ask; actions: NeedsYouActions }) {
  const { target } = ask
  return (
    <>
      <p className="w-needs-you__reason">
        <span className="w-needs-you__label w-mono">Last error:</span> {ask.text}
      </p>
      <div className="w-needs-you__actions">
        <Action label="Resume" title="Open the Schedules view, where this Schedule is resumed" testId="needs-you-schedule-resume" primary write={false} run={() => actions.openSchedules(target.kind === 'view' ? target.scheduleId : undefined)} />
      </div>
    </>
  )
}

/** The body of an open Resume Ask (RESUME_KINDS of needs-you.ts); null for any other kind. */
export function ResumeAsk({ projectId, ask, actions }: { projectId: string; ask: Ask; actions: NeedsYouActions }) {
  switch (ask.kind) {
    case 'run-cut-off':
      return <RunCutOff projectId={projectId} ask={ask} />
    case 'run-failed':
      return <RunFailed projectId={projectId} ask={ask} actions={actions} />
    case 'session-error':
      return <SessionError projectId={projectId} ask={ask} actions={actions} />
    case 'session-cut-off':
      return <SessionCutOff projectId={projectId} ask={ask} actions={actions} />
    case 'side-effects':
      return <SideEffects projectId={projectId} ask={ask} actions={actions} />
    case 'schedule-paused':
      return <SchedulePaused ask={ask} actions={actions} />
    default:
      return null
  }
}
