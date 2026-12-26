// The detail panel of the Run history screen (worfy-flight-recorder ticket 19; decision 05, p. 3, the prototype
// Card card-57714d55): the bottom of the screen, about the span selected on the timeline or in the summary.
//
// - Overview: kind, start, end, duration, self time, outcome, attempt, reason, the path in the tree; for a Ticket,
//   under them its row of Stages with arcs (StageRow.tsx, worfy-ticket-path ticket 02), from its Stage spans.
// - Links: the PR and the commit open in the system's browser (`shell.openExternal`) at the page of the
//   Project's repository main found (RunView.repoUrl; without one they stay text); the transcript opens where
//   worfy already shows it — an agent's in the Subagent's view, the Orchestrator's in the Session view, both
//   read-only from the file; a Ticket selects its row. An Orchestrator turn or an agent also opens «Open in Sequence»:
//   the Orchestrator's Session in its Sequence view, on the turn at the span's start, brought into view at the section
//   that holds it, with «Back» to Run history (worfy-agent-turn ticket 08).
// - Source: where the start and the end come from, and what limits the source: a lost source, its note
//   (a gate run from the green cache), GitHub that did not answer — with «Retry».
//
// «Retry» (`runs.retry`, ticket 17) reads gh at once; its answer is the new timeline, which replaces the one on
// screen, so «GitHub did not answer» goes once gh answers.
//
// Under the panel, whatever is selected, the block «Auto-approval» of the Run (worfy-auto-approve ticket 08): the
// counters of its decisions by mode (`would-*` for Shadow, only `allow` for All), with Shadow «Shadow: N decisions so far» over every
// Run of the Project, and the list — time, outcome, rule, tool, targets, the command as the Journal masked it.
// No block for a Run without a decision.
//
// Then the block «Guard» (worfy-harness-guarantees ticket 10): «Guard · N refused» and a row per refusal of the guard
// hook in the Run, by its time — the time, who (the Subagent, or the Orchestrator for the Session's own call), the rule in
// words, the tool and the command as the Journal masked it. No block for a Run without a refusal.
import { useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { ALL_COUNTERS, autoApprovalCounts, ON_COUNTERS, SHADOW_COUNTERS, type AutoApprovalLineMode } from '../../shared/autopilot/auto-approval-summary'
import { guardCountText, guardRuleText } from '../../shared/autopilot/guard-deny'
import { type FactSource, type Span } from '../../shared/flight-recorder/spans'
import { selfTime } from '../../shared/flight-recorder/summary'
import { stageRowOfTicket } from '../../shared/flight-recorder/ticket-path'
import type { RunView } from '../../shared/ipc/runs'
import { sessionNodeId } from '../claude-home/session-nodes'
import { invoke } from '../ipc'
import { openSession, openSessionTurn } from '../session/navigation'
import { Tab, TabList, TabPanel, Tabs } from '../theme/kit/Tabs'
import { firstWaveOf, formatDuration, formatLocal, revealSpan, selectSpan, useRunHistory } from './store'
import { displayName, lostWord, reasonText, spanDuration, tokenOf } from './span-words'
import { StageRowView } from './StageRow'

const two = (value: number): string => String(value).padStart(2, '0')
/** A moment to the second in local time: `01:29:32`. */
function clock(ms: number): string {
  const date = new Date(ms)
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}
const moment = (ms: number): string => `${formatLocal(ms)} · ${clock(ms)}`

const KIND_WORDS: Record<string, string> = {
  run: 'Run',
  wave: 'Wave',
  ticket: 'Ticket',
  stage: 'Stage',
  ci: 'CI run',
  gate: 'Gate run',
  script: 'Step',
  wait: 'Wait',
  'orchestrator-turn': 'Orchestrator turn',
}

/** The kind as Overview writes it: an agent with its subkind, a Stage with the Stages it covers, a Wait with its cause. */
function kindWords(span: Span): string {
  if (span.kind === 'agent') return span.subkind === 'other' || span.subkind === null ? 'Agent' : `Agent (${span.subkind})`
  if (span.kind === 'stage') return `Stage (${span.name})`
  if (span.kind === 'wait') return `Wait (${span.waitCause ?? span.name})`
  return KIND_WORDS[span.kind] ?? span.kind
}

const SOURCE_WORDS: Record<FactSource, string> = {
  journal: 'the Autopilot Journal',
  transcript: 'a transcript',
  github: 'GitHub',
  'gate-log': 'a gate log',
  'marks-file': 'the marks file of the Harness',
  git: 'git',
}

/** The rows from the Run down to the span, as the tree draws them: a Ticket under the Wave it started in. */
function pathOf(span: Span, spans: readonly Span[], epics: readonly string[] | undefined): string[] {
  const byId = new Map(spans.map((each) => [each.id, each]))
  const names: string[] = []
  let at: Span | undefined = span
  while (at !== undefined) {
    names.unshift(displayName(at, epics))
    if (at.kind === 'ticket') {
      const wave = firstWaveOf(at, spans)
      if (wave !== undefined) names.unshift(displayName(wave, epics))
    }
    at = at.parent === null ? undefined : byId.get(at.parent)
  }
  return names
}

/**
 * «Retry» of each Run, shared by every button of the screen (the notice, the Source tab): one gh read of a
 * Run at a time, whichever button was pressed, and the last failure of the call per Run. Keyed by
 * `<projectId>\n<run>`, so a «Retry» still in flight for another Run neither disables nor fails this one.
 */
interface RetryState {
  running: ReadonlySet<string>
  errors: Readonly<Record<string, string>>
}

const useGithubRetry = create<RetryState>(() => ({ running: new Set(), errors: {} }))

const retryKey = (view: Pick<RunView, 'projectId' | 'run'>): string => `${view.projectId}\n${view.run}`

/**
 * Reads gh for the Run at once, unless a «Retry» of it is in flight; the answer replaces the timeline on
 * screen if the screen still shows that Run. A failed call is kept as the Run's error until its next «Retry».
 */
async function retryGithub(projectId: string, run: string): Promise<void> {
  const key = retryKey({ projectId, run })
  if (useGithubRetry.getState().running.has(key)) return
  useGithubRetry.setState((state) => {
    const errors = { ...state.errors }
    delete errors[key]
    return { running: new Set([...state.running, key]), errors }
  })
  let error: string | null = null
  try {
    const result = await invoke('runs.retry', { projectId, run })
    if (!result.ok) error = result.error
    else {
      const shown = useRunHistory.getState()
      if (shown.projectId === projectId && shown.run === run) useRunHistory.setState({ view: result.value })
    }
  } catch (reason) {
    error = String(reason)
  }
  useGithubRetry.setState((state) => {
    const running = new Set(state.running)
    running.delete(key)
    return { running, errors: error === null ? state.errors : { ...state.errors, [key]: error } }
  })
}

/** «Retry» next to «GitHub did not answer»; `withError` — the button that says when the call failed (the notice's). */
export function RetryButton({ view, withError = false }: { view: RunView; withError?: boolean }) {
  const key = retryKey(view)
  const running = useGithubRetry((state) => state.running.has(key))
  const error = useGithubRetry((state) => state.errors[key])
  return (
    <>
      <button type="button" className="w-fr-button" data-testid="run-history-retry-github" disabled={running} onClick={() => void retryGithub(view.projectId, view.run)}>
        {running ? 'Retrying…' : 'Retry'}
      </button>
      {withError && error !== undefined ? (
        <span className="w-fr-problem-text" data-testid="run-history-retry-error">
          {' '}
          Retry failed: {error}
        </span>
      ) : null}
    </>
  )
}

/** The line over the timeline while gh gives no answer for the Run. */
export function GithubNotice({ view }: { view: RunView }) {
  if (view.github.state !== 'no-answer') return null
  return (
    <div className="w-fr-notice w-fr-notice--github" role="status" data-testid="run-history-github">
      <span>
        GitHub did not answer: {view.github.reason}. The PR and CI bars are drawn from the local sources.
      </span>{' '}
      <RetryButton view={view} withError />
    </div>
  )
}

/** Opens a page of the repository in the system's browser; text only when main found no page. */
function RepoLink({ base, path, children, onError }: { base: string | null; path: string; children: ReactNode; onError: (error: string | null) => void }) {
  if (base === null)
    return (
      <span className="w-fr-link-off" title="No page of the repository: remote origin of the Project is not a repository on a GitHub host">
        {children}
      </span>
    )
  const url = `${base}/${path}`
  return (
    <button
      type="button"
      className="w-link w-fr-link"
      title={url}
      onClick={() => {
        onError(null)
        void invoke('shell.openExternal', { url }).then((result) => {
          if (!result.ok) onError(`The page could not be opened: ${result.error}`)
        })
      }}
    >
      {children}
    </button>
  )
}

type DetailTab = 'overview' | 'links' | 'source'
const TABS: readonly [DetailTab, string][] = [
  ['overview', 'Overview'],
  ['links', 'Links'],
  ['source', 'Source'],
]

function Field({ name, id, children }: { name: string; id: string; children: ReactNode }) {
  return (
    <tr data-testid={`run-history-detail-${id}`}>
      <th scope="row">{name}</th>
      <td>{children}</td>
    </tr>
  )
}

function Overview({ span, view }: { span: Span; view: RunView }) {
  const { spans, live } = view.timeline
  const cause = span.retryOf === null ? undefined : spans.find((each) => each.id === span.retryOf)
  const parts = span.segments.length
  let end: ReactNode
  if (span.end === null) end = live ? 'not finished: the span goes on' : 'not finished'
  else if (span.outcome === 'cut-off') end = `${moment(span.end)} — cut off: the last event about it`
  else end = moment(span.end)
  const blocks = span.kind === 'ticket' ? view.timeline.blocks.filter((block) => block.ticket === span.links.ticket) : []
  return (
    <table className="w-fr-detail__table">
      <tbody>
        <Field name="Kind" id="kind">
          {kindWords(span)}
        </Field>
        <Field name="Start" id="start">
          {moment(span.start)}
        </Field>
        <Field name="End" id="end">
          {end}
        </Field>
        <Field name="Duration" id="duration">
          {formatDuration(spanDuration(span))}
          {parts > 1 ? ` in ${parts} parts` : ''}
        </Field>
        <Field name="Self time" id="self-time">
          {formatDuration(selfTime(span, view.timeline))} <span className="w-fr-muted">(the duration minus the spans inside it)</span>
        </Field>
        <Field name="Outcome" id="outcome">
          {span.outcome ?? (live && span.end === null ? 'running' : '—')}
        </Field>
        <Field name="Attempt" id="attempt">
          {span.attempt === 1 ? '1' : `#${span.attempt}`}
          {cause !== undefined ? (
            <>
              {' — retry of '}
              <button type="button" className="w-link w-fr-link" onClick={() => revealSpan(cause.id)}>
                {displayName(cause, view.epics)}
                {cause.attempt > 1 ? ` #${cause.attempt}` : ''}
              </button>
              {cause.outcome !== null ? ` (${cause.outcome})` : ''}
            </>
          ) : null}
        </Field>
        <Field name="Reason" id="reason">
          {reasonText(span) ?? '—'}
        </Field>
        <Field name="Path" id="path">
          {pathOf(span, spans, view.epics).join(' › ')}
        </Field>
        {span.note !== null ? (
          <Field name="Note" id="note">
            {span.note}
          </Field>
        ) : null}
        {blocks.map((block, index) => (
          <Field key={index} name="Block" id="block">
            {`${clock(block.at)} — ${block.reason}${block.waits === null ? '' : ` · Waits: ${block.waits}`}${block.cleared ? ` · cleared at ${clock(block.until)}` : ''}`}
          </Field>
        ))}
      </tbody>
    </table>
  )
}

/** The Overview of a span; a Ticket's has its row of Stages with arcs under the fields (worfy-ticket-path ticket 02). */
function OverviewTab({ span, view }: { span: Span; view: RunView }) {
  return (
    <>
      <Overview span={span} view={view} />
      {span.kind === 'ticket' ? <StageRowView row={stageRowOfTicket(span, view.timeline.spans)} label={`Stages of ${displayName(span, view.epics)}`} live={span.end === null} /> : null}
    </>
  )
}

/** Where the transcript of a span opens: an agent in its Subagent's view, a turn or a Wave in the Orchestrator's Session. */
function transcriptOf(span: Span): { sessionId: string; agentId?: string; label: string } | null {
  const { session, agent } = span.links
  if (session === undefined) return null
  if (span.kind === 'agent') return agent === undefined ? null : { sessionId: session, agentId: agent, label: `The transcript of ${span.name}` }
  return { sessionId: session, label: "The Orchestrator's transcript" }
}

function Links({ span, view, onError }: { span: Span; view: RunView; onError: (error: string | null) => void }) {
  const { links } = span
  const transcript = transcriptOf(span)
  const tickets = links.tickets ?? (links.ticket === undefined ? [] : [links.ticket])
  const ticketSpan = (ticket: string) => view.timeline.spans.find((each) => each.kind === 'ticket' && each.links.ticket === ticket)
  const rows: [string, string, ReactNode][] = []
  if (links.pr !== undefined)
    rows.push([
      'PR',
      'pr',
      <RepoLink base={view.repoUrl} path={`pull/${links.pr}`} onError={onError}>
        PR #{links.pr}
      </RepoLink>,
    ])
  if (links.sha !== undefined)
    rows.push([
      'Commit',
      'commit',
      <RepoLink base={view.repoUrl} path={`commit/${links.sha}`} onError={onError}>
        <code>{links.sha.slice(0, 8)}</code>
      </RepoLink>,
    ])
  if (transcript !== null)
    rows.push([
      'Transcript',
      'transcript',
      <button
        type="button"
        className="w-link w-fr-link"
        onClick={() => openSession({ nodeId: sessionNodeId(transcript.sessionId), projectId: view.projectId, external: transcript.agentId === undefined ? { sessionId: transcript.sessionId } : { sessionId: transcript.sessionId, agentId: transcript.agentId } })}
      >
        {transcript.label}
      </button>,
    ])
  // An Orchestrator turn or an agent: the Session's Sequence view on the turn at its start (worfy-agent-turn ticket 08).
  if ((span.kind === 'orchestrator-turn' || span.kind === 'agent') && links.session !== undefined) {
    const session = links.session
    rows.push([
      'Sequence',
      'sequence',
      <button type="button" className="w-link w-fr-link" title="The turn in the Sequence view of the Orchestrator’s Session, at this moment" onClick={() => openSessionTurn({ nodeId: sessionNodeId(session), projectId: view.projectId, external: { sessionId: session } }, span.start, 'Run history')}>
        Open in Sequence
      </button>,
    ])
  }
  if (tickets.length > 0)
    rows.push([
      tickets.length === 1 ? 'Ticket' : 'Tickets',
      'tickets',
      tickets.map((ticket, index) => {
        const target = ticketSpan(ticket)
        return (
          <span key={ticket}>
            {index > 0 ? ', ' : ''}
            {target === undefined || target.id === span.id ? (
              ticket
            ) : (
              <button type="button" className="w-link w-fr-link" onClick={() => revealSpan(target.id)}>
                {ticket}
              </button>
            )}
          </span>
        )
      }),
    ])
  if (links.verdict !== undefined) rows.push(['Verdict', 'verdict', links.verdict])
  if (links.agent !== undefined) rows.push(['Agent id', 'agent', <code>{links.agent}</code>])
  if (links.session !== undefined) rows.push(['Session id', 'session', <code>{links.session}</code>])
  if (rows.length === 0) return <p className="w-fr-muted">No links on this span.</p>
  return (
    <table className="w-fr-detail__table">
      <tbody>
        {rows.map(([name, id, value]) => (
          <Field key={id} name={name} id={id}>
            {value}
          </Field>
        ))}
      </tbody>
    </table>
  )
}

function Source({ span, view }: { span: Span; view: RunView }) {
  const lost = lostWord(span)
  const github = view.github.state === 'no-answer' && (span.lost === 'github-no-answer' || span.startSource === 'github' || span.endSource === 'github')
  let end: string
  if (span.endSource !== null) end = SOURCE_WORDS[span.endSource]
  else if (span.end === null) end = view.timeline.live ? 'none yet: the span goes on' : 'none'
  else if (span.outcome === 'cut-off') end = 'none: cut off at the last event about it in any source'
  else end = '—'
  return (
    <table className="w-fr-detail__table">
      <tbody>
        <Field name="Start from" id="start-source">
          {span.startSource === null ? (lost === null ? '—' : 'none: the source is gone') : SOURCE_WORDS[span.startSource]}
        </Field>
        <Field name="End from" id="end-source">
          {end}
        </Field>
        {lost !== null ? (
          <Field name="Lost source" id="lost">
            {lost}
            {span.lost === 'github-no-answer' && view.github.state === 'no-answer' ? (
              <>
                {' '}
                <RetryButton view={view} />
              </>
            ) : null}
          </Field>
        ) : null}
        {github && span.lost !== 'github-no-answer' ? (
          <Field name="GitHub" id="github">
            did not answer this time <RetryButton view={view} />
          </Field>
        ) : null}
        {span.note !== null ? (
          <Field name="Source note" id="source-note">
            {span.note}
          </Field>
        ) : null}
      </tbody>
    </table>
  )
}

/** The name of each mode and its counters, in the order the chat names them. */
const COUNTERS: Record<AutoApprovalLineMode, { label: string; names: readonly string[] }> = {
  on: { label: 'On', names: ON_COUNTERS },
  all: { label: 'All', names: ALL_COUNTERS },
  shadow: { label: 'Shadow', names: SHADOW_COUNTERS },
}

/** «allow 3 · deny 1 · park 0 · hard-deny 0»: one mode's counters. */
function Counters({ mode, counts }: { mode: AutoApprovalLineMode; counts: Readonly<Record<string, number>> }) {
  const { label, names } = COUNTERS[mode]
  return (
    <span data-testid={`run-history-auto-approval-${mode}`}>
      {label}:{' '}
      {names.map((name, index) => (
        <span key={name}>
          {index > 0 ? ' · ' : ''}
          {name} <b>{counts[name] ?? 0}</b>
        </span>
      ))}
    </span>
  )
}

/** The block «Auto-approval» of the Run; nothing for a Run without a decision. */
export function AutoApprovalBlock({ view }: { view: RunView }) {
  const approval = view.autoApproval
  if (approval === undefined) return null
  // What was allowed at All comes apart from the rest (runAutoApprovalSchema); the list is one, by time.
  const decisions = approval.all === undefined ? approval.decisions : [...approval.decisions, ...approval.all].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  if (decisions.length === 0) return null
  const { on, shadow, all } = autoApprovalCounts(decisions)
  return (
    <section className="w-fr-approval" data-testid="run-history-auto-approval" aria-label="Auto-approval">
      <div className="w-fr-approval__head">
        <b>Auto-approval</b>
        {on !== null ? <Counters mode="on" counts={on} /> : null}
        {all !== undefined ? <Counters mode="all" counts={all} /> : null}
        {shadow !== null ? <Counters mode="shadow" counts={shadow} /> : null}
        {approval.shadowSoFar !== null ? (
          <span className="w-fr-muted" data-testid="run-history-auto-approval-so-far" title="Every Run of the Project so far: switch to On once the would-allow list looks right">
            Shadow: {approval.shadowSoFar} decisions so far
          </span>
        ) : null}
      </div>
      <table className="w-fr-approval__table">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Outcome</th>
            <th scope="col">Rule</th>
            <th scope="col">Tool</th>
            <th scope="col">Targets</th>
            <th scope="col">Command</th>
          </tr>
        </thead>
        <tbody>
          {decisions.map((decision, index) => (
            <tr key={index} data-testid="run-history-auto-approval-decision">
              <td>{clock(Date.parse(decision.at))}</td>
              <td>{decision.outcome}</td>
              <td>
                <code>{decision.rule}</code>
              </td>
              <td>
                {decision.tool}
                {decision.agent === undefined ? null : <span className="w-fr-muted"> ({decision.agent})</span>}
              </td>
              <td>{decision.targets.length === 0 ? '—' : decision.targets.join(', ')}</td>
              <td>{decision.command === undefined ? '—' : <code>{decision.command}</code>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

/** The block «Guard» of the Run; nothing for a Run without a refusal. */
export function GuardBlock({ view }: { view: RunView }) {
  const refusals = view.guard ?? []
  if (refusals.length === 0) return null
  return (
    <section className="w-fr-approval" data-testid="run-history-guard" aria-label="Guard">
      <div className="w-fr-approval__head">
        <b data-testid="run-history-guard-count">{guardCountText(refusals.length)}</b>
        <span className="w-fr-muted">Calls the Harness's guard refused: the agent was told why and what to do instead</span>
      </div>
      <table className="w-fr-approval__table">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Who</th>
            <th scope="col">Rule</th>
            <th scope="col">Command</th>
          </tr>
        </thead>
        <tbody>
          {refusals.map((refusal, index) => (
            <tr key={index} data-testid="run-history-guard-refusal">
              <td>{clock(Date.parse(refusal.at))}</td>
              <td>
                {refusal.agent ?? 'Orchestrator'}
                {refusal.ticket === undefined ? null : <span className="w-fr-muted"> ({refusal.ticket})</span>}
              </td>
              <td title={refusal.rule}>{guardRuleText(refusal.rule)}</td>
              <td>
                <code>{refusal.command === '' ? refusal.tool : refusal.command}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

/** The panel at the bottom of the screen with the blocks «Auto-approval» and «Guard» under it. */
export function DetailPanel({ view }: { view: RunView }) {
  return (
    <>
      <SpanDetails view={view} />
      <AutoApprovalBlock view={view} />
      <GuardBlock view={view} />
    </>
  )
}

/** The details of the selected span; a hint while none is selected. */
function SpanDetails({ view }: { view: RunView }) {
  const selected = useRunHistory((state) => state.selected)
  const [tab, setTab] = useState<DetailTab>('overview')
  const [error, setError] = useState<string | null>(null)
  // A page that could not be opened is about the span it was opened from: another selection clears it,
  // and an answer that comes after the selection changed is dropped. Adjusted while rendering, not in an
  // effect, as React advises for state that follows other state.
  const [seen, setSeen] = useState(selected)
  if (seen !== selected) {
    setSeen(selected)
    setError(null)
  }
  const span = selected === null ? undefined : view.timeline.spans.find((each) => each.id === selected)
  if (span === undefined)
    return (
      <section className="w-fr-detail w-fr-detail--empty" data-testid="run-history-detail" aria-label="Details">
        <p className="w-fr-muted">Click a bar or a row to see its details: Overview, Links and Source.</p>
      </section>
    )
  return (
    // The kit's Tabs (worfy-ui-kit ticket 14): Tab enters the tabs in one step, the arrows, Home and End
    // move the selection; the panel is named by its tab.
    <Tabs value={tab} onValueChange={(next: DetailTab) => setTab(next)} render={<section className="w-fr-detail" data-testid="run-history-detail" data-span-id={span.id} aria-label="Details" />}>
      <div className="w-fr-detail__head">
        <TabList aria-label="Details" className="w-fr-detail__tabs">
          {TABS.map(([id, label]) => (
            <Tab key={id} value={id} className="w-fr-detail__tab">
              {label}
            </Tab>
          ))}
        </TabList>
        <span className="w-fr-detail__title" data-testid="run-history-detail-title">
          <span className={`w-fr-dot w-fr-dot--${tokenOf(span)}`} /> {displayName(span, view.epics)}
          {span.attempt > 1 ? ` #${span.attempt}` : ''}
          <span className="w-fr-muted">
            {' '}
            · {formatDuration(spanDuration(span))}
            {span.outcome === null ? '' : ` · ${span.outcome}`}
          </span>
        </span>
        <button type="button" className="w-fr-button w-fr-detail__close" aria-label="Close the details" onClick={() => selectSpan(null)}>
          ×
        </button>
      </div>
      {TABS.map(([id]) => (
        <TabPanel key={id} value={id} className="w-fr-detail__body">
          {id === 'overview' ? <OverviewTab span={span} view={view} /> : id === 'links' ? <Links span={span} view={view} onError={(text) => (useRunHistory.getState().selected === span.id ? setError(text) : undefined)} /> : <Source span={span} view={view} />}
          {error !== null ? (
            <p className="w-fr-problem-text" role="alert">
              {error}
            </p>
          ) : null}
        </TabPanel>
      ))}
    </Tabs>
  )
}
