import { createContext, createElement, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react'
import { typedText } from '../../shared/agent/attachments'
import type { AgentEvent } from '../../shared/agent/events'
import { subagentTypeLabel } from '../../shared/agent/subagent-type'
import { agentStatusLines, statusTracker, type AgentStatus, type AgentStatusLine } from '../../shared/chat/agent-status'
import { askingKey, beforeQuestion, trailingQuestion } from '../../shared/chat/asking'
import { copyText, foldTranscript, ROW_ESTIMATE, rowFor, rowOrder, subagentSteps, type SubagentRun, type SubagentStep, type ToolCall, type TranscriptItem } from '../../shared/chat/fold'
import { parseQuoted } from '../../shared/chat/quote-comments'
import type { NarrationLines, SubagentSteps } from '../../shared/chat/session-log'
import type { StepKind } from '../../shared/chat/steps'
import { compactRows, hookFailed, partRuns, sameWork, workStepOf, type TranscriptRow, type WorkPart, type WorkRow } from '../../shared/chat/work-rows'
import { clipText as clip, hookOutput, toolSummary } from '../../shared/transcript/find'
import { AGENT_TOOLS } from '../../shared/transcript/subagents'
import { visible } from '../../shared/visible'
import type { HistoryRead } from '../claude-home/useClaudeHome'
import { CopyIcons } from '../markdown/CodeBlock'
import { copyAction, ICON } from '../markdown/copy-action'
import { openEpicOverview } from '../epic-overview/open'
import { ChatTables } from '../markdown/DataTable'
import type { EpicLinks } from '../markdown/Markdown'
import { AgentText } from '../polls/Poll'
import { attachChat, CHIPS_AT_END, lightNodes, messageQuote, publishQuotes, transcriptChips, useMindMapFocus, type MessageQuote, type NodeChip, type NodeRef } from '../product/node-chips'
import { NodeChips } from '../product/NodeChips'
import { useProjects } from '../projects/useProjects'
import { HealthHere } from '../settings/OpenHealthCheck'
import { openHealthCheck } from '../settings/settings-window'
import { LoadFailed } from '../theme/kit/Skeleton'
import { Spinner as LoadingRing } from '../theme/kit/Spinner'
import { showToast } from '../toast/toasts'
import { useWorkflow } from '../workflow/useWorkflow'
import { WorkStrip, type OpenSteps } from '../work-strip/WorkStrip'
import { advisorLine } from './advisor-status'
import { AdvisorStatus } from './AdvisorStatus'
import { ChatRead, EarlierRead } from './ChatRead'
import { Narration } from './Narration'
import { formatDuration } from './format'
import { MessageAttachments } from './MessageAttachments'
import { MoveToBackgroundContext } from './move-to-background'
import { MoveRowToBackground } from './MoveToBackground'
import { DontAskAgain } from './DontAskAgain'
import { answeredQuestion, ProductSessionContext, productChatItems, shownInProductChat, type ChatQueue } from './product-session'
import { ResolvedQuestions } from './QuestionCard'
import { QueuedRows } from './QueuedMessages'
import { QuotedPrompt } from './QuotedPrompt'
import { NowContext, rowTimeOf, useRowTime, useToday } from './row-time'
import { DRAW_ALL_UP_TO, FIRST_DRAWN, RowHeights, rowWindow, spanOf, stepOf } from './row-window'
import { RowTime } from './RowTime'
import { rowTypes } from './rows/index'
import { useApprovedCalls, useSubagentSteps } from './store'
import { SubagentStatusLine } from './SubagentStatusLine'
import { clearMatches, extensionTypes, paintMatches, partId, scrollToMatch, type TranscriptFind } from './transcript-find'
import { MaskingContext, maskedText, maskingView, placeholdersIn, questionTexts, unmask, useMaskedValues, type MaskedSessionRef, type MaskingView } from './transcript-view'

// The transcript of one Session: the user's messages, the assistant's text as markdown, thinking
// folded away, tool calls one line each with ✓ or the error, hooks that said something, subagents
// the Session started, and how each turn ended. It gets the Session's events and does not know
// where they come from (fold.ts); a new kind of row is a file in rows/ (rows/index.ts). The
// prompt, hook, subagent and notice rows show when they happened under the label; the answer
// keeps its time in the label's tooltip, as the F mockups draw it (ticket 14). With `compact` (the
// header's «Compact / Detailed», worfy-polish ticket 559) the agent's work between two messages is one line of icons
// (work-rows.ts, ../work-strip/WorkStrip.tsx), and what the agent does now stands on it while it is the last row.
// With `find` (⌘F, worfy-ui ticket 26, transcript-find.ts) the matches are painted, the current one
// is scrolled to, and the folded line or closed row it is in opens. Every row carries its key in
// `data-row` and every searched part its id in `data-find`. In a Product Session's chat
// (ProductSessionContext, worfy-product-session ticket 09) a message carries the chips of the Mind map
// nodes the `mind_map_*` calls after it wrote (../product/node-chips.ts, ticket 22), and a node card's «Show
// in the chat» scrolls to the row with the chip of the call its message came in, marked with `data-shown`.
// That chat draws only the conversation (ticket 19, product-session.ts, productChatItems), with the questions
// answered before Resume as their answered cards (worfy-polish ticket 147): the messages
// are bubbles with the role, the time and their number, as in the owner's prototype; the pointer on a
// message lights the nodes of its chips; while a turn runs, a status line at the end says what the advisor does
// now (advisor-status.ts, ticket 29). With Masking (worfy-prompt-privacy ticket 08) the prompts, answers and thinking
// show the real values behind the placeholders the events carry, from the Session's table (transcript-view.ts), and
// «As the model saw it» above the log shows the placeholders. The agent's last message of a live Session carries «Don't
// ask this again» (DontAskAgain.tsx, worfy-habits ticket 07) when the turn ended with a question after it and the Session
// waits for the owner (asking.ts); no other message does.

export interface TranscriptProps {
  events: readonly AgentEvent[]
  /** Position of `events[0]` in the whole Session, when older events were dropped (store.ts); 0 by default. */
  firstIndex?: number
  /** The live Session the events belong to; null for a transcript read from a file. */
  sessionId?: string | null
  /** The Project whose files relative links in the text open. */
  projectId?: string | undefined
  /** How the assistant's rows are labelled. */
  assistantLabel?: string
  /**
   * «Load earlier» at the top of the log, for a transcript read from its end (ticket 21); none
   * without it, or once the events start at the beginning of the file.
   */
  earlier?: EarlierControl | undefined
  /** The history is read now, or was not read (ChatRead.tsx); without it, a transcript with no rows has no messages. */
  read?: HistoryRead | undefined
  /**
   * The work between two messages — thinking, tool calls, hooks, what Claude Code added — as one line of icons
   * (work-rows.ts, compactRows) in place of a row for each. Every other row is drawn the same either way.
   */
  compact?: boolean | undefined
  /** The matches of the Session view's find bar (transcript-find.ts); none while it is closed. */
  find?: TranscriptFind | undefined
  /** Gets the log element, for find to tell where the reader is. */
  logRef?: RefObject<HTMLDivElement | null> | undefined
  /** The Session runs a turn: a Product Session's chat shows what the advisor does now at its end (tickets 19, 29). */
  working?: boolean | undefined
  /**
   * The Session's queue (product-session.ts, chatQueue): a Product Session's chat draws its messages last,
   * dimmed, with «queued» (ticket 28). A plain Session shows its queue in the input field instead.
   */
  queued?: ChatQueue | null | undefined
  /**
   * The live summary of the running turn (session-log.ts, `narration`; ticket 32): a Product Session's chat shows these
   * lines under the status line while the turn runs. They are no rows of the transcript.
   */
  narration?: NarrationLines | null | undefined
  /**
   * A row to bring into view (worfy-polish ticket 102, QuoteComments.tsx): the agent's text row of a quote's
   * message, or the user's row whose text is a sent message; or the row of a tool call, for «Show in Transcript» of
   * the Sequence view (worfy-agent-turn ticket 05). A row not drawn is drawn first; then `onJump` gets its element.
   * Once per `seq`.
   */
  jump?: TranscriptJump | null | undefined
  onJump?: ((row: HTMLElement, jump: TranscriptJump) => void) | undefined
  /**
   * «Fork from here» on a message (worfy-polish ticket 180, fork.ts): gets the message's transcript record. None — a
   * Session that cannot be forked, a Subagent, a read-only screen — draws no such icon (Copy stays); a Product Session's chat never does.
   */
  onFork?: ((recordUuid: string) => void) | undefined
  /**
   * The prompts of this Session's history keep the lines worfy added for their attachments in the text, as Codex's do
   * (codexTranscript): Copy drops them. Claude Code's are cut when the file is read (src/shared/transcript/parse.ts).
   */
  attachmentLines?: boolean | undefined
  /**
   * The Session as the Masking store keys its table (worfy-prompt-privacy ticket 08, transcript-view.ts): the chat shows
   * the real values in place of the placeholders its events carry, and «As the model saw it» the placeholders. None —
   * a transcript of no known Session — keeps the placeholders.
   */
  masking?: MaskedSessionRef | null | undefined
  /** Gets what the rows show of Masking — the real values or the placeholders — and each change of it: find counts in the same text (worfy-polish ticket 524). */
  onMasking?: ((view: MaskingView) => void) | undefined
  /** The folder the Session runs in, when it is not the Project root: its relative links are files of that folder (Markdown.tsx). */
  sessionDir?: string | undefined
  /**
   * The Session is the Project's Orchestrator (worfy-epic-overview ticket 13): in its answers the name of an Epic of the
   * Project, and `<epic>/<NN>`, is a link that opens the Epic overview (markdown/epic-links.ts). Off for any other Session.
   */
  epicLinks?: boolean | undefined
}

/** What the answers of the Transcript link Epic names with; undefined — they do not. */
const EpicLinksContext = createContext<EpicLinks | undefined>(undefined)

/**
 * Reads the Epics of Project `projectId` from the shared workflow model and hands the Transcript what its answers link
 * them with; undefined while the model has no Epic. Drawn only in the Orchestrator's Transcript, so no other one reads
 * the Project list or the workflow; it draws nothing, so the rows are not drawn anew when it comes. The names keep their
 * Set while they stay the same: a delta of the model that changes a Ticket does not parse the answers again.
 */
function EpicNames({ projectId, onLinks }: { projectId: string; onLinks: (links: EpicLinks | undefined) => void }): null {
  const root = useProjects()?.projects.find((project) => project.id === projectId)?.path
  const { model } = useWorkflow(root)
  const names = model?.epics.map((epic) => epic.epic).join('\n') ?? ''
  const links = useMemo<EpicLinks | undefined>(
    () => (names === '' ? undefined : { epics: new Set(names.split('\n')), open: (epic, ticket) => openEpicOverview(projectId, epic, 'view', ticket) }),
    [projectId, names],
  )
  useEffect(() => {
    onLinks(links)
    return () => onLinks(undefined)
  }, [links, onLinks])
  return null
}

/**
 * What `jump` brings into view: the text row of `anchor` (fold.ts), the last user's row whose text is `prompt`, or the
 * row of the tool call `toolUseId` — its run of calls, or the row of the Subagent it started.
 */
export type TranscriptJump = { seq: number } & (
  | { anchor: string; prompt?: undefined; toolUseId?: undefined }
  | { prompt: string; anchor?: undefined; toolUseId?: undefined }
  | { toolUseId: string; anchor?: undefined; prompt?: undefined }
)

/** Whether `item` is the row `jump` brings into view. */
function jumpsTo(item: TranscriptRow, jump: TranscriptJump): boolean {
  if (jump.anchor !== undefined) return item.kind === 'text' && item.anchor === jump.anchor
  if (jump.prompt !== undefined) return item.kind === 'prompt' && typedText(item.text) === jump.prompt
  const { toolUseId } = jump
  if (item.kind === 'work') return item.parts.some((part) => part.call?.id === toolUseId)
  return (item.kind === 'tools' && item.calls.some((call) => call.id === toolUseId)) || (item.kind === 'subagent' && item.toolUseId === toolUseId)
}

export interface EarlierControl {
  /** Reads the events before the shown ones; the log keeps the row the reader looked at in place. */
  load: () => void
  /** True while they are read. */
  loading: boolean
}

/** The key of the row being drawn (fold.ts): Row writes it in `data-row`. */
const RowKey = createContext<string | undefined>(undefined)

/**
 * What of a row the reader opened (a closed line — a tool call, thinking, hook, notice — or the steps under a line of
 * icons), and what opened it by itself last (Asks.by).
 */
interface Kept<Open> {
  open: Open
  revealed: readonly string[]
}

/** What asks to open a line to `to`: find's current match and the step that went to it (TranscriptFind.seq), or a jump. */
interface Asks<Open> {
  by: string
  to: (now: Open) => Open
}

/**
 * The lines of the transcript as the reader left them, by line id: a row that scrolls out of the
 * drawn part (worfy-ui ticket 22) is drawn again open or closed as it was.
 */
const Lines = createContext<Map<string, Kept<unknown>> | null>(null)

/**
 * What is open of line `id`, `closed` at first. A new one of `asks` opens the line again even after the reader closed it,
 * also a step back to the same match; one seen already does not.
 */
function useKept<Open>(id: string, closed: Open, asks: readonly Asks<Open>[]): [Open, (open: Open) => void] {
  const lines = useContext(Lines)
  const [state, setState] = useState<Kept<Open>>(() => (lines?.get(id) as Kept<Open> | undefined) ?? { open: closed, revealed: [] })
  let shown = state
  const ask = asks.find((each) => !state.revealed.includes(each.by))
  if (ask !== undefined) {
    shown = { open: ask.to(state.open), revealed: asks.map((each) => each.by) }
    setState(shown)
  }
  useEffect(() => {
    lines?.set(id, state)
  }, [lines, id, state])
  return [shown.open, (open) => setState((now) => ({ ...now, open }))]
}

/** Whether the row drawn is the one step opened under a line of icons: its closed line shows its content at once. */
const Alone = createContext(false)

/** What a line opens to in place of its content: a step whose texts are on another Machine (PartRow). Null: its content. */
const Instead = createContext<string | null>(null)

/** Whether line `id` is open; it also opens when find's current match is in it (`reveal`). */
function useLine(id: string, reveal: string | null = null): [boolean, (open: boolean) => void] {
  const alone = useContext(Alone)
  return useKept(alone ? `${id}:alone` : id, alone, reveal === null ? [] : [{ by: reveal, to: () => true }])
}

function Check() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  )
}

function Cross() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  )
}

function Spinner() {
  return (
    <svg className="w-session__spin" width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" strokeOpacity="0.3" />
      <path d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5" />
    </svg>
  )
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg className="w-tr__chevron" data-open={open} width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 3.5L10.5 8 6 12.5" />
    </svg>
  )
}

// The icons under a message (worfy-polish ticket 206). Their clicks are handled once, by the list (Transcript, onAction),
// and their hover by session.css alone: a long transcript gets no function and no listener per message. Constants, so a
// render of the list skips them.
const COPY_ACTION = (
  <button type="button" className="w-icon-action" data-message-action="copy" data-testid="transcript-copy" aria-label="Copy" title="Copy">
    <CopyIcons />
  </button>
)
const FORK_ACTION = (
  <button
    type="button"
    className="w-icon-action"
    data-message-action="fork"
    data-testid="transcript-fork"
    aria-label="Fork from here"
    title="Fork from here: a new Session that continues the conversation from this message"
  >
    <svg {...ICON}>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="11.5" cy="3.5" r="1.5" />
      <circle cx="8" cy="12.5" r="1.5" />
      <path d="M4.5 5v1A2 2 0 0 0 6.5 8h3a2 2 0 0 0 2-2V5M8 8v3" />
    </svg>
  </button>
)

/** The icons under the message `item`: their room is there even when none of them is. */
function MessageActions({ item, lines, fork }: { item: TranscriptItem; lines: boolean; fork: boolean }) {
  return (
    <div className="w-tr__actions">
      {copyText(item, lines) !== '' ? COPY_ACTION : null}
      {fork ? FORK_ACTION : null}
    </div>
  )
}

/**
 * A row with the label column on the left (who wrote it), as in the F mockups. `at` is shown under
 * the label when `time` is `shown`, only in the label's tooltip when it is `tooltip`. The user's
 * row (`labelKind` `user`) is drawn mirrored, at the right edge (worfy-polish ticket 57).
 */
function Row({
  label,
  labelKind,
  at = null,
  time = 'shown',
  children,
  testId,
}: {
  label?: string
  labelKind?: 'user' | 'assistant'
  at?: number | null
  time?: 'shown' | 'tooltip'
  children: ReactNode
  testId: string
}) {
  const rowKey = useContext(RowKey)
  const when = useRowTime(at)
  return (
    <div className={`w-tr__row${labelKind === 'user' ? ' w-tr__row--user' : ''}`} data-testid={testId} data-row={rowKey}>
      <div className={`w-tr__who w-mono${labelKind ? ` w-tr__who--${labelKind}` : ''}`} title={when !== null && time === 'tooltip' ? when.full : undefined}>
        {label !== undefined ? <span className="w-tr__label">{label}</span> : null}
        {when !== null && time === 'shown' ? <RowTime at={at as number} when={when} /> : null}
      </div>
      <div className="w-tr__body">{children}</div>
    </div>
  )
}

/**
 * A message of a Product Session's chat (ticket 19, Q5): a bubble, the owner's at the right edge and the
 * advisor's at the left, under a meta line with the role, the time and the message's number in the chat
 * (ticket 22), as the owner's prototype draws them. Copy is under it (ticket 206).
 */
function Message({ who, item, number, testId, children }: { who: 'you' | 'advisor'; item: TranscriptItem; number: number | undefined; testId: string; children: ReactNode }) {
  const { at } = item
  const rowKey = useContext(RowKey)
  const when = useRowTime(at)
  return (
    <div className={`w-pmsg w-pmsg--${who}`} data-testid={testId} data-row={rowKey} data-who={who}>
      <div className="w-pmsg__meta">
        <span className="w-pmsg__avatar" aria-hidden="true">
          {who === 'you' ? 'Y' : 'A'}
        </span>
        <span data-testid="product-message-role">{who === 'you' ? 'You' : 'Advisor'}</span>
        {when !== null ? (
          <>
            <span aria-hidden="true">·</span>
            <RowTime at={at as number} when={when} />
          </>
        ) : null}
        {number !== undefined ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="w-pmsg__number" data-testid="product-message-number">
              #{number}
            </span>
          </>
        ) : null}
      </div>
      <div className="w-pmsg__bubble" data-testid="product-message-bubble">
        {children}
      </div>
      <MessageActions item={item} lines={false} fork={false} />
    </div>
  )
}

/**
 * The number of each message of a Product Session's chat — the owner's prompts and the advisor's answers —
 * by row key, from 1.
 * shortcut: counts from the first message the transcript holds, so a chat that shows only the tail of a long
 * Session numbers from there and renumbers once earlier rows load; redo when the transcript tells how many
 * messages came before its first event.
 */
function messageNumbers(items: readonly TranscriptItem[]): ReadonlyMap<string, number> {
  const numbers = new Map<string, number>()
  for (const item of items) if (item.kind === 'prompt' || item.kind === 'text') numbers.set(item.key, numbers.size + 1)
  return numbers
}

/** The Mind map nodes of a message's chips, for the light on the pointer; none without chips. */
function refsOf(projectId: string, chips: readonly NodeChip[] | undefined): NodeRef[] | undefined {
  return chips?.map((chip) => ({ projectId, topic: chip.topic, id: chip.node.id }))
}

function json(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    return String(value)
  }
}

/**
 * The status lines of the working Subagents of a live Session (agent-status.ts), by the id their steps name them by:
 * a Claude Code Subagent's Agent call, a Codex Subagent's thread (worfy-agent-activity ticket 04). Empty for a
 * transcript read from a file: a Session worfy does not hold shows its Subagents as before.
 */
const NO_SUBAGENT_LINES: ReadonlyMap<string, AgentStatusLine> = new Map()
const SubagentLines = createContext<ReadonlyMap<string, AgentStatusLine>>(NO_SUBAGENT_LINES)

/** The status line at the end of a live Session's transcript (worfy-agent-activity ticket 03): quieter than the rows. */
const SESSION_LINE = { color: 'var(--text-secondary)', fontSize: 'var(--text-12)' } as const

/**
 * Whether a Session's turn runs: main says `busy` (`working`), or the turn waits for the user's answer to a request
 * (`needs_permission`), which the status knows from the request's event: the Session view passes `busy` only, the state
 * a Product Session's line is shown in.
 */
const turnRuns = (working: boolean, status: AgentStatus): boolean => working || status.waiting.length > 0

/** While a Subagent with a status line runs, «running» gives the line its room, as much as the row can spare. */
const STEP_STATUS = { flex: '0 1 auto', minWidth: 0, maxWidth: '60%' } as const

/** `callId`: the Agent call that started the Subagent, when known; its line is found by it, else by the task's id. */
function SubagentStatus({ run, callId }: { run: SubagentRun; callId?: string | undefined }) {
  const lines = useContext(SubagentLines)
  if (run.status === null) {
    const step = (callId === undefined ? undefined : lines.get(callId)) ?? lines.get(run.taskId)
    if (step !== undefined) {
      return (
        <span className="w-tr__status w-tr__status--working" style={STEP_STATUS}>
          <Spinner />
          <SubagentStatusLine line={step} testId="transcript-subagent-line" />
        </span>
      )
    }
    return (
      <span className="w-tr__status w-tr__status--working">
        <Spinner />
        running
      </span>
    )
  }
  const failed = run.status !== 'completed'
  return (
    <span className={`w-tr__status ${failed ? 'w-tr__status--blocked' : 'w-tr__status--done'}`}>
      {failed ? <Cross /> : <Check />}
      {run.status}
    </span>
  )
}

/**
 * The latest events of each working Subagent of a live Session (session-log.ts, `steps`; worfy-agent-activity ticket 05): a
 * working Subagent's row opens into its steps. Null for a transcript read from a file: its Subagent rows are as they were.
 */
const SubagentStepsOf = createContext<SubagentSteps | null>(null)

/** Whether `run` is a working Subagent of a live Session: its row opens into its steps until it ends. */
function useWorking(run: SubagentRun | null): boolean {
  return useContext(SubagentStepsOf) !== null && run !== null && run.status === null
}

const STEP_STYLES = {
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2, fontSize: 'var(--text-12)' },
  step: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 },
  time: { flex: 'none', fontVariantNumeric: 'tabular-nums' },
  text: { flex: '0 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  toggle: { fontFamily: 'inherit', color: 'var(--text)', textAlign: 'left', cursor: 'pointer' },
} as const

/** How a step ended, by its icon and in words for a screen reader: an icon of its own shape for each, not a colour alone. */
function StepOutcome({ outcome }: { outcome: SubagentStep['outcome'] }) {
  if (outcome === 'running') {
    return (
      <span className="w-tr__status w-tr__status--working" role="img" aria-label="running">
        <Spinner />
      </span>
    )
  }
  return (
    <span className={`w-tr__status ${outcome === 'error' ? 'w-tr__status--blocked' : 'w-tr__status--ready'}`} role="img" aria-label={outcome}>
      {outcome === 'error' ? <Cross /> : <Check />}
    </span>
  )
}

/** The mark of a call Auto-approval All said "yes" to (worfy-polish ticket 497); `count`: of how many, on a line that stands for several. */
function ApprovedMark({ count }: { count?: number }) {
  return (
    <span className="w-tr__muted" style={{ flex: 'none' }} title={`Auto-approval All said yes to ${count === undefined ? 'this call' : count === 1 ? 'one call here' : `${count} calls here`}`} data-testid="tool-approved">
      {count === undefined ? '' : `${count} `}auto-approved
    </span>
  )
}

function StepRow({ step, approved }: { step: SubagentStep; approved: boolean }) {
  // Steps come seconds apart: the clock with seconds, the date and all in the tooltip.
  const when = rowTimeOf(step.at, step.at ?? 0)
  return (
    <li style={STEP_STYLES.step} data-testid="transcript-subagent-step" data-outcome={step.outcome}>
      <time className="w-tr__muted w-mono" style={STEP_STYLES.time} dateTime={step.at === null ? undefined : new Date(step.at).toISOString()} title={when?.full} data-testid="transcript-subagent-step-time">
        {when === null ? '' : when.full.slice(-8)}
      </time>
      <span className="w-mono" style={STEP_STYLES.text} title={step.text} data-testid="transcript-subagent-step-text">
        {step.text}
      </span>
      {approved ? <ApprovedMark /> : null}
      <StepOutcome outcome={step.outcome} />
    </li>
  )
}

/** The latest steps of a working Subagent, live; found as its line is, by its Agent call, else by its task. */
function SubagentStepList({ id, run, callId }: { id: string; run: SubagentRun; callId?: string | undefined }) {
  const steps = useContext(SubagentStepsOf)
  const own = (callId === undefined ? undefined : steps?.[callId]) ?? steps?.[run.taskId]
  const shown = useMemo(() => subagentSteps(own ?? []), [own])
  return (
    <ol id={id} style={STEP_STYLES.list} data-testid="transcript-subagent-steps">
      {shown.length === 0 ? <li className="w-tr__muted">No steps yet</li> : shown.map((step) => <StepRow key={step.id} step={step} approved={run.approved?.calls.includes(step.id) === true} />)}
    </ol>
  )
}

/**
 * A Subagent's row whose call is not among the events. While the Subagent works in a live Session, the row is a line
 * that opens into its steps; once it ended, the plain row it always was (worfy-agent-activity ticket 05).
 */
function SubagentRow({ item, findId }: { item: Extract<TranscriptItem, { kind: 'subagent' }>; findId: string | undefined }) {
  const working = useWorking(item.run)
  const [open, setOpen] = useLine(`${item.key}:steps`)
  const stepsId = useId()
  const head = (
    <>
      <span className="w-tr__tool-name">Subagent</span>
      {item.run.subagentType ? (
        <span className="w-mono w-tr__muted" title={item.run.subagentType} data-testid="transcript-subagent-type">
          {subagentTypeLabel(item.run.subagentType)}
        </span>
      ) : null}
      <span className="w-tr__tool-summary" data-find={findId}>
        {item.run.description ?? item.run.taskId}
      </span>
      {item.run.approved === undefined ? null : <ApprovedMark count={item.run.approved.count} />}
      <SubagentStatus run={item.run} callId={item.toolUseId} />
    </>
  )
  return (
    <Row at={item.at} testId="transcript-subagent">
      {working ? (
        <>
          <button type="button" className="w-tr__chip-row" style={STEP_STYLES.toggle} aria-expanded={open} aria-controls={open ? stepsId : undefined} onClick={() => setOpen(!open)} data-testid="transcript-subagent-toggle">
            <Chevron open={open} />
            {head}
          </button>
          {open ? (
            <div className="w-tr__tool-details">
              <SubagentStepList id={stepsId} run={item.run} callId={item.toolUseId} />
            </div>
          ) : null}
        </>
      ) : (
        <div className="w-tr__chip-row">{head}</div>
      )}
    </Row>
  )
}

function ToolStatus({ call }: { call: ToolCall }) {
  if (call.subagent) return <SubagentStatus run={call.subagent} callId={call.id} />
  if (call.result === null) {
    return (
      <span className="w-tr__status w-tr__status--working" data-testid="tool-running">
        <Spinner />
        running
      </span>
    )
  }
  return call.result.isError ? (
    <span className="w-tr__status w-tr__status--blocked" data-testid="tool-error">
      <Cross />
      error
    </span>
  ) : (
    <span className="w-tr__status w-tr__status--ready" data-testid="tool-ok" aria-label="succeeded">
      <Check />
    </span>
  )
}

function ToolRow({ call, row }: { call: ToolCall; row: string }) {
  const [closedOpen, setClosedOpen] = useLine(`${row}:${call.id}`)
  // While its Subagent works, the Agent call's line opens into its steps, its own state: once it ended, the row is
  // closed and opens as it did before (worfy-agent-activity ticket 05).
  const [stepsOpen, setStepsOpen] = useLine(`${row}:${call.id}:steps`)
  const working = useWorking(call.subagent) && AGENT_TOOLS.has(call.name)
  const open = working ? stepsOpen : closedOpen
  const setOpen = working ? setStepsOpen : setClosedOpen
  const stepsId = useId()
  const summary = call.subagent?.description ?? toolSummary(call.input)
  const instead = useContext(Instead)
  return (
    <div className="w-tr__tool" data-testid="tool-call" data-tool={call.name}>
      <div className="w-tr__tool-head">
        <button type="button" className="w-tr__tool-line" aria-expanded={open} aria-controls={working && open ? stepsId : undefined} onClick={() => setOpen(!open)}>
          <Chevron open={open} />
          <span className="w-tr__tool-name" data-find={partId(row, `${call.id}:name`)}>
            {call.name}
          </span>
          <span className="w-tr__tool-summary w-mono" title={summary} data-find={partId(row, `${call.id}:line`)}>
            {summary}
          </span>
          {call.approved === true ? <ApprovedMark /> : null}
          {call.subagent?.approved === undefined ? null : <ApprovedMark count={call.subagent.approved.count} />}
          <ToolStatus call={call} />
        </button>
        <MoveRowToBackground id={call.id} />
      </div>
      {open && instead !== null ? (
        <div className="w-tr__tool-details w-tr__muted">{instead}</div>
      ) : open ? (
        <div className="w-tr__tool-details">
          {working && call.subagent !== null ? <SubagentStepList id={stepsId} run={call.subagent} callId={call.id} /> : null}
          <pre className="w-tr__pre w-mono">{clip(json(call.input))}</pre>
          {call.result ? <pre className={`w-tr__pre w-mono${call.result.isError ? ' w-tr__pre--error' : ''}`}>{clip(call.result.content)}</pre> : null}
          {call.subagent?.summary ? <pre className="w-tr__pre w-mono">{clip(call.subagent.summary)}</pre> : null}
        </div>
      ) : null}
    </div>
  )
}

function Disclosure({ summary, children, testId, reveal = null }: { summary: ReactNode; children: ReactNode; testId: string; reveal?: string | null }) {
  // One closed line per row (thinking, hook, notice).
  const [open, setOpen] = useLine(`${useContext(RowKey) ?? ''}:fold`, reveal)
  const instead = useContext(Instead)
  return (
    <div className="w-tr__fold" data-testid={testId}>
      <button type="button" className="w-tr__fold-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Chevron open={open} />
        {summary}
      </button>
      {open ? <div className={`w-tr__fold-body${instead === null ? '' : ' w-tr__muted'}`}>{instead ?? children}</div> : null}
    </div>
  )
}

/**
 * A notice of worfy's own that stands as a block: its heading, its lines and the buttons under it — "Open Health"
 * and "Copy details" (a Claude Session whose Harness did not load, worfy-harness-guarantees ticket 07). In a window on
 * a Linked machine a line names that Machine in place of "Open Health" (HealthHere).
 */
function NoticeBlock({ title, text, action, details, find }: { title: string; text: string; action: 'open-health-check' | 'open-health' | undefined; details: string | undefined; find: string }) {
  const copy = (): void => {
    if (details === undefined) return
    void globalThis.navigator?.clipboard
      ?.writeText(details)
      .then(() => showToast({ kind: 'success', key: 'notice-details-copied', text: 'Copied the details' }))
      .catch((error: unknown) => console.error('[notice] copy failed', error))
  }
  return (
    <div className="w-tr__notice w-tr__notice--block" role="status" data-testid="notice-block">
      <div className="w-tr__notice-title">{title}</div>
      <div data-find={find}>{text}</div>
      <div className="w-tr__notice-actions">
        {action !== undefined ? (
          <HealthHere>
            <button type="button" className="w-link w-tr__notice-link" data-testid="notice-open-health" onClick={openHealthCheck}>
              Open Health
            </button>
          </HealthHere>
        ) : null}
        {details !== undefined ? (
          <button type="button" className="w-link w-tr__notice-link" data-testid="notice-copy-details" onClick={copy}>
            Copy details
          </button>
        ) : null}
      </div>
    </div>
  )
}

function ResultRow({ event }: { event: Extract<AgentEvent, { type: 'result' }> }) {
  if (event.interrupted) {
    return (
      <Row testId="transcript-interrupted">
        <span className="w-tr__marker w-tr__marker--blocked">
          <Cross />
          Interrupted
        </span>
      </Row>
    )
  }
  if (event.isError) {
    return (
      <Row testId="transcript-turn-error">
        <div className="w-tr__error">
          <Cross />
          <span>{event.error ?? event.subtype}</span>
        </div>
      </Row>
    )
  }
  return (
    <Row testId="transcript-turn-done">
      <span className="w-tr__marker">
        <Check />
        Turn finished · <span className="w-mono">{formatDuration(event.durationMs)}</span>
      </span>
    </Row>
  )
}

/**
 * The attributes that let a quote of an agent's text be commented on (QuoteComments.tsx): the message's
 * anchor and its time. None for a block still streaming, for Claude Code's own text, or for one with no message id.
 */
function quoteTarget(item: Extract<TranscriptItem, { kind: 'text' }>): Record<string, string> {
  if (item.streaming || item.synthetic || item.anchor === undefined) return {}
  return { 'data-quote-anchor': item.anchor, ...(item.at === null ? {} : { 'data-quote-at': String(item.at) }) }
}

/** The find id of a part of the row being drawn, and the token that opens its closed line when find's match is in it. */
interface RowFind {
  find: (part: string) => string
  reveal: string | null
}

function ThinkingRow({ item, find, reveal }: { item: Extract<TranscriptItem, { kind: 'thinking' }> } & RowFind) {
  const { shown } = useContext(MaskingContext)
  return (
    <Row testId="transcript-thinking">
      <Disclosure testId="thinking" reveal={reveal} summary={<span className="w-tr__muted">{item.streaming ? 'Thinking…' : 'Thinking'}</span>}>
        <div className="w-tr__thinking" data-find={find('thinking')}>
          {maskedText(item.text, shown)}
        </div>
      </Disclosure>
    </Row>
  )
}

function HookRow({ item, find, reveal }: { item: Extract<TranscriptItem, { kind: 'hook' }> } & RowFind) {
  const { event } = item
  const failed = hookFailed(event)
  // A Codex Stop hook while it runs (the Harness's runs the gate): the turn waits for it after the answer.
  const running = event.outcome === 'running'
  const output = useContext(Instead) ?? hookOutput(event)
  const line = (
    <span className="w-tr__hook-line">
      {running ? (
        <span className="w-tr__status w-tr__status--working" data-testid="hook-running">
          <Spinner />
        </span>
      ) : (
        <span className={failed ? 'w-tr__status--blocked' : 'w-tr__status--ready'}>{failed ? <Cross /> : <Check />}</span>
      )}
      <span className="w-tr__tool-name">{event.hookEvent} hook</span>
      <span className="w-mono w-tr__muted" data-find={find('hook-name')}>
        {event.hookName}
      </span>
      <span className="w-mono w-tr__muted">{event.exitCode !== null ? `exit ${event.exitCode}` : event.outcome}</span>
    </span>
  )
  return (
    <Row at={item.at} testId="transcript-hook">
      {output === '' ? (
        <div className="w-tr__chip-row">{line}</div>
      ) : (
        <Disclosure testId="hook" summary={line} reveal={reveal}>
          <pre className="w-tr__pre w-mono" data-find={find('hook-output')}>
            {clip(output)}
          </pre>
        </Disclosure>
      )}
    </Row>
  )
}

/** A text Claude Code put into the conversation by itself. */
function AddedRow({ item, find, reveal }: { item: Extract<TranscriptItem, { kind: 'notice' }> } & RowFind) {
  return (
    <Row at={item.at} testId="transcript-notice">
      <Disclosure testId="notice" summary={<span className="w-tr__muted">Added by Claude Code</span>} reveal={reveal}>
        <pre className="w-tr__pre w-mono" data-find={find('notice')}>
          {clip(item.text)}
        </pre>
      </Disclosure>
    </Row>
  )
}

/**
 * A step of a line of icons as its row in «Detailed», here and in the chat of the Assistant. `row`: the key of the line,
 * which names the call's parts for find. `instead`: what it opens to when its content is not here.
 */
export function PartRow({ part, row, reveal, alone, instead = null }: { part: WorkPart; row: string; reveal: string | null; alone: boolean; instead?: string | null }) {
  const find = (name: string): string => partId(part.key, name)
  const { item } = part
  return (
    <Alone.Provider value={alone}>
      <Instead.Provider value={instead}>
        <RowKey.Provider value={part.key}>
          {part.call !== undefined ? (
            <Row testId="transcript-tools">
              <div className="w-tr__tools">
                <ToolRow call={part.call} row={row} />
              </div>
            </Row>
          ) : item?.kind === 'thinking' ? (
            <ThinkingRow item={item} find={find} reveal={reveal} />
          ) : item?.kind === 'hook' ? (
            <HookRow item={item} find={find} reveal={reveal} />
          ) : item?.kind === 'notice' ? (
            <AddedRow item={item} find={find} reveal={reveal} />
          ) : null}
        </RowKey.Provider>
      </Instead.Provider>
    </Alone.Provider>
  )
}

/** What opens a step of a line by itself: the step, and a name that is new each time it is asked for. */
interface StepReveal {
  part: string
  by: string
  /** That one step, not all its icon stands for. */
  only?: true
}

/** The steps of `row` to open: the one `jump` goes to («Show in Transcript»), the one with find's current match. */
function stepReveals(row: WorkRow, { jump, find }: TranscriptProps): StepReveal[] {
  const reveals: StepReveal[] = []
  const called = jump?.toolUseId === undefined ? undefined : row.parts.find((part) => part.call?.id === jump.toolUseId)
  if (called !== undefined) reveals.push({ part: called.key, by: `jump#${jump!.seq}`, only: true })
  const current = find?.current
  if (current?.row === row.key && current.reveal?.startsWith('step:') === true) reveals.push({ part: current.reveal.slice('step:'.length), by: `${current.part}#${current.occurrence}#${find!.seq}` })
  return reveals
}

/**
 * The agent's work between two messages as one line of icons (../work-strip/WorkStrip.tsx). `line`: what the agent does
 * now, when this is the last row of a running turn; `turn`: whether it is of a turn that runs. Drawn again only when its
 * steps or one of those change: the transcript is folded anew on each event of a turn.
 */
const Work = memo(
  function Work({ row, reveals, line, turn }: { row: WorkRow; reveals: readonly StepReveal[]; line: AgentStatusLine | null; turn: boolean }) {
    const [open, setOpen] = useKept<OpenSteps>(`${row.key}:work`, null, reveals.map(({ part, by, only }) => ({ by, to: (now) => (now === 'all' ? now : { id: part, ...(only && { only }) }) })))
    const last = row.parts.at(-1)
    // «Thinking…» of the line is the step of thinking when that came, and an icon of its own until it does.
    const thinks = line?.key.startsWith('thinking') === true
    const byId = new Map(row.parts.map((part) => [part.key, part]))
    const steps = row.parts.map((part) => workStepOf(part, partRuns(part, turn) || (part === last && thinks && part.item?.kind === 'thinking')))
    const coming: StepKind | undefined = thinks && last?.item?.kind !== 'thinking' ? 'thinking' : undefined
    const approved = steps.filter((step) => step.note !== undefined).length
    // Which of these can be moved the button itself knows: the first runs, those after it may wait for it.
    const unanswered = row.parts.flatMap(({ call }) => (call?.result === null ? [call.id] : []))
    return (
      <Row at={row.at} testId="transcript-work">
        <WorkStrip
          steps={steps}
          draw={({ id }, alone) => <PartRow part={byId.get(id)!} row={row.key} reveal={reveals.find((each) => each.part === id)?.by ?? null} alone={alone} />}
          ms={row.from === null || row.to === null ? null : row.to - row.from}
          open={open}
          onOpen={setOpen}
          {...(line === null ? {} : { now: <SubagentStatusLine line={line} testId="session-status-line" />, coming })}
          aside={
            <>
              {unanswered.map((id) => (
                <MoveRowToBackground key={id} id={id} />
              ))}
              {approved === 0 ? null : <ApprovedMark count={approved} />}
            </>
          }
        />
      </Row>
    )
  },
  (before, after) =>
    before.reveals.length === after.reveals.length &&
    before.reveals.every(({ by }, at) => by === after.reveals[at]!.by) &&
    before.turn === after.turn &&
    before.line?.key === after.line?.key &&
    before.line?.text === after.line?.text &&
    before.line?.since === after.line?.since &&
    sameWork(before.row, after.row),
)

/** What a poll of the message is known by; none while it is being written, and for Claude Code's own text (../polls/Poll.tsx). */
const pollAnchor = (item: Extract<TranscriptItem, { kind: 'text' }>): string | undefined => (item.streaming || item.synthetic ? undefined : item.anchor)

function Item({ item, props, product, number, asking = false, line = null, turn = false }: { item: TranscriptRow; props: TranscriptProps; product: boolean; number?: number; asking?: boolean; line?: AgentStatusLine | null; turn?: boolean }) {
  const assistant = props.assistantLabel ?? 'claude'
  // The real values of Masking in place of the placeholders, unless «As the model saw it» is on (transcript-view.ts).
  const { shown, rehypePlugins } = useContext(MaskingContext)
  // The Orchestrator's answers link the names of the Project's Epics (ticket 13); undefined in any other Session.
  const epicLinks = useContext(EpicLinksContext)
  const current = props.find?.current
  // What find's current match opens in this row: its closed line.
  const reveal = current !== undefined && current !== null && current.row === item.key && current.reveal === 'fold' ? `${current.part}#${current.occurrence}#${props.find?.seq ?? 0}` : null
  // The same for a folded poll (../polls/Poll.tsx).
  const inPoll = current?.row === item.key && current.reveal === 'poll' ? `${current.part}#${current.occurrence}#${props.find?.seq ?? 0}` : null
  const find = (part: string): string => partId(item.key, part)
  // A message with comments on quotes draws its quote blocks (worfy-polish ticket 102).
  const quoted = item.kind === 'prompt' ? parseQuoted(item.text) : null
  if (product && item.kind === 'prompt') {
    return (
      <Message who="you" item={item} number={number} testId="transcript-prompt">
        {quoted !== null ? (
          <QuotedPrompt text={item.text} parsed={quoted} attachments={item.attachments} assistant="advisor" find={find('prompt')} />
        ) : item.text !== '' || item.attachments.length === 0 ? (
          <div className="w-pmsg__text" data-find={find('prompt')}>
            {maskedText(item.text, shown)}
          </div>
        ) : null}
        {quoted !== null ? null : <MessageAttachments attachments={item.attachments} />}
      </Message>
    )
  }
  if (product && item.kind === 'tools') {
    // productChatItems keeps only the questions answered before Resume (worfy-polish ticket 147): each as its answered card.
    return (
      <>
        {item.calls.map((call) => {
          const asked = answeredQuestion(call)
          return asked === null ? null : <ResolvedQuestions key={call.id} requestId={asked.toolUseId} questions={asked.questions} answers={asked.answers} outcome="answered" />
        })}
      </>
    )
  }
  if (product && item.kind === 'text') {
    return (
      <Message who="advisor" item={item} number={number} testId="transcript-text">
        <div data-streaming={item.streaming || undefined} data-find={find('text')} {...quoteTarget(item)}>
          <ChatTables streaming={item.streaming} asWritten={props.find !== undefined}>
            <AgentText text={item.text} poll={pollAnchor(item)} find={find} reveal={inPoll} projectId={props.projectId} sessionDir={props.sessionDir} breaks runId={item.anchor} rehypePlugins={rehypePlugins} />
          </ChatTables>
        </div>
      </Message>
    )
  }
  const fork = props.onFork !== undefined && (item.kind === 'prompt' || item.kind === 'text') && item.recordUuid !== undefined
  switch (item.kind) {
    case 'prompt':
      return (
        <Row label="you" labelKind="user" at={item.at} testId="transcript-prompt">
          {quoted !== null ? (
            <QuotedPrompt text={item.text} parsed={quoted} attachments={item.attachments} assistant={assistant} find={find('prompt')} />
          ) : (
            <>
              {item.text !== '' || item.attachments.length === 0 ? (
                <div className="w-tr__prompt" data-find={find('prompt')}>
                  {maskedText(item.text, shown)}
                </div>
              ) : null}
              <MessageAttachments attachments={item.attachments} />
            </>
          )}
          <MessageActions item={item} lines={props.attachmentLines === true} fork={fork} />
        </Row>
      )
    case 'text':
      return (
        // The F mockups show no time on the answer: it stays in the label's tooltip.
        <Row label={item.synthetic ? 'claude code' : assistant} labelKind="assistant" at={item.at} time="tooltip" testId="transcript-text">
          <div className={item.synthetic ? 'w-tr__synthetic' : undefined} data-streaming={item.streaming || undefined} data-find={find('text')} {...quoteTarget(item)}>
            <ChatTables streaming={item.streaming} asWritten={props.find !== undefined}>
              <AgentText text={item.text} poll={pollAnchor(item)} find={find} reveal={inPoll} projectId={props.projectId} sessionDir={props.sessionDir} breaks runId={item.anchor} rehypePlugins={rehypePlugins} epicLinks={epicLinks} />
            </ChatTables>
          </div>
          <MessageActions item={item} lines={props.attachmentLines === true} fork={fork} />
          {asking ? <DontAskAgain projectId={props.projectId} question={trailingQuestion(item.text) ?? ''} context={beforeQuestion(item.text)} /> : null}
        </Row>
      )
    case 'work':
      return <Work row={item} reveals={stepReveals(item, props)} line={line} turn={turn} />
    case 'thinking':
      return <ThinkingRow item={item} find={find} reveal={reveal} />
    case 'tools':
      return (
        <Row testId="transcript-tools">
          <div className="w-tr__tools">
            {item.calls.map((call) => (
              <ToolRow key={call.id} call={call} row={item.key} />
            ))}
          </div>
        </Row>
      )
    case 'subagent':
      return <SubagentRow item={item} findId={item.run.description === null ? undefined : find('subagent')} />
    case 'hook':
      return <HookRow item={item} find={find} reveal={reveal} />
    case 'notice':
      if (item.noticeKind === 'synthetic') return <AddedRow item={item} find={find} reveal={reveal} />
      return (
        <Row at={item.at} testId="transcript-notice">
          {item.title !== undefined ? (
            <NoticeBlock title={item.title} text={item.text} action={item.action} details={item.details} find={find('notice')} />
          ) : (
            <div className={`w-tr__notice${item.noticeKind === 'local_command' ? ' w-mono' : ''}`} data-find={find('notice')}>
              {item.text}
              {item.action === 'open-health-check' ? (
                <>
                  {' '}
                  <HealthHere>
                    <button type="button" className="w-link w-tr__notice-link" data-testid="notice-open-health-check" onClick={openHealthCheck}>
                      Open Health check
                    </button>
                  </HealthHere>
                </>
              ) : null}
            </div>
          )}
        </Row>
      )
    case 'approved-write': {
      const path = visible(item.path)
      return (
        <Row at={item.at} testId="transcript-approved-write">
          <div className="w-tr__chip-row">
            <span className="w-tr__tool-name">{item.tool}</span>
            <span className="w-tr__tool-summary w-mono" title={path}>
              {path}
            </span>
            <ApprovedMark />
          </div>
        </Row>
      )
    }
    case 'result':
      return <ResultRow event={item.event} />
    case 'error':
      return (
        <Row testId="transcript-error">
          <div className="w-tr__error">
            <Cross />
            <span data-find={find('error')}>{item.text}</span>
          </div>
        </Row>
      )
    case 'extension': {
      // The registry is fixed at build time (rows/index.ts), so the component never changes between renders.
      const row = rowTypes.get(item.event.type)
      return row ? createElement(row, { event: item.event, sessionId: props.sessionId ?? null, projectId: props.projectId }) : null
    }
  }
}

// ── drawing only the rows around the visible part (worfy-ui ticket 22) ─────────

/** Where the reader is: at the bottom of the log, or row `key` with its top `offset` px below the top of the visible part. */
type Position = { bottom: true } | { bottom: false; key: string; offset: number }
const BOTTOM: Position = { bottom: true }

/**
 * The part of the rows drawn: from row `from` to row `to` (null: to the last), and the height of
 * each space that stands for rows not drawn, by the key of the drawn row after it ('' for the last).
 */
interface Drawn {
  from: string
  to: string | null
  /** How many rows; where they start when `from` is gone (the cap of the events dropped it). */
  count: number
  spaces: Readonly<Record<string, number>>
}

function sameDrawn(a: Drawn | null, b: Drawn): boolean {
  if (a === null || a.from !== b.from || a.to !== b.to || a.count !== b.count) return false
  const keys = Object.keys(b.spaces)
  return keys.length === Object.keys(a.spaces).length && keys.every((key) => Math.abs((a.spaces[key] ?? Number.NaN) - b.spaces[key]!) < 1)
}

/**
 * The rows drawn, in order: [start, end), and the rows of `pinned` outside it — an open permission
 * or question card keeps what the reader picked and typed while they scroll away from it.
 */
function drawnIndices(n: number, start: number, end: number, pinned: readonly number[]): number[] {
  const rows: number[] = []
  for (const row of pinned) if (row < start) rows.push(row)
  for (let row = start; row < end; row += 1) rows.push(row)
  for (const row of pinned) if (row >= end && row < n) rows.push(row)
  return rows
}

/** The rows of the open permission and question cards of a live Session (rows/PermissionRequest.tsx, rows/QuestionRequest.tsx). */
function openRequests(items: readonly TranscriptRow[], events: readonly AgentEvent[], sessionId: string | null): number[] {
  if (sessionId === null) return []
  const resolved = new Set<string>()
  for (const event of events) if (event.type === 'permission_resolved' || event.type === 'question_resolved') resolved.add(event.requestId)
  const rows: number[] = []
  items.forEach((item, row) => {
    if (item.kind !== 'extension') return
    const { event } = item
    if ((event.type === 'permission_request' || event.type === 'question_request') && !resolved.has(event.requestId)) rows.push(row)
  })
  return rows
}

/** The rows of the log as drawn: each row's element and key, in order. */
const drawnRows = (log: HTMLElement): HTMLElement[] => Array.from(log.querySelectorAll<HTMLElement>(':scope > [data-item]'))

/** The first row of the log the reader sees, and how far below the top of the log it is. */
function firstVisibleRow(log: HTMLElement): { row: HTMLElement; offset: number } | null {
  const top = log.getBoundingClientRect().top
  for (const row of drawnRows(log)) {
    const box = row.getBoundingClientRect()
    if (box.bottom > top) return { row, offset: box.top - top }
  }
  return null
}

/** How long «Jump to latest» goes down, ms, and how many screens of the log it goes through at most. */
const JUMP_MS = 250
const JUMP_SCREENS = 2
const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** How far the reader is above the bottom of the log, px. */
const aboveBottom = (log: HTMLElement): number => log.scrollHeight - log.scrollTop - log.clientHeight

export function Transcript(props: TranscriptProps) {
  const { events, firstIndex = 0, earlier, read, compact = false, find, logRef, sessionId = null, working = false, queued = null, narration = null, jump = null, onJump } = props
  const inProduct = useContext(ProductSessionContext)
  // «Move to background» on the rows of running calls (worfy-polish ticket 205).
  const background = useContext(MoveToBackgroundContext)
  // The calls Auto-approval All let through stand beside the events in the store (worfy-polish ticket 497).
  const approved = useApprovedCalls(sessionId)
  const folded = useMemo(() => foldTranscript(events, extensionTypes, firstIndex, approved), [events, firstIndex, approved])
  // A Product Session's chat draws the conversation only; the rows are folded as for any Session.
  const said = useMemo(() => (inProduct ? productChatItems(folded) : folded), [inProduct, folded])
  // The rows drawn: with `compact` the work between two messages is one of them.
  const items = useMemo<readonly TranscriptRow[]>(() => (compact && !inProduct ? compactRows(said) : said), [compact, inProduct, said])
  const index = useMemo(() => new Map(items.map((item, at) => [item.key, at])), [items])
  // The message whose question the live Session waits on (worfy-habits ticket 07); none in a transcript read from a file.
  const asking = useMemo(() => (sessionId === null || inProduct ? null : askingKey(said)), [sessionId, inProduct, said])
  // Masking (worfy-prompt-privacy ticket 08): the real values behind the placeholders of the chat's texts, from the
  // Session's table; «As the model saw it» shows the placeholders. Tool calls show what the agent ran, as it ran it; the
  // question cards show the real values as the messages do (worfy-polish ticket 290).
  const placeholders = useMemo(() => {
    const texts = said.flatMap((item): string[] => {
      if (item.kind === 'prompt') return [item.text, ...item.attachments.map(({ name }) => name)]
      if (item.kind === 'text' || item.kind === 'thinking') return [item.text]
      // The questions answered before Resume that a Product Session's chat draws.
      const read = inProduct && item.kind === 'tools' ? item.calls.map(answeredQuestion).filter((each) => each !== null) : []
      return read.flatMap(({ questions, answers }) => questionTexts(questions, answers))
    })
    for (const event of events) {
      if (event.type === 'question_request') texts.push(...questionTexts(event.questions, {}))
      else if (event.type === 'question_resolved') texts.push(...Object.values(event.answers))
    }
    return placeholdersIn(texts)
  }, [said, events, inProduct])
  const maskedValues = useMaskedValues(props.masking ?? null, placeholders)
  const [modelView, setModelView] = useState(false)
  const masking = useMemo(() => maskingView(maskedValues, modelView), [maskedValues, modelView])
  const { onMasking } = props
  useEffect(() => {
    onMasking?.(masking)
  }, [onMasking, masking])
  // The names of the Project's Epics as links in the Orchestrator's answers (worfy-epic-overview ticket 13).
  const [epicLinks, setEpicLinks] = useState<EpicLinks | undefined>(undefined)
  const epicsOf = props.epicLinks === true ? props.projectId : undefined
  // The chips of a Product Session's chat, from all its rows; none in any other.
  const product = inProduct && props.projectId !== undefined ? props.projectId : null
  const chips = useMemo(() => (product === null ? null : transcriptChips(folded, shownInProductChat)), [product, folded])
  // The number of each message of a Product Session's chat, from 1 in the order drawn (ticket 22): the meta line shows it.
  const numbers = useMemo(() => (inProduct ? messageNumbers(said) : null), [inProduct, said])
  const shownMessage = useMindMapFocus((state) => state.shown)
  useEffect(() => { return product === null ? undefined : attachChat(product) }, [product])
  // How a node card quotes the messages of its calls (ticket 24): the number, the author and the start of
  // the message the call's chip stands under. A message not loaded has no quote; the card keeps its link.
  const quotes = useMemo(() => {
    if (chips === null || numbers === null) return null
    const quoted = new Map<string, MessageQuote>()
    for (const [message, row] of chips.rowOfMessage) {
      const at = index.get(row)
      const item = at === undefined ? undefined : items[at]
      const number = numbers.get(row)
      if (number === undefined || (item?.kind !== 'prompt' && item?.kind !== 'text')) continue
      quoted.set(message, messageQuote(number, item.kind === 'prompt' ? 'you' : 'advisor', item.text))
    }
    return quoted
  }, [chips, numbers, index, items])
  useEffect(() => { return product === null || quotes === null ? undefined : publishQuotes(product, quotes) }, [product, quotes])
  // A chat that goes while the pointer is on one of its messages leaves no node lit.
  useEffect(() => (product === null ? undefined : () => lightNodes([])), [product])
  const pinned = useMemo(() => openRequests(items, events, sessionId), [items, events, sessionId])
  // What the advisor does now, from the latest events (ticket 29): only while a Product Session's turn runs. The
  // tracker takes in only the events that came since the last render (agent-status.ts, worfy-agent-activity 02).
  // The same status gives the line of each working Subagent of a live Session (worfy-agent-activity ticket 04); a
  // transcript read from a file has none.
  const [trackStatus] = useState(statusTracker)
  const live = sessionId !== null
  const agentStatus = useMemo(() => (live || (inProduct && working) ? trackStatus(events, firstIndex) : null), [live, inProduct, working, events, firstIndex, trackStatus])
  const status = useMemo(() => (inProduct && working && agentStatus !== null ? advisorLine(agentStatus) : null), [inProduct, working, agentStatus])
  // A row's line redraws only when its own text or step changes (SubagentStatusLine).
  // A live Session keeps each Subagent's steps apart from its main thread (session-log.ts, `steps`): they make its line and its
  // open row (worfy-agent-activity ticket 05).
  const steps = useSubagentSteps(sessionId)
  const subagentLines = useMemo(() => (live && agentStatus !== null ? agentStatusLines(agentStatus, steps).subagents : NO_SUBAGENT_LINES), [live, agentStatus, steps])
  // What the agent of a live Session does now, at the end of its transcript (worfy-agent-activity ticket 03): the main
  // thread's line while a turn runs, or while it waits for the user's answer to a request of that turn. A Product
  // Session keeps its own line (`status` above) and gets no second one.
  const turn = !inProduct && live && agentStatus !== null && turnRuns(working, agentStatus)
  const sessionLine = useMemo(() => (turn ? advisorLine(agentStatus) : null), [turn, agentStatus])
  // The rows of the running turn stand after the end of the one before; null while none runs.
  const turnAfter = useMemo(() => (turn ? items.findLastIndex((item) => item.kind === 'result' || item.kind === 'error') : null), [turn, items])
  const now = useToday()
  const [lines] = useState(() => new Map<string, Kept<unknown>>())
  const log = useRef<HTMLDivElement>(null)
  // Follows new rows while the reader is at the bottom; leaves the scroll alone once they scrolled up.
  const atBottom = useRef(true)
  // «Jump to latest» (worfy-polish ticket 191): while the reader is away from the bottom, the order of the
  // last row when they left it (a later row is new); whether there is anything below to go to; and, while
  // the button takes the log down, its frame and how far above the bottom the log is at it.
  const [leftAt, setLeftAt] = useState<number | null>(null)
  const [overflows, setOverflows] = useState(true)
  const jumping = useRef<{ frame: number; above: number } | null>(null)
  // The row the reader looked at when they asked for earlier events, and the scroll height then.
  const anchor = useRef<{ row: Element | null; offset: number; height: number; firstIndex: number } | null>(null)
  // Whether the earlier events were being read at the last layout.
  const loadingBefore = useRef(false)
  // Where the reader is, the height each row had when it was last drawn, and the rows of the last
  // render: what the handlers and effects choose the rows to draw from.
  const position = useRef<Position>(BOTTOM)
  const [heights] = useState(() => new RowHeights(ROW_ESTIMATE))
  // Whether the transcript is long: by its rows before `compact`, for a line of icons holds many of them.
  const long = said.length > DRAW_ALL_UP_TO
  const latest = useRef({ items, index, pinned, long })
  const [drawn, setDrawn] = useState<Drawn | null>(null)

  // The rows drawn now: all of a short transcript; of a long one the part `drawn` names and the
  // open cards, with spaces for the others.
  const n = items.length
  let start = 0
  let end = n
  if (long) {
    if (drawn === null) {
      start = Math.max(0, n - FIRST_DRAWN)
    } else {
      end = drawn.to === null ? n : Math.min(n, (index.get(drawn.to) ?? n - 1) + 1)
      start = Math.min(index.get(drawn.from) ?? Math.max(0, end - drawn.count), end)
    }
  }
  const shown = drawnIndices(n, start, end, long ? pinned : [])

  /** Notes the height of every row drawn, unless the log is hidden (no height to measure). */
  const measure = useCallback((element: HTMLElement) => {
    if (element.clientHeight > 0) heights.measure(drawnRows(element), (row) => row.dataset['item'] ?? '')
  }, [heights])

  /**
   * Measures the rows drawn, and says the height of every row: measured when it was last drawn,
   * the mean of those measured when it never was (row-window.ts, RowHeights).
   */
  const sizing = useCallback((element: HTMLElement) => {
    measure(element)
    const sizes = heights.sizes(latest.current.items.map((row) => row.key))
    const gap = Number.parseFloat(getComputedStyle(element).rowGap) || 0
    return { sizes, gap }
  }, [measure, heights])

  /** Notes whether the reader is at the bottom: rows are followed there, and the «Jump to latest» button is not shown. */
  const setAtBottom = useCallback((bottom: boolean) => {
    atBottom.current = bottom
    const last = latest.current.items.at(-1)
    const order = last === undefined ? -1 : rowOrder(last.key)
    setLeftAt((was) => (bottom ? null : (was ?? order)))
  }, [])

  /** Ends «Jump to latest» where it is: the log goes somewhere else. */
  const stopJump = useCallback(() => {
    if (jumping.current !== null) cancelAnimationFrame(jumping.current.frame)
    jumping.current = null
  }, [])
  useEffect(() => stopJump, [stopJump])

  /** Reads where the reader is from the log (Position, atBottom). */
  const track = useCallback(() => {
    const element = log.current
    // A hidden log (the Canvas is on screen) has no height: where the reader was stays.
    if (element === null || element.clientHeight === 0) return
    setAtBottom(aboveBottom(element) < 24)
    if (atBottom.current) {
      position.current = BOTTOM
      return
    }
    setOverflows(true)
    const top = element.getBoundingClientRect().top
    const { items: rows, index: rowIndex } = latest.current
    const rowOf = (sibling: Element | null): number | undefined => (sibling?.hasAttribute('data-item') === true ? rowIndex.get(sibling.getAttribute('data-item') ?? '') : undefined)
    // The top of the visible part in a space of rows not drawn (a scroll past the drawn ones): the
    // row there is the one at the same share of that space. The heights rows are taken to have
    // may have changed since the space was laid out (a drawn row grew with no render: a line
    // opened in it), so they are scaled to the space.
    for (const space of Array.from(element.querySelectorAll<HTMLElement>(':scope > [data-space]'))) {
      const box = space.getBoundingClientRect()
      const before = rowOf(space.previousElementSibling)
      const after = rowOf(space.nextElementSibling)
      const from = before === undefined ? 0 : before + 1
      const to = after ?? rows.length
      // The first space also takes the visible part that starts before it (the padding at the very top); the last, one past it.
      const inside = (from === 0 || box.top <= top) && (to === rows.length || box.bottom > top)
      if (!inside || from >= to) continue
      const { sizes, gap } = sizing(element)
      const total = spanOf(sizes, gap, from, to)
      const scale = total > 0 ? box.height / total : 1
      let row = from
      let y = box.top
      for (; row < to - 1 && y + stepOf(sizes[row]!, gap) * scale <= top; row += 1) y += stepOf(sizes[row]!, gap) * scale
      position.current = { bottom: false, key: rows[row]!.key, offset: y - top }
      return
    }
    const visible = firstVisibleRow(element)
    if (visible !== null) position.current = { bottom: false, key: visible.row.dataset['item'] ?? '', offset: visible.offset }
  }, [sizing, setAtBottom])

  /**
   * Keeps the reader where they were: at the bottom, or their row at its offset when rows above it
   * changed (drawn in place of their space, measured anew, come in front with «Load earlier»). A row
   * that is gone gives its place to the row that holds its event now (rowFor).
   */
  const keep = useCallback(() => {
    const element = log.current
    if (element === null) return
    if (jumping.current !== null) {
      // On the way down the bottom is what stays in place: rows come and are drawn in place of their space.
      element.scrollTop = element.scrollHeight - element.clientHeight - jumping.current.above
      return
    }
    if (atBottom.current) {
      element.scrollTop = element.scrollHeight
      return
    }
    const at = position.current
    if (element.clientHeight === 0) return
    setOverflows(element.scrollHeight > element.clientHeight)
    if (at.bottom) return
    const { items: rows, index: rowIndex } = latest.current
    // The position keeps the gone key: the row may come back (the cap dropped it while «Load earlier» read).
    const stand = rowIndex.has(at.key) ? undefined : rows[rowFor(rows, at.key)]
    const key = stand?.key ?? at.key
    const row = drawnRows(element).find((one) => one.dataset['item'] === key)
    if (row === undefined) return
    // A run of tool calls that earlier calls joined at its top holds the reader's row at its bottom:
    // it stands that much higher, by what it grew since the reader's row was measured.
    const was = heights.get(at.key)
    const grown = stand?.kind === 'tools' && rowOrder(stand.key) < rowOrder(at.key) && was !== undefined ? row.getBoundingClientRect().height - was : 0
    // Not read back here: a space above may still be the old one until the rows to draw are chosen
    // again (the last effect), and the reader's row is where it was by now anyway.
    element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top - (at.offset - grown)
  }, [heights])

  /** Measures the rows drawn and chooses the rows to draw around where the reader is. */
  const place = useCallback(() => {
    const element = log.current
    const { items: rows, index: rowIndex, pinned: open } = latest.current
    if (element === null) return
    if (!latest.current.long) {
      measure(element)
      return setDrawn(null)
    }
    const { sizes, gap } = sizing(element)
    const at = position.current
    const row = at.bottom ? -1 : (rowIndex.get(at.key) ?? rowFor(rows, at.key))
    const { start, end } = rowWindow(sizes, gap, row, at.bottom ? 0 : at.offset, element.clientHeight || window.innerHeight)
    const spaces: Record<string, number> = {}
    let next = 0
    for (const one of drawnIndices(rows.length, start, end, open)) {
      if (one > next) spaces[rows[one]!.key] = spanOf(sizes, gap, next, one)
      next = one + 1
    }
    if (next < rows.length) spaces[''] = spanOf(sizes, gap, next, rows.length)
    const drawnNext: Drawn = { from: rows[start]!.key, to: end >= rows.length ? null : rows[end - 1]!.key, count: end - start, spaces }
    setDrawn((was) => (sameDrawn(was, drawnNext) ? was : drawnNext))
  }, [measure, sizing])

  useLayoutEffect(() => {
    latest.current = { items, index, pinned, long }
  })

  useLayoutEffect(() => {
    const element = log.current
    if (!element) return
    const kept = anchor.current
    // The anchor serves until older rows come in front, or the read ends without them: then there is
    // none to keep in place. While it reads, the first row can also move on (new records came and
    // the cap dropped the oldest): the anchor then counts from the new first row and keeps waiting.
    const ended = loadingBefore.current && earlier?.loading !== true
    loadingBefore.current = earlier?.loading === true
    if (kept !== null && (firstIndex < kept.firstIndex || ended)) anchor.current = null
    else if (kept !== null && firstIndex > kept.firstIndex) anchor.current = { ...kept, firstIndex, height: element.scrollHeight }
    if (kept !== null && firstIndex < kept.firstIndex) {
      // Older rows came in at the top: the row the reader looked at stays where it was. The rows
      // keep their keys (firstIndex), so it is the same element; if it went (its fold changed),
      // the scroll moves by the height the new rows added.
      if (kept.row?.isConnected) {
        element.scrollTop += kept.row.getBoundingClientRect().top - element.getBoundingClientRect().top - kept.offset
      } else {
        element.scrollTop += element.scrollHeight - kept.height
      }
      return
    }
    // Compact and Detailed (`compact`) differ in height: a reader at the bottom stays there.
    if (atBottom.current) element.scrollTop = element.scrollHeight
  }, [items, firstIndex, earlier?.loading, compact])

  // After every render: the reader stays where they were (keep).
  useLayoutEffect(() => { keep() })

  // Find (worfy-ui ticket 26): paints the matches drawn now and again when rows change or open; scrolls
  // to the current match once each time it changes. After the follow above, so it wins over it.
  const scrolledTo = useRef<string | null>(null)
  useLayoutEffect(() => {
    const element = log.current
    if (element === null || find === undefined) {
      clearMatches()
      scrolledTo.current = null
      return
    }
    const current = find.current
    const target = current === null ? null : `${current.part}#${current.occurrence}#${find.seq}`
    if (target !== null && current !== null && target !== scrolledTo.current && index.has(current.row) && !drawnRows(element).some((row) => row.dataset['item'] === current.row)) {
      // The match is in a row not drawn: it is drawn a third of the way down the log first, and this runs again.
      stopJump()
      position.current = { bottom: false, key: current.row, offset: element.clientHeight / 3 }
      setAtBottom(false)
      place()
      return
    }
    const painted = paintMatches(element, find)
    if (target !== null && target !== scrolledTo.current) {
      scrolledTo.current = target
      stopJump()
      scrollToMatch(element, painted)
      track()
    }
    if (typeof MutationObserver === 'undefined') return
    let frame = 0
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => paintMatches(element, find))
    })
    observer.observe(element, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [find, items, index, drawn, place, track, stopJump, setAtBottom])
  useEffect(() => clearMatches, [])

  // «Show in the chat» of a Mind map node (ticket 09): the row of the call its message came in is drawn,
  // brought a third of the way down the log, and marked; once per request. The request lives in the
  // window's store, so a log mounted after it (the view left and opened again) takes it as done.
  const shownSeq = useRef<number | null>(useMindMapFocus.getState().shown?.seq ?? null)
  useLayoutEffect(() => {
    const element = log.current
    if (element === null || chips === null || shownMessage === null || shownMessage.projectId !== product || shownSeq.current === shownMessage.seq) return
    // The node card closed: the ring goes, the chat stays where it is (ticket 25).
    if (shownMessage.message === null) {
      shownSeq.current = shownMessage.seq
      for (const was of Array.from(element.querySelectorAll<HTMLElement>(':scope > [data-shown]'))) was.removeAttribute('data-shown')
      return
    }
    const key = chips.rowOfMessage.get(shownMessage.message)
    // The chips of a turn with no row drawn stand at the end of the chat (node-chips.ts, CHIPS_AT_END).
    const end = key === CHIPS_AT_END ? element.querySelector<HTMLElement>(':scope > [data-chips-end]') : null
    // A chip's click asks for its own message, which is on screen: the ring only, the chat stays (ticket 24).
    const scroll = shownMessage.scroll !== false
    if (end !== null) {
      shownSeq.current = shownMessage.seq
      for (const was of Array.from(element.querySelectorAll<HTMLElement>(':scope > [data-shown]'))) was.removeAttribute('data-shown')
      end.setAttribute('data-shown', '')
      if (scroll) {
        element.scrollTop = element.scrollHeight
        track()
      }
      return
    }
    if (key === undefined || !index.has(key)) {
      shownSeq.current = shownMessage.seq
      return
    }
    const row = drawnRows(element).find((one) => one.dataset['item'] === key)
    if (row === undefined) {
      // The row is not drawn: it is drawn a third of the way down the log first, and this runs again.
      position.current = { bottom: false, key, offset: element.clientHeight / 3 }
      setAtBottom(false)
      place()
      return
    }
    shownSeq.current = shownMessage.seq
    for (const was of Array.from(element.querySelectorAll<HTMLElement>(':scope > [data-shown]'))) was.removeAttribute('data-shown')
    row.setAttribute('data-shown', '')
    if (!scroll) return
    stopJump()
    element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top - element.clientHeight / 3
    track()
  }, [chips, shownMessage, product, index, drawn, place, track, stopJump, setAtBottom])

  // A jump of the quote comments (worfy-polish ticket 102): the row is drawn, brought a third of the way down
  // the log, and handed to onJump, which scrolls to the part it wants and flashes it; once per request.
  const jumped = useRef<number | null>(null)
  useLayoutEffect(() => {
    const element = log.current
    if (element === null || jump === null || jumped.current === jump.seq) return
    let key: string | undefined
    for (let at = items.length - 1; at >= 0 && key === undefined; at -= 1) {
      const one = items[at]!
      if (jumpsTo(one, jump)) key = one.key
    }
    if (key === undefined) {
      jumped.current = jump.seq
      return
    }
    const row = drawnRows(element).find((one) => one.dataset['item'] === key)
    if (row === undefined) {
      stopJump()
      position.current = { bottom: false, key, offset: element.clientHeight / 3 }
      setAtBottom(false)
      place()
      return
    }
    jumped.current = jump.seq
    stopJump()
    // A call in a line of icons is the step opened under it, not the whole line.
    const line = items.find((one) => one.key === key)
    const step = line?.kind === 'work' ? line.parts.find((part) => part.call?.id === jump.toolUseId)?.key : undefined
    onJump?.((step === undefined ? undefined : Array.from(row.querySelectorAll<HTMLElement>('[data-step]')).find((one) => one.dataset['step'] === step)) ?? row, jump)
    track()
  }, [jump, onJump, items, drawn, place, track, stopJump, setAtBottom])

  // Last: the rows to draw for where the reader is now, after the scroll above moved.
  useLayoutEffect(() => { place() })

  // Copy (markdown/copy-action.ts): its «Copied» is said beside the log.
  const announced = useRef<HTMLDivElement>(null)
  const [{ copy, end: endCopied }] = useState(() => copyAction(announced, 'transcript'))
  useEffect(() => endCopied, [endCopied])

  /** A click on an icon under a message (MessageActions) or on a running call's (MoveRowToBackground): the one handler of the whole list. */
  const onAction = (event: ReactMouseEvent) => {
    const button = event.target instanceof Element ? event.target.closest('[data-message-action]') : null
    if (button?.getAttribute('data-message-action') === 'background') {
      const id = button.getAttribute('data-tool-use-id')
      if (id !== null) background?.move(id)
      return
    }
    const at = index.get(button?.closest('[data-item]')?.getAttribute('data-item') ?? '')
    const item = at === undefined ? undefined : items[at]
    if (button === null || item === undefined || item.kind === 'work') return
    if (button.getAttribute('data-message-action') === 'fork') {
      if ((item.kind === 'prompt' || item.kind === 'text') && item.recordUuid !== undefined) props.onFork?.(item.recordUuid)
      return
    }
    // A message copies as it is shown: with the real values, or the placeholders «As the model saw it».
    copy(unmask(copyText(item, props.attachmentLines === true), masking.shown), button)
  }

  const loadEarlier = () => {
    const element = log.current
    if (element) {
      const visible = firstVisibleRow(element)
      anchor.current = { row: visible?.row ?? null, offset: visible?.offset ?? 0, height: element.scrollHeight, firstIndex }
    }
    earlier?.load()
  }

  // Down to the newest row, where rows are followed again. From far up the log starts a few screens above the bottom.
  const jumpToLatest = () => {
    const element = log.current
    if (element === null) return
    stopJump()
    const from = Math.min(aboveBottom(element), JUMP_SCREENS * element.clientHeight)
    const started = performance.now()
    const step = () => {
      const left = reducedMotion() ? 0 : 1 - (performance.now() - started) / JUMP_MS
      if (left > 0) {
        jumping.current = { frame: requestAnimationFrame(step), above: from * left ** 3 }
        keep()
        return
      }
      stopJump()
      position.current = BOTTOM
      setAtBottom(true)
      keep()
      place()
    }
    step()
  }

  // Rows that arrive while the log is hidden (the Canvas is on screen) cannot be followed: a hidden
  // element has no height. Once it is shown again, and when it is resized, the log follows them or
  // keeps the reader's row, and chooses the rows to draw for its height.
  useEffect(() => {
    const element = log.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      keep()
      place()
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [keep, place])

  // What the agent does now stands on the line of icons it adds to, when that is the last row; else in a row of its own.
  const liveRow = sessionLine !== null && items.at(-1)?.kind === 'work' ? items.at(-1)?.key : undefined
  const spaces = drawn?.spaces ?? {}
  const space = (key: string, from: number, to: number) => (
    <div key={`space:${key}`} className="w-tr__space" style={{ height: spaces[key] ?? (to - from) * ROW_ESTIMATE }} aria-hidden="true" data-space="" />
  )
  const rows: ReactNode[] = []
  let next = 0
  for (const row of shown) {
    const item = items[row]!
    if (row > next) rows.push(space(item.key, next, row))
    const rowChips = product === null ? undefined : chips?.byRow.get(item.key)
    // The pointer on a message of a Product Session lights the nodes of its chips (ticket 19, Q5).
    const refs = product === null ? undefined : refsOf(product, rowChips)
    rows.push(
      <div
        key={item.key}
        className={`w-tr__item${inProduct && item.kind === 'prompt' ? ' w-tr__item--you' : ''}`}
        data-item={item.key}
        onMouseEnter={refs === undefined ? undefined : () => lightNodes(refs)}
        onMouseLeave={refs === undefined ? undefined : () => lightNodes([])}
      >
        <RowKey.Provider value={item.key}>
          <Item item={item} props={props} product={inProduct} number={numbers?.get(item.key)} asking={item.key === asking} line={item.key === liveRow ? sessionLine : null} turn={turnAfter !== null && row > turnAfter} />
        </RowKey.Provider>
        {product !== null && rowChips !== undefined ? <NodeChips projectId={product} chips={rowChips} /> : null}
      </div>,
    )
    next = row + 1
  }
  if (next < n) rows.push(space('', next, n))
  // The end of a Product Session's chat: the status line and the live summary under it while a turn runs, and the
  // chips of a turn with no row drawn.
  const endChips = product === null ? undefined : chips?.byRow.get(CHIPS_AT_END)
  if (inProduct && (status !== null || endChips !== undefined)) {
    const refs = product === null ? undefined : refsOf(product, endChips)
    rows.push(
      <div
        key="end"
        className="w-tr__item"
        data-chips-end=""
        data-testid="product-chat-end"
        onMouseEnter={refs === undefined ? undefined : () => lightNodes(refs)}
        onMouseLeave={refs === undefined ? undefined : () => lightNodes([])}
      >
        {status !== null ? <AdvisorStatus status={status} /> : null}
        {status !== null && narration !== null && narration.lines.length > 0 ? <Narration lines={narration.lines} first={narration.first} /> : null}
        {product !== null && endChips !== undefined ? <NodeChips projectId={product} chips={endChips} /> : null}
      </div>,
    )
  }
  // The end of any other live Session's transcript while a turn runs: one line, what its agent does now and for how long.
  if (sessionLine !== null && liveRow === undefined) {
    rows.push(
      <div key="status" className={`w-tr__item${compact ? ' w-tr__item--now' : ''}`} role="status" data-testid="session-status-end">
        <Row testId="session-status">
          <SubagentStatusLine line={sessionLine} testId="session-status-line" style={SESSION_LINE} />
        </Row>
      </div>,
    )
  }
  // What waits in the queue stands after everything, the running turn included, until main delivers it (ticket 28).
  if (inProduct && queued !== null) rows.push(<QueuedRows key="queued" queue={queued} sessionId={sessionId} />)

  const last = items.at(-1)
  const news = leftAt !== null && last !== undefined && rowOrder(last.key) > leftAt

  return (
    <>
      {epicsOf === undefined ? null : <EpicNames projectId={epicsOf} onLinks={setEpicLinks} />}
      {maskedValues.size > 0 ? (
        <div className="w-tr-masking">
          <button
            type="button"
            className="w-tr-masking__toggle"
            aria-pressed={modelView}
            title={modelView ? 'The placeholders the model got are shown. Click to show the real values' : 'Show the placeholders the model got in place of the hidden values'}
            data-testid="transcript-model-view"
            onClick={() => setModelView(!modelView)}
          >
            As the model saw it
          </button>
        </div>
      ) : null}
      {read?.state === 'reading' && rows.length > 0 ? <EarlierRead since={read.since} /> : null}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- one listener for the icons of every row inside, which are buttons: a key on them comes up as a click. */}
      <div
        ref={(element) => {
          log.current = element
          if (logRef !== undefined) logRef.current = element
        }}
        className="w-tr"
        role="log"
        aria-label="Transcript"
        data-testid="transcript"
        onClick={onAction}
        onScroll={() => {
          track()
          place()
        }}
      >
        {read?.state === 'failed' && rows.length > 0 ? <LoadFailed text="Earlier messages were not read" reason={read.reason} onRetry={read.retry} /> : null}
        {/* The part read last may hold no message (one record of a few megabytes): what is before it is offered then too. */}
        {earlier !== undefined && (items.length > 0 || read === undefined) ? (
          <div className="w-tr__earlier" data-transcript-earlier="">
            <button type="button" className="w-tr__earlier-button" data-testid="transcript-load-earlier" disabled={earlier.loading} aria-busy={earlier.loading} onClick={loadEarlier}>
              {earlier.loading ? <LoadingRing /> : null}
              {earlier.loading ? 'Loading earlier…' : 'Load earlier'}
            </button>
          </div>
        ) : null}
        <NowContext.Provider value={now}>
          <Lines.Provider value={lines}>
            <SubagentLines.Provider value={subagentLines}>
              <SubagentStepsOf.Provider value={live ? steps : null}>
                <MaskingContext.Provider value={masking}>
                  <EpicLinksContext.Provider value={epicLinks}>{rows.length > 0 ? rows : read !== undefined ? <ChatRead read={read} /> : earlier !== undefined ? null : <div className="w-tr__empty">No messages yet</div>}</EpicLinksContext.Provider>
                </MaskingContext.Provider>
              </SubagentStepsOf.Provider>
            </SubagentLines.Provider>
          </Lines.Provider>
        </NowContext.Provider>
      </div>
      <div ref={announced} className="w-qsr" aria-live="polite" data-testid="transcript-copied" />
      {leftAt !== null && overflows ? (
        <div className="w-tr-latest">
          <button type="button" className="w-tr-latest__button" aria-label={news ? 'Jump to latest, new messages' : 'Jump to latest'} title="Jump to latest" data-testid="transcript-latest" onClick={jumpToLatest}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 3v10M3.5 8.5L8 13l4.5-4.5" />
            </svg>
            {news ? <span className="w-tr-latest__new" data-testid="transcript-latest-new" aria-hidden="true" /> : null}
          </button>
        </div>
      ) : null}
    </>
  )
}
