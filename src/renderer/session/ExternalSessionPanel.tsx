import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { subagentTypeLabel } from '../../shared/agent/subagent-type'
import { ORCHESTRATOR_KIND } from '../../shared/ipc/orchestrator'
import { SHORTCUTS } from '../../shared/shortcuts'
import { isVendorId, UNNAMED_VENDOR, vendorLabel } from '../../shared/vendors/vendor'
import { flattenSubagents } from '../../shared/transcript/subagents'
import { readSessionNodeData, readWorfySessionNodeData, sessionStatus } from '../claude-home/session-nodes'
import { useOrchestratorView } from '../canvas/nodes/orchestrator-view'
import { useLayout } from '../canvas/useLayout'
import { useSubagentTree } from '../claude-home/subagents'
import { earlierControl, historyRead, loadEarlierTranscript, readTranscriptAgain, transcriptStateNow, useClaudeHome, useSessionTranscript } from '../claude-home/useClaudeHome'
import { invoke, readableReason } from '../ipc'
import { ToOrchestrator } from '../project-panel/ToOrchestrator'
import { useSessionsWait } from '../projects/confirmed'
import { writeAction } from '../projects/read-only'
import { knownSession } from '../polls/poll-store'
import { PollsContext, usePolls } from '../polls/polls'
import { useProjects, useReadOnly } from '../projects/useProjects'
import { ariaKeys, label, matches } from '../shortcuts/match'
import { LoadFailed } from '../theme/kit/Skeleton'
import { StatusChip, type Status } from '../theme/primitives'
import { useFork } from './fork'
import { SUBAGENT_CHIPS } from './format'
import { openSession, subagentParent, subagentSession, useNavigation, type OpenedSession, type OpenedTurn } from './navigation'
import { sessionDirOf } from './session-dir'
import { isRunning, useSessionNodeView, useSessionNodeViews } from './node-sessions'
import { quoteKey } from './quote-store'
import type { RailBlock } from './rail/index'
import { readOnlyLine, worfyNodeOf } from './read-only-line'
import { sessionSource, useKnownSessions } from './session-source'
import { SessionRail } from './SessionRail'
import { SnippetRuns } from './SnippetTerminal'
import { Transcript } from './Transcript'
import { VendorBadge } from './VendorBadge'
import { DetailedButton } from './DetailedButton'
import { turnBack, useSessionMode } from '../agent-turn/session-mode'
import { SequenceView } from '../agent-turn/SequenceView'
import { ViewSwitch } from '../agent-turn/ViewSwitch'
import { SessionFind } from './SessionFind'
import { useTranscriptFind } from './transcript-find'
import { detailedKey, useDetailed } from './transcript-view'
import './session.css'

// The Session view of a Session started outside worfy (a terminal, Claude desktop): the same
// transcript as a live Session, its events read from the Session's transcript file under ~/.claude
// and followed as Claude Code appends to it (claude-home/useClaudeHome.ts). worfy cannot write to
// such a Session, so there is no input field: a line says why instead. With `agentId` the panel
// shows one Subagent of a Session instead — any Session, a worfy one too — from its own transcript
// file (`<sessionId>/subagents/agent-<agentId>.jsonl`, ticket 15), read-only as well.
//
// A Session worfy started on a Session Node opens here too while it does not run — after a Close, or
// after worfy restarted (worfy-polish ticket 75). It is not read-only: the line says «Not running —
// Resume to continue» and Resume continues it on its Node through `sessions.resume`, with the Node's
// Vendor and kind, then shows its live view; main's refusal (resume.ts) shows next to the button.
// While worfy runs it, the line says so and Open shows the live view (read-only-line.ts).
//
// Where the Session was started goes by the rule of History (session-source.ts, worfy-polish ticket 375),
// so a hit of the Command palette's «In transcripts», which has no Node, says the same as its row there: an
// earlier conversation of the Orchestrator is worfy's and has Resume; its current one has Open, to the
// Orchestrator. A Session of worfy that a process outside worfy runs says so and has no Resume meanwhile.
//
// A Subagent's window leads back to its parent (worfy-polish ticket 25): the arrow left of the title
// (and ⌘[, Ctrl+[ elsewhere) goes to the Subagent that started it, or to its Session; the "of
// <Session>" link always goes to the Session. Not to where the window was opened from: opened from
// the Canvas it leads to the parent all the same. The Session opens live when worfy runs it on the
// Node (the Orchestrator, a Session Node), else read-only from its transcript.
//
// A Codex thread started outside worfy (worfy-multi-vendor ticket 27) opens here too: its transcript is
// read from Codex, the Codex badge follows the title and its answers are labelled `codex`. Codex does
// not say whether the thread still runs, so its chip says `unknown`.

export interface ExternalSessionPanelProps {
  projectId: string
  nodeId: string
  sessionId: string
  /** Show this Subagent of the Session instead of the Session. */
  agentId?: string | undefined
  /** The rail's blocks (rail/index.ts); the Session's rail is not drawn for a Subagent. */
  blocks?: readonly RailBlock[]
  /** Opened on a turn (worfy-agent-turn ticket 08): its Sequence view on it, with «Back» where it was opened from. */
  turn?: OpenedTurn | undefined
}

function BackArrow({ to, name }: { to: OpenedSession; name: string }) {
  const view = useNavigation((store) => store.view)
  useEffect(() => {
    // The panel stays mounted under the Canvas: the key belongs to the Session view only while it is shown.
    if (view !== 'session') return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matches(event, SHORTCUTS.back)) return
      event.preventDefault()
      openSession(to)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view, to])
  const text = `Back to ${name}`
  return (
    <button type="button" className="w-session__button" style={styles.back} aria-label={text} title={`${text} (${label(SHORTCUTS.back)})`} aria-keyshortcuts={ariaKeys(SHORTCUTS.back)} data-testid="session-back" onClick={() => openSession(to)}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M13 8H3.5M7.5 3.5L3 8l4.5 4.5" />
      </svg>
    </button>
  )
}

const styles = {
  composer: { fontSize: 'var(--text-13)', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' },
  problem: { color: 'var(--blocked-text)', overflowWrap: 'anywhere' },
  /** Gives way before the title (session.css, `.w-session__title`). */
  source: { fontSize: 'var(--text-12)', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flexShrink: 10000 },
  back: { width: 26, padding: 0, justifyContent: 'center' },
  link: { padding: 0, border: 'none', background: 'none', font: 'inherit', color: 'var(--accent)', textDecoration: 'underline', textUnderlineOffset: 2 },
} satisfies Record<string, CSSProperties>

export function ExternalSessionPanel({ projectId, nodeId, sessionId, agentId, blocks = [], turn }: ExternalSessionPanelProps) {
  const projects = useProjects()
  const root = projects?.projects.find((project) => project.id === projectId)?.path
  const { live, history, codexElsewhere } = useClaudeHome(root)
  const transcript = useSessionTranscript(root, sessionId, agentId)
  const read = root !== undefined ? historyRead(transcript, root, sessionId, agentId) : projects === undefined ? ({ state: 'reading' } as const) : undefined
  // Kept per Session and per Subagent (worfy-ui ticket 25): the same choice as the Session's live view.
  const [detailed, setDetailed] = useDetailed(detailedKey({ projectId, nodeId, sessionId, agentId }))
  // ⌘F (worfy-ui ticket 26): over the events read, and in main over the part of the file before them.
  const logRef = useRef<HTMLDivElement>(null)
  const tree = useSubagentTree(root, agentId === undefined ? null : sessionId)
  const subagent = agentId === undefined ? undefined : flattenSubagents(tree).find((info) => info.agentId === agentId)
  const orchestrator = useOrchestratorView(nodeId)
  const nodeSession = useSessionNodeView(projectId, nodeId)
  // worfy runs this Session on the Node now: the way back opens it live.
  const runs =
    (orchestrator !== undefined && orchestrator.state !== 'closed' && orchestrator.sessionId === sessionId) ||
    (isRunning(nodeSession) && (nodeSession.sessionId === sessionId || nodeSession.sdkSessionId === sessionId))
  const parentAgentId = subagent?.parentAgentId ?? null
  const parent = parentAgentId === null ? undefined : flattenSubagents(tree).find((info) => info.agentId === parentAgentId)
  const back = subagentParent({ nodeId, projectId, sessionId }, parentAgentId, runs)
  const toSession = subagentSession({ nodeId, projectId, sessionId }, runs)
  const nodes = useLayout(projectId).state?.layout.nodes
  const saved = nodes?.find((node) => node.id === nodeId)
  const data = saved ? readSessionNodeData(saved.data) : null
  // A Session worfy started on a Session Node (worfy-polish ticket 75): shown here while it does not run, with Resume.
  const own = agentId === undefined ? worfyNodeOf(nodes, nodeId, sessionId) : undefined
  const ownRuns = isRunning(useSessionNodeView(projectId, own?.id ?? nodeId))
  // The Session Node main runs it on may not name it yet: its id comes a little after the start.
  const runView = Object.values(useSessionNodeViews()).find((view) => view.projectId === projectId && isRunning(view) && (view.sessionId === sessionId || view.sdkSessionId === sessionId))
  // The Orchestrator's Node when this Session is its current conversation (ticket 375).
  const orchestratorNode = nodes?.find((node) => node.kind === ORCHESTRATOR_KIND)
  const orchestratorView = useOrchestratorView(orchestratorNode?.id ?? nodeId)
  const orchestratorRuns = orchestratorNode !== undefined && orchestratorView !== undefined && orchestratorView.state !== 'closed'
  const isOrchestrator = orchestratorNode?.data.sessionId === sessionId || (orchestratorRuns && orchestratorView.sessionId === sessionId)
  const inWorfy = runView !== undefined || (own !== undefined && ownRuns) || (isOrchestrator && orchestratorRuns)
  /** Where Open leads. */
  const liveNodeId = runView?.nodeId ?? (isOrchestrator ? orchestratorNode?.id : own?.id)
  const known = useKnownSessions(projectId, nodes, history, live)
  const readOnly = useReadOnly()
  // Whether the Session runs elsewhere is known once the live list is read on this visit.
  const waits = useSessionsWait(root)
  // «Fork from here» (fork.ts) on a plain Session of worfy on Claude Code; a Session started elsewhere, a Subagent: none.
  const ownData = own === undefined ? null : readWorfySessionNodeData(own.data)
  const forks = readOnly === null && ownData !== null && ownData.kind === undefined && (ownData.vendor ?? UNNAMED_VENDOR) === UNNAMED_VENDOR
  const fork = useFork(projectId, sessionId)
  const [resuming, setResuming] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const session = live?.find((each) => each.sessionId === sessionId)
  const recorded = history.find((each) => each.sessionId === sessionId)
  const sessionTitle = session?.name ?? recorded?.title ?? data?.name ?? `Session ${sessionId.slice(0, 8)}`
  // The Vendor of a Session the Claude home does not record (a Codex thread): from its Node, else from the history.
  const vendor = data?.vendor ?? recorded?.vendor
  // The table of Masking is the Session's (worfy-prompt-privacy ticket 08): its Subagents' texts show its real values too.
  const maskedVendor = ownData?.vendor ?? vendor ?? UNNAMED_VENDOR
  const masking = isVendorId(maskedVendor) ? { vendor: maskedVendor, id: sessionId } : null
  let chip: { status: Status; label: string } =
    vendor !== undefined ? { status: 'done', label: 'unknown' } : live === undefined ? { status: 'ready', label: '…' } : sessionStatus(session)
  let title = sessionTitle
  // A Subagent's type is shown without the Harness plugin (`worfy:`); the tooltip keeps the full one.
  let titleTooltip = sessionTitle
  const type = subagent?.subagentType ?? null
  if (agentId !== undefined) {
    chip = subagent ? SUBAGENT_CHIPS[subagent.status] : { status: 'ready', label: '…' }
    title = `Subagent ${subagent?.name ?? subagentTypeLabel(type) ?? agentId}`
    titleTooltip = `Subagent ${subagent?.name ?? type ?? agentId}`
  }
  const cwd = session?.cwd ?? data?.cwd ?? recorded?.cwd
  // Where it was started, by the rule of History; null while neither a Node, the history nor the registry names it, and
  // until the Layout and the live list came: without them the Orchestrator's current conversation, or a Session alive in
  // a terminal, would look like one to resume, and main would start a second process over its transcript.
  const named = recorded !== undefined || known.worfy.has(sessionId) || known.external.has(sessionId) || known.live.has(sessionId)
  const startedIn = nodes === undefined || live === undefined || !named ? null : sessionSource({ sessionId, entrypoint: recorded?.entrypoint, vendor, origin: recorded?.origin }, known)
  const line = readOnlyLine({
    subagent: agentId !== undefined,
    source: startedIn,
    orchestrator: isOrchestrator,
    running: inWorfy,
    elsewhere: known.live.get(sessionId) ?? null,
    // main continues a thread of another Vendor on the Node that names it (HistoryPopover.tsx makes one first).
    resumable: own !== undefined || known.external.has(sessionId) || vendor === undefined || vendor === UNNAMED_VENDOR,
  })
  // Transcript | Sequence (worfy-agent-turn ticket 05); opened on a turn, Sequence at it (ticket 08).
  const modes = useSessionMode(null, turn)

  /** Its live view, while this read-only one is still what the Session view shows: a user who went elsewhere stays there. */
  const openLive = (liveNodeId: string) => {
    const { view, opened } = useNavigation.getState()
    const shown = opened[projectId]?.external
    if (view === 'session' && shown?.sessionId === sessionId && shown.agentId === undefined) openSession({ nodeId: liveNodeId, projectId })
  }

  // The path of the history's Resume (HistoryPopover.tsx): main finds the Node naming the Session, applies the rule of
  // Resume (src/main/agent/resume.ts) and starts it with the Node's Vendor and kind, so a Product Session stays one.
  const resume = async (): Promise<void> => {
    if (resuming) return
    setProblem(null)
    setResuming(true)
    try {
      const result = await invoke('sessions.resume', { projectId, sessionId })
      if (!result.ok) setProblem(result.error)
      else openLive(result.value.nodeId)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    } finally {
      setResuming(false)
    }
  }

  // A round of questions is a poll here too, one that says where to answer it (../polls/Poll.tsx).
  const polls = usePolls({
    events: transcript.events,
    whole: transcript.loaded && transcript.earlier === 0 && transcript.first <= 0,
    // What was filled in while it ran is under its Node, whichever way the view was opened.
    session: agentId === undefined ? knownSession(projectId, sessionId, quoteKey(projectId, liveNodeId ?? nodeId, sessionId)) : null,
    sessionId: null,
    refusal: readOnly ?? (line.action === 'resume' ? 'Resume this Session to answer' : line.action === 'open' ? 'Open this Session to answer' : line.text),
  })

  const find = useTranscriptFind({
    events: transcript.events,
    firstIndex: transcript.first,
    compact: !detailed,
    log: logRef,
    polls,
    source:
      root === undefined
        ? undefined
        : { root, sessionId, agentId, earlier: transcript.earlier, opening: transcript.opening, loadEarlier: () => loadEarlierTranscript(root, sessionId, agentId), earlierNow: () => transcriptStateNow(root, sessionId, agentId).earlier },
  })

  // What stands in place of the Transcript; null: the Transcript itself, which shows that its history is read too.
  let empty: ReactNode = null
  if (transcript.error !== undefined) empty = <LoadFailed text="The transcript was not read" reason={readableReason(transcript.error)} onRetry={() => root !== undefined && readTranscriptAgain(root, sessionId, agentId)} />
  else if (transcript.loaded && !transcript.found) empty = agentId !== undefined ? 'No transcript of this Subagent yet' : (ownData?.vendor ?? vendor) === 'codex' && codexElsewhere !== undefined ? `No transcript of this Session. ${codexElsewhere}` : 'No transcript of this Session yet'
  const sequence = empty === null && modes.mode === 'sequence'
  const backName = parentAgentId === null ? sessionTitle : `Subagent ${parent?.name ?? subagentTypeLabel(parent?.subagentType ?? null) ?? parentAgentId}`
  const source =
    agentId !== undefined
      ? [subagentTypeLabel(type), subagent?.model].filter((part) => part !== undefined && part !== null).join(' · ')
      : startedIn === 'desktop'
        ? 'Claude desktop'
        : [startedIn, cwd].filter((part) => part !== null && part !== undefined && part !== '').join(' · ')

  return (
    <div className="w-session" data-testid="session-view" data-session-id={sessionId} data-node-id={nodeId} data-agent-id={agentId} data-read-only="true">
      <header className="w-session__header" data-toast-keep-out="">
        {/* A Subagent leads back to its parent; any other Session to the Orchestrator (worfy-project-panel ticket 03). */}
        {agentId !== undefined ? <BackArrow to={back} name={backName} /> : <ToOrchestrator projectId={projectId} />}
        <h1 className="w-session__title" title={titleTooltip}>
          {title}
        </h1>
        {vendor !== undefined && agentId === undefined ? <VendorBadge vendor={vendor} testId="session-vendor" /> : null}
        <span data-testid="session-state">
          <StatusChip status={chip.status} label={chip.label} />
        </span>
        <span className="w-session__divider" aria-hidden="true" />
        <span className="w-mono" style={styles.source} data-testid="session-source" title={agentId !== undefined ? (type ?? undefined) : undefined}>
          {source}
          {agentId !== undefined ? (
            <>
              {source === '' ? 'of ' : ' · of '}
              {/* eslint-disable-next-line jsx-a11y/anchor-is-valid -- a link on purpose: it goes to the parent Session, a place in the app with no URL; the tests find it by role link. */}
              <a
                href="#"
                style={styles.link}
                data-testid="session-source-session"
                onClick={(event) => {
                  event.preventDefault()
                  openSession(toSession)
                }}
              >
                {sessionTitle}
              </a>
            </>
          ) : null}
        </span>
        <span className="w-session__spacer" />
        {/* Transcript | Sequence; «Compact / Detailed» only over the Transcript (worfy-agent-turn ticket 05). */}
        {empty === null ? <ViewSwitch mode={modes.mode} onChange={modes.setMode} /> : null}
        {sequence ? null : <DetailedButton detailed={detailed} onChange={setDetailed} />}
      </header>
      <div className="w-session__body">
        <section className="w-session__main" aria-label="Session">
          {empty === null && !sequence ? <SessionFind find={find} /> : null}
          {/* A Subagent's turn is built from the events read here; a Session's is read from its files (SequenceView.tsx). */}
          {empty === null && sequence ? (
            <SequenceView
              events={transcript.events}
              earlier={earlierControl(transcript, root, sessionId, agentId)}
              history={read}
              session={agentId !== undefined || root === undefined ? null : { projectRoot: root, sessionId, codex: vendor === 'codex' }}
              awaitsFile={agentId === undefined && root === undefined}
              {...(vendor !== undefined && isVendorId(vendor) ? { vendor } : {})}
              onShowInTranscript={modes.showInTranscript}
              aim={modes.aim}
              onAimed={modes.aimed}
              back={turnBack(projectId, turn)}
            />
          ) : null}
          {/* Without a transcript too: after a `/clear` with no message since, the terminals run before it are there to close (worfy-polish ticket 439). */}
          <SnippetRuns projectId={projectId} sessionId={agentId === undefined ? sessionId : null}>
            {empty !== null ? (
              <div className="w-session__empty" data-testid="session-transcript-missing">
                {empty}
              </div>
            ) : (
              <PollsContext.Provider value={polls}>
              <div className="w-session__transcript-slot" hidden={sequence}>
              <Transcript
                events={transcript.events}
                firstIndex={transcript.first}
                sessionId={null}
                projectId={projectId}
                assistantLabel={vendor === undefined ? 'claude' : vendorLabel(vendor, 'agent')}
                earlier={earlierControl(transcript, root, sessionId, agentId)}
                read={read}
                compact={!detailed}
                find={find.transcript}
                logRef={logRef}
                onFork={forks ? fork : undefined}
                attachmentLines={(ownData?.vendor ?? vendor ?? UNNAMED_VENDOR) !== UNNAMED_VENDOR}
                masking={masking}
                onMasking={find.setMasking}
                sessionDir={sessionDirOf(cwd, root)}
                jump={modes.jump}
                onJump={modes.onJump}
              />
              </div>
              </PollsContext.Provider>
            )}
          </SnippetRuns>
          <div className="w-composer" style={styles.composer}>
            <span data-testid="session-read-only">{line.text}</span>
            {line.action === 'resume' ? (
              <button
                type="button"
                className="w-session__button"
                data-testid="session-resume"
                disabled={resuming}
                {...writeAction(readOnly ?? waits, () => void resume(), 'Continue this Session in worfy')}
              >
                {resuming ? 'Resuming…' : 'Resume'}
              </button>
            ) : null}
            {line.action === 'open' && liveNodeId !== undefined ? (
              <button type="button" className="w-session__button" data-testid="session-open-live" title="Show the Session as worfy runs it" onClick={() => openSession({ nodeId: liveNodeId, projectId })}>
                Open
              </button>
            ) : null}
            {problem !== null ? (
              <span role="alert" style={styles.problem} data-testid="session-resume-problem">
                {problem}
              </span>
            ) : null}
          </div>
        </section>
        {agentId === undefined ? <SessionRail blocks={blocks} projectId={projectId} nodeId={nodeId} sessionId={null} claudeSessionId={sessionId} /> : null}
      </div>
    </div>
  )
}
