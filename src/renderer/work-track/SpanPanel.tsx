// The Span panel of Work track (worfy-work-track ticket 10; spec «What the owner sees», 7–8; owner decisions 7,
// 11): a click on a Span of the lanes, on a merged PR's diamond, or on the mark of a CI run or a Ticket status
// change (ticket 13) opens it on the right, as the prototype on Card
// card-dcf3918a has it — the Span's name, what it is and whose, the table When, Duration, Epic, Ticket, PR,
// Outcome, the buttons and the line «Source: …». Esc and ✕ close it.
//
// - Open Session: the Session the work is of — on its Node when the Canvas holds one (live while worfy runs
//   it), else its transcript read-only in the Session view, as the Run history's detail panel opens one
//   (src/renderer/flight-recorder/DetailPanel.tsx). A Subagent opens its Session.
// - Open in Sequence, for a Session turn or a Subagent (worfy-agent-turn ticket 08): the same Session in its Sequence
//   view, on the turn at the Span's start, brought into view at the section that holds it, with «Back» to Work track.
//   A Wave started by hand has no Run history: this is its way into the turns of its agents.
// - Open Run: Run history on the Run the Span is part of (openRunHistory, src/renderer/flight-recorder/open.ts).
//   The service names a Run's fact `run:<run id>` (src/main/work-track/service.ts); a Wave started by hand has
//   only its marker and no Run.
// - Open PR: the PR's page on GitHub, at the repository page main found from the Project's `origin`
//   (the workflow model's `repoUrl`); without one the button stays off and says why.
//
// Only names reach the panel, as they reach the facts: no text of a turn (owner decision 7). The view gives the
// panel a `key` of the Span, so another Span starts with no problem shown.
//
// Under the table, the Limits of the work (Epic worfy-limits-ledger, ticket 09): its tokens, the share of its context
// read from the prompt cache and the estimate of its share of the week, by the ledger (`ledger.read`). The ledger cuts
// by Run, Ticket and Session, not by Span, so the panel says whose tokens they are: a Run and its Waves — the Run's; a
// Span with its Epic and Ticket — the Ticket's in this period; else its Session's in this period; a gate run has none.
// Codex work — a Codex Run, or a Ticket or Session with tokens and no weight — has no share (its responses weigh
// nothing), never «not enough data» and never «≈0%».
import { useEffect, useRef, useState } from 'react'
import { agentSubkind } from '../../shared/flight-recorder/spans'
import { readableReason } from '../../shared/ipc/channels'
import type { LedgerScope, LedgerView } from '../../shared/ipc/ledger'
import type { WorkTrackView } from '../../shared/ipc/work-track'
import { WORK_SOURCE_LABELS, type WorkFact, type WorkFactKind } from '../../shared/work-track/facts'
import type { WorkSpan } from '../../shared/work-track/lanes'
import { orchestratorViewOf } from '../canvas/nodes/orchestrator-view'
import { currentLayout } from '../canvas/useLayout'
import { sessionNodeId } from '../claude-home/session-nodes'
import { openRunHistory } from '../flight-recorder/open'
import { formatClock, formatDuration, formatLocal } from '../flight-recorder/store'
import { invoke } from '../ipc'
import { useProjects } from '../projects/useProjects'
import { nodeSession, openSession, openSessionTurn, type OpenedSession } from '../session/navigation'
import { sessionNodeViewOf } from '../session/node-sessions'
import { SpinnerWords } from '../theme/kit/Spinner'
import { isShown, openLayers } from '../theme/open-layers'
import { useWorkflow } from '../workflow/useWorkflow'
import { cachedText, NO_WEIGHT, notEnoughText, percentText, readLimits, spreadText, startOfDay, tokensText, unweighed } from './store'

const KIND_WORDS: Readonly<Record<WorkFactKind, string>> = {
  run: 'Autopilot Run',
  wave: 'Wave',
  turn: 'Session turn',
  subagent: 'Subagent',
  pr: 'PR',
  ci: 'CI run',
  gate: 'Gate run',
  'ticket-status': 'Ticket status change',
  wait: 'Wait',
  error: 'Error',
}

const RUN_PREFIX = 'run:'
const NO_REPO = 'No page of the repository: remote origin of the Project is not a repository on a GitHub host'

function kindWords(span: WorkSpan): string {
  if (span.kind !== 'subagent') return KIND_WORDS[span.kind]
  const subkind = agentSubkind(span.title)
  return subkind === 'other' ? 'Subagent' : `Subagent · ${subkind}`
}

/** The Run of the Span: the Span itself or the nearest Run up its parent chain; null — none. */
function runOf(fact: WorkFact | undefined, facts: ReadonlyMap<string, WorkFact>): string | null {
  const seen = new Set<string>()
  for (let at = fact; at !== undefined && !seen.has(at.id); at = at.parent === undefined ? undefined : facts.get(at.parent)) {
    if (at.kind === 'run') return at.id.startsWith(RUN_PREFIX) ? at.id.slice(RUN_PREFIX.length) : at.id
    seen.add(at.id)
  }
  return null
}

/**
 * Where Open Session shows a Session of the Project: the Session Node or the Orchestrator that runs it live,
 * else the Node of the Canvas that holds it, else its transcript read-only.
 */
function sessionTarget(projectId: string, sessionId: string): OpenedSession {
  const node = sessionNodeViewOf(sessionId)
  if (node !== undefined && node.projectId === projectId) return { nodeId: node.nodeId, projectId }
  const orchestrator = orchestratorViewOf(sessionId)
  if (orchestrator !== undefined && orchestrator.projectId === projectId) return { nodeId: orchestrator.nodeId, projectId }
  for (const each of currentLayout(projectId)?.nodes ?? []) {
    const opens = nodeSession(each, projectId, false)
    if (opens?.external?.sessionId === sessionId) return opens
  }
  return { nodeId: sessionNodeId(sessionId), projectId, external: { sessionId } }
}

/** The page of the Project's repository on GitHub: undefined while it is read, null when there is none. */
function useRepoUrl(projectId: string): string | null | undefined {
  const path = useProjects()?.projects.find((project) => project.id === projectId)?.path
  const { model, error } = useWorkflow(path)
  if (error !== undefined) return null
  return model === undefined ? undefined : (model.repoUrl ?? null)
}

function Row({ name, children }: { name: string; children: string }) {
  return (
    <tr>
      <th scope="row">{name}</th>
      <td>{children}</td>
    </tr>
  )
}

/** Whose tokens the panel shows for a Span, in the ledger's scopes; null — the work of no Session, Ticket or Run. */
function limitsScope(span: Pick<WorkSpan, 'kind' | 'epic' | 'ticket'>, run: string | null, session: string | null, period: WorkTrackView['period']): { scope: LedgerScope; words: string } | null {
  if (run !== null && (span.kind === 'run' || span.kind === 'wave')) return { scope: { kind: 'run', run }, words: 'Limits of the Run' }
  if (span.epic !== undefined && span.ticket !== undefined && /^\d+$/u.test(span.ticket)) {
    const ticket = `${span.epic}/${span.ticket}`
    return { scope: { kind: 'ticket', ticket, period }, words: `Limits of Ticket ${ticket} in this period` }
  }
  if (session !== null) return { scope: { kind: 'session', session, period }, words: 'Limits of the Session in this period' }
  return null
}

/** The share of the week of the ledger's scope: its estimate, or why there is none. */
function ShareOfWeek({ view }: { view: LedgerView }) {
  const { calibration } = view
  // Codex work of any scope — a Run, a Ticket or a Session — has tokens and no weight: no share, whatever the window.
  if (unweighed(view.ledger.total)) return <>{NO_WEIGHT}</>
  if (!calibration.estimate) return <span title={notEnoughText(calibration)}>not enough data yet</span>
  // A Run's estimate is null only for a Run of another Vendor: its responses are not weighed.
  const share = view.run === null ? view.share : view.run.estimate
  if (share === null) return <>{NO_WEIGHT}</>
  return <span title={`${spreadText(share)} · $${view.ledger.total.weight.toFixed(2)} API-equivalent`}>{percentText(share.share)}</span>
}

interface SpanLimitsProps extends Pick<WorkSpan, 'kind' | 'epic' | 'ticket'> {
  projectId: string
  run: string | null
  session: string | null
  periodKind: WorkTrackView['period']['kind']
  periodStart: string
  periodZone: string | undefined
}

/** The Limits of a Span's work, read once per whose tokens they are: a later answer of the view makes a new Span of the same work. */
function SpanLimits({ projectId, kind, epic, ticket, run, session, periodKind, periodStart, periodZone }: SpanLimitsProps) {
  const [answer, setAnswer] = useState<{ view: LedgerView } | { error: string } | null>(null)
  const scope = limitsScope({ kind, epic, ticket }, run, session, { kind: periodKind, start: periodStart, timeZone: periodZone })
  useEffect(() => {
    const asked = limitsScope({ kind, epic, ticket }, run, session, { kind: periodKind, start: periodStart, timeZone: periodZone })
    if (asked === null) return
    let live = true
    void readLimits(projectId, asked.scope).then((result) => {
      if (live) setAnswer(result.ok ? { view: result.value } : { error: result.error })
    })
    return () => {
      live = false
    }
  }, [projectId, kind, epic, ticket, run, session, periodKind, periodStart, periodZone])

  let body
  if (scope === null) body = 'No tokens: this work is of no Session, Ticket or Run'
  else if (answer === null)
    body = (
      <p className="w-wt-panel__limits-what">
        <SpinnerWords>Reading the Limits…</SpinnerWords>
      </p>
    )
  else if ('error' in answer) body = <p className="w-wt-panel__limits-what">The Limits could not be read: {readableReason(answer.error)}</p>
  else {
    const { total } = answer.view.ledger
    body = (
      <>
        <p className="w-wt-panel__limits-what">{scope.words}</p>
        <dl className="w-wt-panel__limits">
          <dt>Tokens</dt>
          <dd>{tokensText(total.tokens)}</dd>
          <dt>Read from cache</dt>
          <dd>{cachedText(total.cacheReadShare) ?? '—'}</dd>
          <dt>Share of the week</dt>
          <dd>
            <ShareOfWeek view={answer.view} />
          </dd>
        </dl>
      </>
    )
  }
  return (
    <div className="w-wt-panel__limits-box" data-testid="work-track-panel-limits">
      {body}
    </div>
  )
}

export interface SpanPanelProps {
  projectId: string
  span: WorkSpan
  view: WorkTrackView
  onClose: () => void
}

export function SpanPanel({ projectId, span, view, onClose }: SpanPanelProps) {
  const [problem, setProblem] = useState<string | null>(null)
  const panel = useRef<HTMLElement>(null)
  const repoUrl = useRepoUrl(projectId)
  const facts = new Map(view.facts.map((fact) => [fact.id, fact]))
  const fact = facts.get(span.id)
  const session = span.session === null || span.session === '' ? null : span.session
  const sessionName = session === null ? null : (view.sessions.find((each) => each.id === session)?.name ?? `Session ${session.slice(0, 4)}`)
  const run = runOf(fact, facts)

  // Esc closes the panel, unless another layer (a dialog, a menu, a Select's list) is open, or the press is in a text field: then it
  // is theirs. The panel is a dialog itself, so Run history's Esc back to the Canvas leaves it this press.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // The views of the shell stay mounted and hidden: a panel left open in a hidden one takes no key of the one shown.
      if (panel.current === null || !isShown(panel.current)) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, [contenteditable="true"], [contenteditable=""]')) return
      const others = openLayers().filter((popup) => !popup.matches('[data-testid="work-track-panel"]'))
      if (others.length > 0) return
      event.preventDefault()
      onClose()
    }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [onClose])

  // The times as the sources have them, not cut to the period.
  const start = fact === undefined ? span.start : Date.parse(fact.start)
  const end = fact?.end == null ? span.end : Date.parse(fact.end)
  const until = span.open ? 'now' : startOfDay(start) === startOfDay(end) ? formatClock(end) : formatLocal(end)
  // A moment — a Ticket status change — has one time and no duration.
  const moment = !span.open && end === start
  let outcome: string
  if (span.kind === 'pr') outcome = span.open ? 'not merged' : 'merged'
  // The change itself, `claimed → done`: the title of a status change after its Ticket (src/main/work-track/ticket-status.ts).
  else if (span.kind === 'ticket-status' && span.ticket !== undefined && span.title.startsWith(`${span.ticket} `)) outcome = span.title.slice(span.ticket.length + 1)
  else outcome = span.outcome ?? (span.open ? 'going on' : '—')

  let prTitle = `PR #${span.pr ?? ''} on GitHub`
  if (span.pr === undefined) prTitle = 'No PR is known for this work'
  else if (repoUrl === null) prTitle = NO_REPO
  else if (repoUrl === undefined) prTitle = "Reading the repository's page…"
  const prUrl = span.pr === undefined || typeof repoUrl !== 'string' ? null : `${repoUrl.replace(/\/+$/u, '')}/pull/${span.pr}`

  return (
    <aside ref={panel} className="w-wt-panel" role="dialog" aria-label={`Details of ${span.title}`} data-testid="work-track-panel">
      <button type="button" className="w-wt-panel__close" aria-label="Close the details" title="Close (Esc)" onClick={onClose}>
        ✕
      </button>
      <h2 className="w-wt-panel__title">{span.title}</h2>
      <p className="w-wt-panel__what" data-testid="work-track-panel-what">
        {[kindWords(span), sessionName].filter((part) => part !== null).join(' · ')}
      </p>
      <table className="w-wt-panel__table">
        <tbody>
          <Row name="When">{moment ? formatLocal(start) : `${formatLocal(start)} – ${until}`}</Row>
          <Row name="Duration">{moment ? '—' : formatDuration(end - start)}</Row>
          <Row name="Epic">{span.epic ?? '—'}</Row>
          <Row name="Ticket">{span.ticket ?? '—'}</Row>
          <Row name="PR">{span.pr === undefined ? '—' : `#${span.pr}`}</Row>
          <Row name="Outcome">{outcome}</Row>
        </tbody>
      </table>
      <SpanLimits projectId={projectId} kind={span.kind} epic={span.epic} ticket={span.ticket} run={run} session={session} periodKind={view.period.kind} periodStart={view.period.start} periodZone={view.period.timeZone} />
      <div className="w-wt-panel__actions">
        <button
          type="button"
          className="w-wt-action"
          disabled={session === null}
          title={session === null ? 'This work is of no Session' : `Open ${sessionName ?? 'the Session'}`}
          onClick={() => {
            if (session !== null) openSession(sessionTarget(projectId, session))
          }}
        >
          Open Session
        </button>
        {span.kind === 'turn' || span.kind === 'subagent' ? (
          <button
            type="button"
            className="w-wt-action"
            disabled={session === null}
            title={session === null ? 'This work is of no Session' : `This ${span.kind === 'turn' ? 'turn' : 'Subagent'} in the Sequence view of ${sessionName ?? 'its Session'}`}
            onClick={() => {
              if (session !== null) openSessionTurn(sessionTarget(projectId, session), start, 'Work track')
            }}
          >
            Open in Sequence
          </button>
        ) : null}
        <button
          type="button"
          className="w-wt-action"
          disabled={run === null}
          title={run === null ? 'Not part of an Autopilot Run' : `Run ${run} in Run history`}
          onClick={() => {
            if (run !== null) void openRunHistory(projectId, run)
          }}
        >
          Open Run
        </button>
        <button
          type="button"
          className="w-wt-action"
          disabled={prUrl === null}
          title={prTitle}
          onClick={() => {
            if (prUrl === null) return
            setProblem(null)
            void invoke('shell.openExternal', { url: prUrl }).then((result) => {
              if (!result.ok) setProblem(`The page could not be opened: ${readableReason(result.error)}`)
            })
          }}
        >
          Open PR
        </button>
      </div>
      {problem !== null ? (
        <p className="w-wt-panel__problem" role="alert">
          {problem}
        </p>
      ) : null}
      <p className="w-wt-panel__source" data-testid="work-track-panel-source">
        Source: {WORK_SOURCE_LABELS[span.source]}. Only titles are shown here; the contents of turns never enter Work track.
      </p>
    </aside>
  )
}
