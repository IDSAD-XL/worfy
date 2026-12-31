import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { typedText } from '../../shared/agent/attachments'
import { sideQuestionIn } from '../../shared/agent/side-question'
import { chatCommandToast } from '../../shared/autopilot/chat-command'
import { promptHistory } from '../../shared/chat/history'
import { joinPastAndLive, keepsTurnBeforeResume } from '../../shared/chat/past-and-live'
import { failureReason } from '../../shared/ipc/channels'
import { ORCHESTRATOR_KIND, readOrchestratorData } from '../../shared/ipc/orchestrator'
import { isArchived } from '../../shared/layout/types'
import { isVendorId, UNNAMED_VENDOR, vendorLabel } from '../../shared/vendors/vendor'
import { turnBack, useSessionMode } from '../agent-turn/session-mode'
import { SequenceView } from '../agent-turn/SequenceView'
import { ViewSwitch } from '../agent-turn/ViewSwitch'
import { limitsWords, refreshLimits, useSessionLimits } from '../canvas/badges/limits-share'
import { useOrchestratorView } from '../canvas/nodes/orchestrator-view'
import { useLayout } from '../canvas/useLayout'
import { earlierControl, historyRead, loadEarlierTranscript, loadEarlierUntil, sessionTranscriptNow, useSessionTranscript, type HistoryRead } from '../claude-home/useClaudeHome'
import { invoke, readableReason } from '../ipc'
import { WithMachineNotice } from '../machines/WithMachineNotice'
import { ProjectPanel } from '../project-panel/ProjectPanel'
import type { WorkSection } from '../project-panel/work-sections'
import { ToOrchestrator } from '../project-panel/ToOrchestrator'
import { writeAction } from '../projects/read-only'
import { usePollJump } from '../polls/poll-jump'
import { PollsContext, usePolls } from '../polls/polls'
import { useProjects, useReadOnly } from '../projects/useProjects'
import { Button } from '../theme/Button'
import { useWaitSince } from '../theme/kit/loading'
import { LoadFailed, SkeletonMessages } from '../theme/kit/Skeleton'
import { showToast } from '../toast/toasts'
import { apiDollars, shareHeading } from './format'
import { ExternalSessionPanel } from './ExternalSessionPanel'
import { dropRefusal, useChatDrop } from './chat-drop'
import { draftKey, readDraft } from './drafts'
import { interruptTurn, NOTHING_TO_INTERRUPT } from './interrupt'
import { MessageInput, type MessageInputHandle, type OutgoingMessage } from './MessageInput'
import { MoveToBackgroundContext, useMoveToBackground } from './move-to-background'
import { useOpenedSession, type OpenedSession, type OpenedTurn } from './navigation'
import { REQUEST_UNREAD, useWaitingRequests } from './open-requests'
import { sessionDirOf } from './session-dir'
import { AcceptedAdvice, ProductSessionPanel, ProductTopicName } from './ProductSessionPanel'
import { chatQueue } from './product-session'
import { useQuoteComments } from './QuoteComments'
import { SentQuotesContext } from './sent-quotes'
import { bringCode, bringWaiting, followQuotes, isTemporaryId, quoteKey } from './quote-store'
import { transcriptRecords, useFork, withRecords } from './fork'
import { askAside, sideQuestionKey } from './side-questions'
import { SideQuestions } from './SideQuestions'
import { SnippetRuns } from './SnippetTerminal'
import { SessionStateChip } from './SessionStateChip'
import { SessionTabs } from './SessionTabs'
import { useSessionNodeView, useViewsAnswered } from './node-sessions'
import { railBlocks, type RailBlock } from './rail/index'
import { SessionRail } from './SessionRail'
import { useShowSession } from './shown-session'
import { ensureAgentEvents, useSessionControls, useSessionLog, useSessionLogs } from './store'
import { Transcript } from './Transcript'
import { VendorBadge } from './VendorBadge'
import { DetailedButton } from './DetailedButton'
import { SessionFind } from './SessionFind'
import { pastSettled, useTranscriptFind } from './transcript-find'
import { useSessionDetailed } from './transcript-view'
import { useInterruptQuestion } from './useInterruptQuestion'
import './session.css'

// The Session view (the Session side of the toolbar's Canvas / Session switch): one Session in
// full, under the row of tabs of the Sessions open in the Project (SessionTabs.tsx, worfy-polish ticket 552). A header
// with its state, the Vendor of a Session Node's agent (VendorBadge.tsx), the share of the week (once its Cost), and an
// Interrupt button; the transcript; the input field, whose bar holds the model, the effort and the permission mode
// (composer/Pickers.tsx) and the chip of its MCP servers (composer/McpServers.tsx, worfy-mcp-live ticket 09); and on the
// right the rail, made of the blocks in rail/ (rail/index.ts). It shows the Session a double click on its Node opened (navigation.ts),
// or else the active Project's Orchestrator. The Orchestrator has the Project panel in place of the rail, whose
// tab Session holds the rail's blocks (project-panel/ProjectPanel.tsx, worfy-project-panel ticket 03); every other
// Session has «← Orchestrator» in its header. When main refuses to start the Orchestrator, «Starting the
// Orchestrator…» gives way to the reason and Retry; in a window on a Linked machine its Projects' unreachability is
// said over the view, as over the Canvas (worfy-project-panel ticket 11).
//
// The header's switch `Transcript | Sequence` (worfy-agent-turn ticket 05, agent-turn/) shows one turn of the Session
// as a sequence diagram in place of the transcript, read from the Session's files; «Compact / Detailed» is hidden meanwhile.
//
// A Session that already has a transcript file — resumed on its Node, or the Orchestrator's saved
// Session after a restart of worfy — shows the turns the file holds first, read as the read-only
// view reads them (ExternalSessionPanel.tsx), and its live events after them, no turn twice
// (src/shared/chat/past-and-live.ts, joinPastAndLive; worfy-daily ticket 22).
//
// A Product Session (a Session Node of kind `product`, worfy-product-session ticket 07) is headed
// «Product Session» and has its own body (ProductSessionPanel.tsx): the Mind map, a divider and the
// chat, with an agents strip in place of the rail and no Binding. As in the owner's prototype (ticket 19),
// its header names the topic and has no Week or «Compact / Detailed», its chat has a
// heading of its own and draws the conversation only, and its input field has no pickers, meter or queue.

export interface SessionViewProps {
  /** The active Project; undefined while there is none. */
  projectId: string | undefined
  projectName: string | undefined
}

/** What `orchestrator.open` answered for a Project: the Orchestrator's Node, or why main refused to start it. */
type OrchestratorStart = { projectId: string; nodeId: string } | { projectId: string; refused: string }

/**
 * The Node of the active Project's Orchestrator, from `orchestrator.open` (main opens it anyway), or
 * the reason main refused, with `retry` to ask again (worfy-project-panel ticket 11).
 * Not on a read-only screen (worfy-link ticket 25): opening it there is a write; ReadOnlyOrchestrator
 * finds its Node in the Layout instead.
 */
function useOrchestratorNode(projectId: string | undefined, readOnly: boolean): { nodeId: string | null; refused: string | null; retry: () => void } {
  const [answer, setAnswer] = useState<OrchestratorStart | null>(null)
  // Each Retry asks again; the effect's own run is the first ask.
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (projectId === undefined || readOnly) return
    let current = true
    void invoke('orchestrator.open', { projectId }).then((result) => {
      if (!current) return
      if (result.ok) setAnswer({ projectId, nodeId: result.value.nodeId })
      else {
        console.error(`orchestrator.open ${projectId} failed:`, result.error)
        setAnswer({ projectId, refused: result.error })
      }
    })
    return () => {
      current = false
    }
  }, [projectId, readOnly, attempt])
  const own = answer !== null && answer.projectId === projectId ? answer : null
  return {
    nodeId: own !== null && 'nodeId' in own ? own.nodeId : null,
    refused: own !== null && 'refused' in own ? own.refused : null,
    retry: () => setAttempt((count) => count + 1),
  }
}

/** The refusal under each other in the middle of the view, as «Starting the Orchestrator…» is. */
const REFUSED_STYLE: CSSProperties = { flexDirection: 'column', gap: 'var(--space-3)', padding: 'var(--space-4)', textAlign: 'center', color: 'var(--text-secondary)' }

/**
 * «Starting the Orchestrator…» once main refused to start it: the reason, which before was only in the console, and
 * Retry, which asks main again (worfy-project-panel ticket 11, story 6 of the spec).
 */
function OrchestratorRefused({ reason, onRetry }: { reason: string; onRetry: () => void }) {
  return (
    <div className="w-session__empty" role="alert" data-testid="orchestrator-start-failed" style={REFUSED_STYLE}>
      <p style={{ margin: 0, maxWidth: 560 }}>
        The Orchestrator did not start: <span data-testid="orchestrator-start-reason">{readableReason(reason)}</span>
      </p>
      <Button variant="primary" onClick={onRetry} data-testid="orchestrator-start-retry">
        Retry
      </Button>
    </div>
  )
}

/**
 * The Session of a Node that did not start: why, and Retry (worfy-polish ticket 568). The input field takes no message
 * meanwhile, so no send tries again; another refusal comes as the reason on main's view.
 */
function NotStarted({ reason, onRetry }: { reason: string; onRetry: () => Promise<{ sessionId: string } | { error: string }> }) {
  const readOnly = useReadOnly()
  const [trying, setTrying] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const retry = () => {
    setTrying(true)
    void onRetry().then((result) => {
      setTrying(false)
      setRefused('error' in result ? result.error : null)
    })
  }
  return (
    <div className="w-session__unseen w-session__not-started" role="alert" data-testid="session-not-started">
      <span>
        The Session did not start: <span data-testid="session-not-started-reason">{refused ?? readableReason(reason)}</span>
      </span>
      <Button data-testid="session-not-started-retry" disabled={trying} {...writeAction(readOnly, retry)}>
        Retry
      </Button>
    </div>
  )
}

/**
 * The Orchestrator of a Project on a read-only screen (worfy-link ticket 25): its Node as the Layout
 * has it, shown as it runs there; nothing is started. Without one, the empty view says why.
 */
function ReadOnlyOrchestrator({ projectId, projectName, hint }: { projectId: string; projectName: string | undefined; hint: string }) {
  const { state, error, readAgain } = useLayout(projectId)
  const node = state?.layout.nodes.find((each) => each.kind === ORCHESTRATOR_KIND)
  const reading = state === undefined && error === undefined
  // One wait: the Layout, and then the history in the SessionPanel.
  const since = useWaitSince(reading || node !== undefined ? projectId : null)
  if (reading) {
    return (
      <div className="w-session__reading" data-testid="session-view-empty">
        <SkeletonMessages what="the messages" since={since} testId="chat-loading" />
      </div>
    )
  }
  if (node === undefined) {
    return (
      <div className="w-session__empty" data-testid="session-view-empty">
        {state === undefined ? <LoadFailed text="The messages were not read" reason={error ?? ''} onRetry={readAgain} /> : `No Orchestrator yet. ${hint}`}
      </div>
    )
  }
  return <SessionPanel projectId={projectId} projectName={projectName} nodeId={node.id} blocks={railBlocks} since={since} />
}

interface SessionPanelProps {
  projectId: string
  projectName: string | undefined
  nodeId: string
  blocks: readonly RailBlock[]
  /** The sections of the Project panel's tab Work; its own (ProjectPanel.tsx, work-sections.ts) by default. */
  workSections?: readonly WorkSection[] | undefined
  /** Opened on a turn (worfy-agent-turn ticket 08): its Sequence view on it, with «Back» where it was opened from. */
  turn?: OpenedTurn | undefined
  /** When the wait for its messages began, if that was before this panel (useWaitSince). */
  since?: number
}

function Interrupt({ onClick, disabled, testId }: { onClick: () => void; disabled: boolean; testId: string }) {
  // On a read-only screen (worfy-link ticket 25) it is inactive, saying why.
  const readOnly = useReadOnly()
  return (
    <button type="button" className="w-session__button" data-testid={testId} disabled={disabled} {...writeAction(readOnly, onClick)}>
      <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
      </svg>
      Interrupt
    </button>
  )
}

/**
 * The header's field «Week»: the share of the week this Session took, in place of its price (worfy-limits-ledger ticket
 * 10, the critic's objection 3) — for every Session, not only the Orchestrator. `≈1.6%` from the Limits ledger
 * (canvas/badges/limits-share.ts), its tokens without an estimate, `—` before the ledger counted a response of it. API
 * dollars only in the tooltip, «API-equivalent» (owner's decision 2026-11-28, Q2 (a)): the Orchestrator's from its
 * CostCounter, another Session's from the ledger; a Codex Session has tokens and no dollars. The Orchestrator's
 * snapshot is read again when a turn ends, as its Node does.
 */
function SessionShare({ projectId, sessionId, vendor, cost }: { projectId: string; sessionId: string | null; vendor: string; cost: number | undefined }) {
  const claude = vendor === UNNAMED_VENDOR
  const { row, calibration } = useSessionLimits(projectId, sessionId)
  useEffect(() => {
    if (cost !== undefined) void refreshLimits(projectId)
  }, [projectId, cost])
  const words = limitsWords(row, calibration, { claude, ...(claude && cost !== undefined ? { dollars: cost } : {}) })
  const lines = words?.lines ?? ['No response of this Session counted yet', ...(claude && cost !== undefined ? [apiDollars(cost)] : [])]
  return (
    <span className="w-session__fact" title={[shareHeading(claude), ...lines].join('\n')}>
      <span className="w-session__fact-label">Week</span>
      <span className="w-mono w-session__cost" data-testid="session-cost" data-share={words?.share ? 'true' : undefined}>
        {words?.amount ?? '—'}
      </span>
      {/* Its words only in a header with room to spare (session.css): the tooltip names the share in full. */}
      <span className="w-session__fact-label w-session__fact-label--share-tail">this session</span>
    </span>
  )
}

/** One Session in full; exported for tests, which pass their own rail blocks. */
export function SessionPanel({ projectId, projectName, nodeId, blocks, workSections, turn, since }: SessionPanelProps) {
  // The Orchestrator's view, or that of a Session worfy runs on a Session Node (ticket 18).
  const orchestrator = useOrchestratorView(nodeId)
  const nodeSession = useSessionNodeView(projectId, nodeId)
  const view = orchestrator ?? nodeSession
  const sessionId = view?.sessionId ?? null
  useShowSession(sessionId)
  const log = useSessionLog(sessionId)
  const live = log.events
  const projects = useProjects()
  const root = projects?.projects.find((project) => project.id === projectId)?.path
  const { state: savedLayout, error: layoutError, readAgain: readLayoutAgain } = useLayout(projectId)
  const savedNode = savedLayout?.layout.nodes.find((node) => node.id === nodeId)
  // The SDK session whose transcript holds the turns before the live events: the one a Session
  // Node resumed, or the one the Orchestrator's Node saved.
  // The Orchestrator's is known before main has a view of it, while its Session starts.
  const transcriptId = (orchestrator !== undefined || savedNode?.kind === ORCHESTRATOR_KIND ? (savedNode ? readOrchestratorData(savedNode.data).sessionId : null) : nodeSession?.sdkSessionId) ?? undefined
  // The transcript opens on its last window; «Load earlier» puts older windows in front (ticket 21).
  const past = useSessionTranscript(root, transcriptId, undefined, live.length > 0)
  // Which past Session this is, if any, the Layout and main's view of the Node say: before that nobody knows of no messages.
  const viewsAnswered = useViewsAnswered(projectId)
  const told = projects !== undefined && savedLayout !== undefined && (view !== undefined || savedNode === undefined || savedNode.kind === ORCHESTRATOR_KIND || viewsAnswered)
  let read: HistoryRead | undefined
  if (root !== undefined && transcriptId !== undefined) read = historyRead(past, root, transcriptId)
  else if (savedLayout === undefined && layoutError !== undefined) read = { state: 'failed', reason: layoutError, retry: readLayoutAgain }
  else if (!told) read = { state: 'reading' }
  // Held here: the Transcript is a new one as the Session's id comes, and the wait for its messages goes on.
  const waitSince = useWaitSince(read?.state === 'reading' ? nodeId : null, since)
  if (read?.state === 'reading') read = { ...read, since: waitSince }
  // The file names the record of each message, for «Fork from here» (fork.ts): its live events get it from there.
  const records = useMemo(() => transcriptRecords(past.events), [past.events])
  const events = useMemo(() => withRecords(joinPastAndLive(past.events, live), records), [past.events, live, records])
  // A window of only the turns since Resume adds no row (the live events show them): read on. The
  // control reads as loading until the last window, so the transcript keeps its row in place.
  const [readingPast, setReadingPast] = useState(false)
  const loadPast = () => {
    if (root === undefined || transcriptId === undefined) return
    const shownPast = () => joinPastAndLive(sessionTranscriptNow(root, transcriptId).events, live).length - live.length
    const start = shownPast()
    setReadingPast(true)
    void loadEarlierUntil(root, transcriptId, () => shownPast() > start).finally(() => setReadingPast(false))
  }
  const pastControl = earlierControl(past, root, transcriptId, undefined, loadPast)
  const earlier = pastControl && { ...pastControl, loading: pastControl.loading || readingPast }
  // Rows are keyed by position (session-log.ts, SessionLog.first): counted back from the live events, so
  // a live event keeps its row as the turns before it grow or shrink.
  const firstIndex = log.first - (events.length - live.length)
  // Of the whole chat, not of this run of worfy alone: ↑ brings back a message sent before a restart too (worfy-polish ticket 524).
  const history = useMemo(() => promptHistory(events), [events])
  const state = view?.state ?? 'starting'
  // A window that opened or reloaded after a request went out asks main for the open ones, so their cards
  // stand in the transcript, a Product Session's chat too (worfy-product-session ticket 30).
  const { unseen, unread } = useWaitingRequests(sessionId, view === undefined ? null : state)
  // A turn waiting for a permission answer still runs: Interrupt refuses the request (ticket 21).
  const busy = state === 'busy' || state === 'needs_permission'
  const { queue } = useSessionControls(sessionId)
  // What waits is known of a live Session alone: a closed one may be a Node whose Continue sends it (view.restart).
  const queued = useMemo(() => (state === 'closed' || queue === null ? null : queue.items.map((item) => typedText(item.text))), [state, queue])
  // The SDK session id: the live id once it is Claude Code's own — a resumed Session's is a temporary
  // `pending-…` until system/init (src/main/agent/session.ts) — else the one the Session resumes.
  const claudeSessionId = sessionId !== null && !sessionId.startsWith('pending-') ? sessionId : (transcriptId ?? null)
  // A view choice of this screen, kept per Session (worfy-ui ticket 25), not one of the agent's picks above.
  const [detailed, setDetailed] = useSessionDetailed({ projectId, nodeId, liveId: sessionId, sessionId: claudeSessionId })
  // The kind of a Session Node: its view's, else the one its Node saved, so the body does not change once the view arrives.
  const savedKind = savedNode?.data.kind
  const product = orchestrator === undefined && (nodeSession?.kind ?? savedKind) === 'product'
  // The Project panel stands by the Layout, not by the Orchestrator's view (worfy-project-panel ticket 03): a Node
  // the Layout names the Orchestrator, so it never stands for a moment beside another Session. Any other Session —
  // by the Layout, or by its view while the Layout is not read — has «← Orchestrator» in its header, but a Product
  // Session (worfy-polish ticket 211): it has no icon for the arrow to stand in place of, and the arrow's room came out
  // of its share of accepted advice, which gives way first and shrank to nothing in a 1160 px window with the sidebar open.
  const orchestratorNode = savedNode?.kind === ORCHESTRATOR_KIND
  const otherSession = savedNode !== undefined ? !orchestratorNode : orchestrator === undefined && nodeSession !== undefined
  const toOrchestrator = otherSession && !product
  const heading = orchestrator !== undefined || nodeSession === undefined ? 'Orchestrator' : product ? 'Product Session' : 'Session'
  // The Vendor whose agent runs the Session, the Orchestrator's too (worfy-multi-vendor ticket 24, worfy-polish ticket
  // 310): its view's, else the one its Node saved, Claude Code for a Node saved without one.
  const savedVendor = typeof savedNode?.data.vendor === 'string' ? savedNode.data.vendor : UNNAMED_VENDOR
  const vendor = view?.vendor ?? savedVendor
  // The Vendor of the conversation the chat shows (claudeSessionId). An Orchestrator that starts on another Vendor shows
  // the one its Node still names, of the Vendor saved with it, until the new one has an id.
  const conversationVendor = orchestratorNode && claudeSessionId !== sessionId ? savedVendor : vendor
  // «orch» is the Orchestrator's alone (worfy-daily ticket 24); any other Session answers by its Vendor's name, «claude» or «codex».
  const assistantLabel = orchestrator !== undefined || orchestratorNode ? 'orch' : vendorLabel(vendor, 'agent')
  const logRef = useRef<HTMLDivElement>(null)
  // Comments on quotes of the agent's messages (worfy-polish ticket 102): kept per SDK session, as its
  // messages are; none on a read-only screen, which has no input field to send them.
  const readOnly = useReadOnly()
  const background = useMoveToBackground({ sessionId, busy, events, liveFrom: events.length - live.length, refusal: readOnly })
  const fork = useFork(projectId, transcriptId)
  // The user's prompts shown: a sent round's comments wait for theirs (QuoteComments.tsx).
  const prompts = useMemo(() => events.flatMap((event) => (event.type === 'notice' && event.kind === 'user' ? [{ text: event.text, at: event.at ?? null }] : [])), [events])
  // Not under an id a starting process has for a moment: a Session resumed keeps them under the id it resumes.
  const quotesOf = sessionId !== null && !isTemporaryId(sessionId) ? sessionId : (transcriptId ?? null)
  const quotesKey = quotesOf === null ? null : quoteKey(projectId, nodeId, quotesOf)
  // Another Session on the Node («New Orchestrator Session»): the comments on code not sent are its to take.
  useEffect(() => {
    if (quotesKey !== null && readOnly === null) bringCode(quotesKey)
  }, [quotesKey, readOnly])
  // Its queue came along: so do the comments of the messages in it.
  useEffect(() => {
    if (quotesKey !== null && readOnly === null && queue !== null) bringWaiting(quotesKey, queue.items.map((item) => typedText(item.text)))
  }, [quotesKey, readOnly, queue])
  const quotes = useQuoteComments({
    storeKey: quotesKey,
    sessionId,
    log: logRef,
    assistant: assistantLabel,
    refusal: readOnly,
    prompts,
  })
  // The files its turns are read from: none before the Vendor named the Session (a `pending-…` id).
  const turnFiles = root === undefined || claudeSessionId === null || claudeSessionId.startsWith('pending-') ? null : { projectRoot: root, sessionId: claudeSessionId, codex: conversationVendor === 'codex' }

  // Starts a Session that was closed, for the message that comes: the Orchestrator after «Stop Sessions and change» of
  // the Project's account, a Session Node after its Close (worfy-polish ticket 539).
  const startClosed = async (): Promise<{ sessionId: string } | { error: string }> => {
    const channel = orchestrator === undefined ? 'sessions.start' : 'orchestrator.open'
    const result = await (orchestrator === undefined ? invoke('sessions.start', { projectId, nodeId }) : invoke('orchestrator.open', { projectId }))
    if (!result.ok) return { error: readableReason(failureReason(channel, result.error)) }
    const { sessionId, error } = result.value
    // The Orchestrator answers a Session that did not start as its view: the reason is on it.
    if (sessionId === null) return { error: error === null ? 'The Session is not running' : readableReason(error) }
    return { sessionId }
  }

  // The transcript shows the message when main gives it to Claude Code (a `prompt` event): at
  // once, or after the running turn when it waits in the queue. The comments of the round go in it,
  // before the field's text (QuoteComments.tsx, compose); they wait for that event to stay as sent
  // quotes, and go back to the tray when the message leaves the queue unsent.
  const send = async (outgoing: OutgoingMessage): Promise<string | null> => {
    if (sessionId === null) return 'The Session is not running'
    // A side question (`/btw`, worfy-polish ticket 181) is no message: the comments of the round wait for the next one.
    const aside = sideQuestionIn(outgoing.text)
    if (aside !== null) {
      const fieldEmpty = () => readDraft(draftKey('chat', projectId, nodeId)) === ''
      return askAside(sideQuestionKey(projectId, nodeId), { sessionId, conversation: claudeSessionId ?? sessionId }, aside, outgoing.attachments.length, fieldEmpty, outgoing.masking)
    }
    // To a live Session the message goes at once.
    if (view?.state !== 'closed') return sendTo(sessionId, outgoing)
    const started = await startClosed()
    return 'error' in started ? started.error : sendTo(started.sessionId, outgoing)
  }

  const sendTo = async (sessionId: string, outgoing: OutgoingMessage): Promise<string | null> => {
    // Without comments the message goes at once, with no wait for main (a command too).
    const composed = quotes.count === 0 ? { message: outgoing, round: [] } : await quotes.compose(outgoing, sessionId)
    if ('error' in composed) return composed.error
    const { text, attachments } = composed.message
    const follow = quotesKey === null ? null : followQuotes(sessionId, quotesKey)
    // The field's Masking choices (worfy-prompt-privacy ticket 06) go with the message as the field gave them.
    const result = await invoke('agent.send', { sessionId, text, ...(attachments.length > 0 ? { attachments } : {}), ...(outgoing.masking === undefined ? {} : { masking: outgoing.masking }), ...(composed.round.length > 0 ? { answerText: true } : {}) }).finally(() => follow?.stop())
    if (!result.ok) return result.error
    // The round waits for the text the agent got, with the values Masking hid as placeholders; an older main does not say it.
    quotes.sent(composed.round, result.value?.text ?? text, follow?.key())
    // An Autopilot command started Autopilot, or was refused, instead of reaching the agent (worfy-flight-recorder ticket 22).
    if (result.value?.autopilot) showToast(chatCommandToast(result.value.autopilot))
    return null
  }

  // A file dropped anywhere on the chat, the transcript too, goes to the input field (worfy-ui ticket 28).
  const input = useRef<MessageInputHandle>(null)
  const drop = useChatDrop(dropRefusal(sessionId, readOnly), (files) => input.current?.drop(files))

  // The header's Interrupt and the input field's: both ask first while background agents or commands work (useInterruptQuestion.tsx).
  const { ask, question } = useInterruptQuestion(sessionId, busy)
  const interrupt = () =>
    ask('Interrupt', (sessionId) => {
      void interruptTurn(sessionId).then((reason) => {
        if (reason !== null) showToast({ kind: reason === NOTHING_TO_INTERRUPT ? 'info' : 'error', key: 'interrupt', text: reason, testId: 'interrupt-toast' })
      })
    })

  // The Session as the Masking store keys its table, for the real values in the chat (worfy-prompt-privacy ticket 08):
  // its Vendor and the Vendor's id of it.
  const masking = claudeSessionId === null || !isVendorId(conversationVendor) ? null : { vendor: conversationVendor, id: claudeSessionId }

  // A round of questions in the chat is a poll (../polls/Poll.tsx), whoever's agent asked it; `whole`: the events begin
  // where the Session does, so a skill not called in them was not called.
  const polls = usePolls({
    events,
    latest: () => withRecords(joinPastAndLive(past.events, sessionId === null ? live : (useSessionLogs.getState().logs[sessionId]?.events ?? live)), records),
    whole: !pastControl && log.first === 0 && (transcriptId === undefined || (past.loaded && past.first <= 0)),
    // Under the id the comments on quotes are kept by. Before a Session has one, its agent has said nothing.
    session: quotesKey,
    sessionId,
    refusal: readOnly ?? (sessionId === null || state === 'closed' || (savedNode !== undefined && isArchived(savedNode)) ? 'Resume this Session to answer' : null),
    queued,
  })
  // Transcript | Sequence (worfy-agent-turn ticket 05): a Product Session's chat has no switch. Its «Show in
  // Transcript», the quote comments and a press in Needs you all bring a row of the Transcript into view. Opened on a
  // turn (Run history, Work track: ticket 08), it shows that turn in Sequence.
  const modes = useSessionMode(usePollJump(polls, quotes, earlier, past), product ? undefined : turn)
  const sequence = !product && modes.mode === 'sequence'

  // ⌘F (worfy-ui ticket 26): the live events and the transcript before them; main searches the part
  // of the file not read yet — only once the window shows a turn from before Resume (pastSettled).
  const beforeResume = useMemo(() => keepsTurnBeforeResume(events.slice(0, events.length - live.length)), [events, live])
  const find = useTranscriptFind({
    events,
    firstIndex,
    compact: !detailed,
    product,
    log: logRef,
    polls,
    source:
      root === undefined || transcriptId === undefined
        ? undefined
        : {
            root,
            sessionId: transcriptId,
            earlier: past.earlier,
            opening: past.opening,
            loadEarlier: () => loadEarlierTranscript(root, transcriptId),
            earlierNow: () => sessionTranscriptNow(root, transcriptId).earlier,
            settled: pastSettled(beforeResume, live.length, past.earlier),
            settle: loadPast,
          },
  })

  // The transcript and the input field: the body of a plain Session, the chat of a Product Session.
  const chat = (
    <MoveToBackgroundContext.Provider value={background}>
    <section className="w-session__main" aria-label="Session" {...drop.handlers}>
      {drop.overlay}
      {/* The chat's own heading in a Product Session, as in the owner's prototype (worfy-product-session ticket 19, Q5). */}
      {product && nodeSession !== undefined ? (
        <div className="w-product__chat-head" data-testid="product-chat-head">
          {/* One line in any column: a narrow one cuts the words with «…», the Vendor tag stays whole (ticket 24). */}
          <span className="w-product__chat-name" data-testid="product-chat-name">
            <span className="w-product__chat-title">Conversation</span> <span className="w-product__chat-who">with the advisor</span>
          </span>
          {/* A small bordered tag, as the prototype has it (ticket 22). */}
          <span className="w-product__chat-vendor">
            <VendorBadge vendor={nodeSession.vendor} muted testId="product-chat-vendor" />
          </span>
        </div>
      ) : null}
      {sequence ? null : <SessionFind find={find} />}
      {/* The Sequence view of a turn in place of the Transcript (worfy-agent-turn ticket 05): the turn is read from the
          Session's files; the Transcript stays mounted, unseen, so it is where the reader left it. */}
      {sequence ? (
        <SequenceView
          events={events}
          earlier={earlier}
          history={read}
          session={turnFiles}
          awaitsFile={turnFiles === null}
          onShowInTranscript={modes.showInTranscript}
          aim={modes.aim}
          onAimed={modes.aimed}
          back={turnBack(projectId, turn)}
        />
      ) : null}
      {/* Another Session gets a fresh log: no row stays opened from the one shown before (rows are keyed by position). */}
      <SentQuotesContext.Provider value={quotes.sentQuotes}>
      <SnippetRuns projectId={projectId} sessionId={claudeSessionId}>
      <PollsContext.Provider value={polls}>
      <div className="w-session__transcript-slot" hidden={sequence}>
      <Transcript
        key={claudeSessionId ?? `node:${nodeId}`}
        events={events}
        firstIndex={firstIndex}
        sessionId={sessionId}
        projectId={projectId}
        assistantLabel={assistantLabel}
        earlier={earlier}
        read={read}
        compact={!detailed}
        find={find.transcript}
        logRef={logRef}
        working={state === 'busy'}
        queued={product ? chatQueue(queue, state) : null}
        narration={product ? (log.narration ?? null) : null}
        jump={modes.jump}
        onJump={modes.onJump}
        onFork={readOnly === null && !product && conversationVendor === UNNAMED_VENDOR ? fork : undefined}
        attachmentLines={vendor !== UNNAMED_VENDOR}
        masking={masking}
        onMasking={find.setMasking}
        sessionDir={sessionDirOf(nodeSession?.cwd, root)}
        epicLinks={orchestratorNode || orchestrator !== undefined}
      />
      </div>
      </PollsContext.Provider>
      </SnippetRuns>
      </SentQuotesContext.Provider>
      {quotes.overlay}
      {/* Main has no open request either: no card to draw, so the chat says what the Session waits for. */}
      {unseen ? (
        <p className="w-session__unseen" role="alert" data-testid="session-request-unseen">
          The Session waits for an answer this window cannot show. Interrupt refuses the request.
        </p>
      ) : unread ? (
        <p className="w-session__unseen" role="alert" data-testid="session-request-unread">
          {REQUEST_UNREAD}
        </p>
      ) : null}
      {sessionId === null && state === 'error' && view?.error ? <NotStarted reason={view.error} onRetry={startClosed} /> : null}
      <MessageInput ref={input} key={nodeId} nodeId={nodeId} draft={draftKey('chat', projectId, nodeId)} sessionId={sessionId} conversation={claudeSessionId} busy={busy} history={history} recipient={heading} product={product} above={<><SideQuestions id={sideQuestionKey(projectId, nodeId)} projectId={projectId} sessionId={sessionId} conversation={claudeSessionId} />{quotes.tray}</>} comments={quotes.count} onSend={send} onInterrupt={interrupt} />
    </section>
    </MoveToBackgroundContext.Provider>
  )

  return (
    <div className={`w-session${product ? ' w-session--product' : ''}`} data-testid="session-view" data-session-id={sessionId ?? undefined} data-node-id={nodeId} data-transcript-events={past.events.length}>
      <header className="w-session__header" data-toast-keep-out="">
        {toOrchestrator ? <ToOrchestrator projectId={projectId} /> : null}
        {/* A Product Session carries the prototype's violet label in place of the icon (worfy-product-session ticket 27);
            another Session's «← Orchestrator» stands where the icon stood, as wide, so the header loses no room. */}
        {product ? (
          <span className="w-session__product-label" title="A Session of the product advisor, not a developer" data-testid="product-session-label">
            Product Session
          </span>
        ) : otherSession ? null : (
          <span className="w-session__icon" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="8" cy="3.5" r="1.75" />
              <circle cx="3.5" cy="12.5" r="1.75" />
              <circle cx="12.5" cy="12.5" r="1.75" />
              <path d="M8 5.25v3M8 8.25L4.5 11M8 8.25l3.5 2.75" />
            </svg>
          </span>
        )}
        <h1 className="w-session__title" title={projectName ? `${heading} · ${projectName}` : heading}>
          {heading}
          {/* A Product Session names the topic its Mind map shows, once there is one (ticket 19, Q3). */}
          {product ? (
            <ProductTopicName projectId={projectId} nodeId={nodeId} fallback={projectName} events={events} />
          ) : projectName ? (
            <>
              <span className="w-session__dot"> · </span>
              {projectName}
            </>
          ) : null}
        </h1>
        {/* Once main's view of a Session Node is here: no Vendor flashes in the Orchestrator's header before its view. */}
        {orchestrator === undefined && nodeSession !== undefined ? (
          <span className="w-session__vendor">
            <VendorBadge vendor={nodeSession.vendor} testId="session-vendor" />
          </span>
        ) : null}
        <SessionStateChip sessionId={sessionId} state={state} error={view?.error} />
        {/* The model, the effort and the permission mode are under the input field only (composer/Pickers.tsx; the owner's
            decision of 2026-12-28, worfy-polish ticket 559). A Product Session's header has no Week or «Compact / Detailed»
            either (ticket 19, Q3), and no layout switch (owner, 2026-11-09, Q3); its advice share brings its own divider, once there is advice. */}
        {product ? null : (
          <>
            <span className="w-session__divider" aria-hidden="true" />
            <SessionShare projectId={projectId} sessionId={claudeSessionId} vendor={vendor} cost={orchestrator?.costUsd} />
          </>
        )}
        {/* The share of the advisor's advice the Product owner accepted (worfy-product-session ticket 14). */}
        {product ? <AcceptedAdvice projectId={projectId} /> : null}
        <span className="w-session__spacer" />
        {/* Transcript | Sequence; «Compact / Detailed» only over the Transcript (worfy-agent-turn ticket 05). */}
        {product ? null : <ViewSwitch mode={modes.mode} onChange={modes.setMode} />}
        {product || sequence ? null : <DetailedButton detailed={detailed} onChange={setDetailed} />}
        <Interrupt testId="session-interrupt" disabled={!busy} onClick={interrupt} />
      </header>
      {product ? (
        <ProductSessionPanel projectId={projectId} nodeId={nodeId} sessionId={sessionId} events={events} busy={busy}>
          {chat}
        </ProductSessionPanel>
      ) : (
        <div className="w-session__body">
          {chat}
          {orchestratorNode ? (
            <ProjectPanel blocks={blocks} workSections={workSections} projectId={projectId} nodeId={nodeId} sessionId={sessionId} claudeSessionId={claudeSessionId} />
          ) : (
            <SessionRail blocks={blocks} projectId={projectId} nodeId={nodeId} sessionId={sessionId} />
          )}
        </div>
      )}
      {question}
    </div>
  )
}

export function SessionView({ projectId, projectName }: SessionViewProps) {
  useEffect(ensureAgentEvents, [])
  // In a window on a Linked machine, over the view, why its Projects cannot be reached now (worfy-project-panel
  // ticket 11): the window may start on the conversation and never show the Canvas, which says it too.
  return (
    <WithMachineNotice testId="session-linked-machine-notice">
      {projectId === undefined ? (
        <div className="w-session__empty" data-testid="session-view-empty">
          No project
        </div>
      ) : (
        // Built anew for each Project: the Ticket open in the panel, the find and the Sequence view are of the one before.
        <ProjectSessionView key={projectId} projectId={projectId} projectName={projectName} />
      )}
    </WithMachineNotice>
  )
}

/** The Session view of a Project under its row of tabs: its last opened Session while that Session's Node is on the Canvas, else its Orchestrator (navigation.ts). */
function ProjectSessionView({ projectId, projectName }: { projectId: string; projectName: string | undefined }) {
  const opened = useOpenedSession(projectId)
  return (
    <SessionTabs projectId={projectId} shown={opened}>
      <ShownSession projectId={projectId} projectName={projectName} opened={opened} />
    </SessionTabs>
  )
}

function ShownSession({ projectId, projectName, opened }: { projectId: string; projectName: string | undefined; opened: OpenedSession | null }) {
  const readOnly = useReadOnly()
  const orchestrator = useOrchestratorNode(projectId, readOnly !== null)
  // The Orchestrator's Node is in the Layout, which the window keeps (canvas/useLayout.ts): its conversation shows at
  // once while main opens it, and «Starting the Orchestrator…» only in a Project that has no such Node yet.
  const saved = useLayout(projectId).state?.layout.nodes.find((node) => node.kind === ORCHESTRATOR_KIND)
  const nodeId = opened !== null ? opened.nodeId : (orchestrator.nodeId ?? (readOnly === null && orchestrator.refused === null ? (saved?.id ?? null) : null))

  if (opened?.external) {
    const { sessionId, agentId } = opened.external
    return <ExternalSessionPanel key={`${opened.nodeId}/${agentId ?? ''}`} projectId={projectId} nodeId={opened.nodeId} sessionId={sessionId} agentId={agentId} blocks={railBlocks} turn={opened.turn} />
  }
  if (nodeId === null && readOnly !== null) return <ReadOnlyOrchestrator projectId={projectId} projectName={projectName} hint={readOnly} />
  if (nodeId === null && orchestrator.refused !== null) return <OrchestratorRefused reason={orchestrator.refused} onRetry={orchestrator.retry} />
  if (nodeId === null) {
    return (
      <div className="w-session__empty" data-testid="session-view-empty">
        Starting the Orchestrator…
      </div>
    )
  }
  return <SessionPanel projectId={projectId} projectName={projectName} nodeId={nodeId} blocks={railBlocks} turn={opened?.turn} />
}
