// The Sequence view of a turn (worfy-agent-turn ticket 05): one turn of a Session — from a message of the person to
// their next one — as a sequence diagram (sequence.ts), with the choice of the turn above it and the panel of a step
// beside it. The Session view and a Subagent's window show it in place of the Transcript (ViewSwitch.tsx).
//
// - The turns to pick from are the person's messages among the events the Transcript beside it holds, by the model's
//   rule (src/shared/agent-turn/model.ts): `‹ Prompt 5 of 6 · 3 turns ›`, the last at first. While the Transcript has
//   events before them it has not read, the count says «of the last 6» and ‹ on the first reads them.
// - A Session's turn is the finished model `claudeHome.agentTurn` answers from its files (turn-store.ts): this window
//   parses no file and builds no model of it. A Subagent's window builds the model of its own turn from the events it
//   already read (`session` null): a Subagent's transcript is no Session the channel names.
// - Its text is the text of those events: what the Transcript shows, Masking's placeholders included.
// - Only the rows near the visible part are drawn, MAX_DRAWN at most (row-window.ts, shared with the Transcript); each
//   kind of row has a fixed height, so none is measured.
// - Opened on a moment (`aim`, ticket 08: Run history's Links, Work track's Span panel), it picks the turn of the last
//   message of the person at or before it — reading the earlier part of the transcript until that message is there —
//   and brings the section that holds the moment to the top, lit. Once per ask: the person's own picks after it stay.
//   «← Run history» or «← Work track» (`back`) goes back there.
// - Above the diagram, the strip «Where time went» (src/shared/agent-turn/time.ts, ticket 07). A Session's turn the
//   journal of states does not cover says so: its waits for you and its sections' numbers are not known.
// - The live turn (ticket 06): the turn of a live Session that began while worfy holds it is drawn from the events of its
//   stream, so it grows with each of them — a call, its answer, a section, the report of a Subagent after `result` —,
//   with the steps of its Subagents from the Session's store, held whole while the view is open (live.ts), and the
//   waits for the person's answer, which grow while they last. Below it, while anything of it runs, the status line of
//   the agent and of each working Subagent (agent-status.ts). An older turn is read from the files as before. The
//   stream has no journal of states: its waits are the stream's requests, its quiet stretches the stream's `quiet`
//   events, and its sections have no numbers.
import { memo, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { agentTurns, sectionAt } from '../../shared/agent-turn/model'
import { timeSpent, waitedIn, type TimeKind } from '../../shared/agent-turn/time'
import type { AgentEvent } from '../../shared/agent/events'
import { agentStatusLines, statusTracker, type AgentStatusLine } from '../../shared/chat/agent-status'
import type { AgentTurnRead } from '../../shared/ipc/claude-home'
import type { VendorId } from '../../shared/vendors/vendor'
import { DRAW_ALL_UP_TO, rowWindow, spanOf } from '../session/row-window'
import { apiDollars, formatDuration, stepTime, tokensShort } from '../session/format'
import { useHeldSubagentSteps, useSessionLog, useStepsEndedWhileHeld } from '../session/store'
import { SubagentStatusLine } from '../session/SubagentStatusLine'
import type { EarlierControl } from '../session/Transcript'
import { useWindowClock } from '../session/window-clock'
import type { HistoryRead } from '../claude-home/useClaudeHome'
import { LoadFailed, Skeleton, SkeletonBlock } from '../theme/kit/Skeleton'
import { liveSubagentSteps, liveWaits } from './live'
import { AGENT, argumentParts, lifelinesOf, ownDuration, sequenceOf, subagentName, YOU, type Lane, type SequenceRow, type Step, type SubagentSteps } from './sequence'
import { useAgentTurn, type TurnKey } from './turn-store'
import './sequence.css'

/** The width of a lane, px, and of the column of times left of them. */
const LANE_WIDTH = 140
const GUTTER = 52
/** The height of a row, px, and of a section's header. */
const ROW_HEIGHT = 26
const SECTION_HEIGHT = 30

export interface SequenceViewProps {
  /** The events the Transcript beside it shows: the turns to pick from are their person's messages. */
  events: readonly AgentEvent[]
  /** The Transcript has events before these it has not read: «Load earlier» of the Transcript. */
  earlier?: EarlierControl | undefined
  /** The history of the chat is read now, or was not read: until then no message says nothing of the Session. */
  history?: HistoryRead | undefined
  /** Where a turn is read: the Session's files, through `claudeHome.agentTurn`; null — from `events` (a Subagent's window). */
  session: Omit<TurnKey, 'at'> | null
  /** A Session whose turns are read from its files has none yet (no Project folder, no id of its Vendor yet). */
  awaitsFile?: boolean | undefined
  /** The Session's Vendor, for the model of `events`. */
  vendor?: VendorId | undefined
  /** «Show in Transcript» of a step: the call to bring into view there. */
  onShowInTranscript: (toolUseId: string) => void
  /** A moment to open on (ticket 08): its turn picked, its section brought into view; `onAimed` once it is. */
  aim?: SequenceAim | null | undefined
  onAimed?: (() => void) | undefined
  /** «Back» to where the view was opened from (ticket 08), by its name; none without. */
  back?: { name: string; onBack: () => void } | undefined
}

/** A moment of a turn the view is asked to show; `seq` tells one ask from the next. */
export interface SequenceAim {
  at: number
  seq: number
}

/** The turn among `prompts` the moment `at` falls in: the last whose message came at or before it; -1 — none did. */
const turnOfMoment = (prompts: readonly { start: number | null }[], at: number): number => prompts.findLastIndex((turn) => turn.start !== null && turn.start <= at)

const rowHeight = (row: SequenceRow): number => (row.kind === 'section' ? SECTION_HEIGHT : ROW_HEIGHT)
const laneX = (index: number): number => GUTTER + index * LANE_WIDTH + LANE_WIDTH / 2
const two = (value: number): string => String(value).padStart(2, '0')
const clock = (at: number): string => {
  const when = new Date(at)
  return `${two(when.getHours())}:${two(when.getMinutes())}:${two(when.getSeconds())}`
}
/** Since the turn's start, as the column of times shows it: `0:42`, `12:05`. */
const since = (at: number, start: number): string => {
  const seconds = Math.max(0, Math.round((at - start) / 1000))
  return `${Math.floor(seconds / 60)}:${two(seconds % 60)}`
}
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

export function SequenceView({ events, earlier, history, session, awaitsFile = false, vendor, onShowInTranscript, aim = null, onAimed, back }: SequenceViewProps) {
  const turnVendor = vendor ?? (session?.codex === true ? 'codex' : undefined)
  // The waits of the stream go into the model: a turn read from a file has none of these events.
  const turns = useMemo(() => agentTurns(events, { ...(turnVendor === undefined ? {} : { vendor: turnVendor }), waits: liveWaits(events) }), [events, turnVendor])
  const prompts = useMemo(() => turns.filter((turn) => turn.prompt !== null && turn.start !== null), [turns])
  // The live Session's own events and its Subagents' steps, held whole while the view is open (ticket 06).
  const liveId = session?.sessionId ?? null
  const log = useSessionLog(liveId)
  const lists = useHeldSubagentSteps(liveId)
  // A Subagent its tree says ended keeps its steps while the view holds them, but no status line (a Codex one sends no end).
  const endedHeld = useStepsEndedWhileHeld(liveId)
  const [trackStatus] = useState(statusTracker)
  // The turn picked by its start — or, with `before`, the one before it, once «Load earlier» brought it; null: the
  // last one, which a new message moves on.
  const [picked, setPicked] = useState<{ at: number; before: boolean } | null>(null)
  // The ask of a moment whose turn is picked, and that turn's start: its section is brought into view once drawn.
  const [aimedAt, setAimedAt] = useState<{ seq: number; start: number } | null>(null)
  const pending = aim !== null && aim.seq !== aimedAt?.seq
  const aimIndex = pending ? turnOfMoment(prompts, aim.at) : -1
  // Before the first message read: the earlier part of the transcript is read until the turn is there — or until a
  // read brings no event (it failed, or the file moved under it: useClaudeHome.ts keeps the part unread), which stops it.
  const [stuck, setStuck] = useState<number | null>(null)
  const readEarlier = pending && aimIndex === -1 && earlier !== undefined && stuck !== aim.seq
  if (pending && !readEarlier && prompts.length > 0) {
    // With nothing earlier to read, a moment before the first message opens the first turn.
    const target = prompts[Math.max(aimIndex, 0)]!.start!
    setAimedAt({ seq: aim.seq, start: target })
    setPicked({ at: target, before: false })
  }
  // The ask and the number of events when the last read was asked: the same number after it means it brought nothing.
  const asked = useRef<{ seq: number; count: number } | null>(null)
  // The panels give a new `earlier` on each render: one read per time it is not loading.
  const readOrStop = useEffectEvent(() => {
    if (aim === null) return
    if (asked.current?.seq === aim.seq && asked.current.count === events.length) {
      setStuck(aim.seq)
      return
    }
    asked.current = { seq: aim.seq, count: events.length }
    earlier?.load()
  })
  const loading = earlier?.loading === true
  useEffect(() => {
    if (readEarlier && !loading) readOrStop()
  }, [readEarlier, loading])
  const pickedIndex = picked === null ? -1 : prompts.findIndex((turn) => turn.start === picked.at)
  const index = pickedIndex === -1 ? prompts.length - 1 : picked?.before === true && pickedIndex > 0 ? pickedIndex - 1 : pickedIndex
  const chosen = prompts[index]
  const at = chosen?.start ?? null
  const read = useAgentTurn(session === null || at === null ? null : { ...session, at }, index === prompts.length - 1)
  // The moment to bring into view: only on the turn it was picked for, until the view says it is in view.
  const focus = aim !== null && aimedAt?.seq === aim.seq && aimedAt.start === at ? aim : null
  const backButton =
    back === undefined ? null : (
      <button type="button" className="w-seq__step w-seq__step--wide" data-testid="sequence-back" aria-label={`Back to ${back.name}`} title={`Back to ${back.name}`} onClick={back.onBack}>
        ← {back.name}
      </button>
    )
  // The last turn is live when it began while worfy held the Session: its message is among the stream's events.
  const liveFrom = log.events[0]?.at ?? null
  const live = session !== null && chosen !== undefined && index === prompts.length - 1 && liveFrom !== null && at !== null && at >= liveFrom
  const status = useMemo(() => (live ? trackStatus(log.events, log.first) : null), [live, trackStatus, log.events, log.first])
  const fileSubagents = read.status === 'read' && read.answer.found ? read.answer.subagents : null
  const liveSubagents = useMemo(() => (live && chosen !== undefined ? liveSubagentSteps(chosen, lists, fileSubagents ?? []) : []), [live, chosen, lists, fileSubagents])
  const lines = useMemo(() => {
    if (status === null) return null
    const all = agentStatusLines(status, lists)
    return endedHeld.size === 0 ? all : { main: all.main, subagents: new Map([...all.subagents].filter(([id]) => !endedHeld.has(id))) }
  }, [status, lists, endedHeld])

  if (chosen === undefined) {
    // The person's last message may lie before the part of the transcript the Transcript read: «Load earlier» reads more.
    return (
      <div className="w-seq" data-testid="sequence-view">
        {earlier === undefined && backButton === null ? null : (
          <div className="w-seq__bar">
            {backButton}
            {earlier === undefined ? null : (
              <div className="w-seq__picker">
                <button type="button" className="w-seq__step w-seq__step--wide" data-testid="sequence-load-earlier" title="Read the earlier part of the transcript" disabled={earlier.loading} onClick={() => earlier.load()}>
                  ‹ Load earlier
                </button>
              </div>
            )}
          </div>
        )}
        {history?.state === 'failed' ? (
          <Empty>
            <LoadFailed text="The transcript was not read" reason={history.reason} onRetry={history.retry} />
          </Empty>
        ) : history !== undefined || readEarlier || loading ? (
          <TurnLoading what="the messages" />
        ) : (
          <Empty>{earlier === undefined ? 'No message of yours in this Session yet' : 'No message of yours in the part of the transcript read yet'}</Empty>
        )}
      </div>
    )
  }

  let turn: AgentTurnRead | null = null
  let subagents: SubagentSteps[] = []
  let next: number | null = prompts[index + 1]?.start ?? null
  let state: ReactNode = null
  // Only a Claude Code Session's turn is read with its journal: a Codex turn's and a Subagent's own say nothing of it. The
  // live turn has none either — its waits come from the stream — and says nothing of it.
  let noJournal = false
  if (live) {
    turn = chosen
    subagents = liveSubagents
    next = null
  } else if (awaitsFile) state = <Empty>The Session has no transcript yet: its turns are read from there</Empty>
  else if (session === null) turn = chosen
  else if (read.status === 'loading') state = <TurnLoading what="the turn" />
  else if (read.status === 'failed') state = <Empty>The turn could not be read: {read.error}</Empty>
  else if (!read.answer.found || read.answer.turn === null) state = <Empty>This turn is not in the Session’s transcript yet</Empty>
  else {
    turn = read.answer.turn
    subagents = read.answer.subagents
    next = read.answer.next
    noJournal = read.answer.vendor === 'claude' && !turn.journal
  }

  const more = earlier !== undefined
  const go = (to: number) => {
    const turnAt = prompts[to]?.start
    if (turnAt !== null && turnAt !== undefined) setPicked(to === prompts.length - 1 ? null : { at: turnAt, before: false })
  }
  const previous = () => {
    if (index > 0) return go(index - 1)
    if (earlier === undefined || earlier.loading || chosen.start === null) return
    setPicked({ at: chosen.start, before: true })
    earlier.load()
  }
  const sections = turn?.sections.length ?? null
  const label = `Prompt ${index + 1} of ${more ? 'the last ' : ''}${prompts.length}${sections === null ? '' : ` · ${plural(sections, 'turn')}`}`

  return (
    <div className="w-seq" data-testid="sequence-view">
      <div className="w-seq__bar">
        {backButton}
        <div className="w-seq__picker">
          <button type="button" className="w-seq__step" aria-label="Previous prompt" title={index === 0 && more ? 'Read the earlier part of the transcript' : 'Previous prompt'} disabled={index === 0 && (!more || earlier.loading)} onClick={previous}>
            ‹
          </button>
          <span className="w-seq__picked" data-testid="sequence-picker-label">
            {label}
          </span>
          <button type="button" className="w-seq__step" aria-label="Next prompt" title="Next prompt" disabled={index >= prompts.length - 1} onClick={() => go(index + 1)}>
            ›
          </button>
        </div>
        <span className="w-seq__prompt" title={chosen.prompt ?? undefined}>
          {chosen.prompt}
        </span>
      </div>
      {turn === null ? null : live ? <LiveTimeStrip turn={turn} /> : <TimeStrip turn={turn} />}
      {noJournal ? (
        <p className="w-seq__no-journal" data-testid="sequence-no-journal">
          This turn has no journal of states — it ran before worfy kept one, or in a Session worfy did not run: the waits for you and the numbers of its turns are not known
        </p>
      ) : null}
      {turn === null ? state : <Diagram key={`${chosen.start}`} turn={turn} subagents={subagents} next={next} live={live} focus={focus} onFocused={onAimed} onShowInTranscript={onShowInTranscript} />}
      {lines === null || turn === null ? null : <StatusLines turn={turn} lines={lines} />}
    </div>
  )
}

const TIME_LABELS: Record<TimeKind, string> = { tools: 'Tools', model: 'Model', subagents: 'Subagents', wait: 'Waiting for you', compaction: 'Compaction' }

/** The strip of the live turn: what still runs — a call, a wait for you — counts up to the window's clock. */
function LiveTimeStrip({ turn }: { turn: AgentTurnRead }) {
  return <TimeStrip turn={turn} now={useWindowClock()} />
}

/** The strip «Where time went»: a bar of the parts of the turn's time and each part's length and share. */
function TimeStrip({ turn, now }: { turn: AgentTurnRead; now?: number | undefined }) {
  const spent = useMemo(() => timeSpent(turn, now), [turn, now])
  if (spent.totalMs === 0) return null
  const shown = spent.parts.filter((part) => part.ms > 0)
  const share = (ms: number): number => Math.round((ms / spent.totalMs) * 100)
  return (
    <div className="w-seq__time" data-testid="sequence-time">
      <span className="w-seq__time-title">Where time went</span>
      <span className="w-seq__time-bar" aria-hidden="true">
        {shown.map((part) => (
          <span key={part.kind} className={`w-seq__time-part w-seq__time-part--${part.kind}`} style={{ flexGrow: part.ms }} />
        ))}
      </span>
      {shown.map((part) => (
        <span key={part.kind} className="w-seq__time-item" data-testid={`sequence-time-${part.kind}`}>
          <span className={`w-seq__time-dot w-seq__time-part--${part.kind}`} aria-hidden="true" />
          {TIME_LABELS[part.kind]} <b>{formatDuration(part.ms)}</b> <span className="w-seq__muted">{share(part.ms)}%</span>
        </span>
      ))}
    </div>
  )
}

/**
 * What the agent of the live turn and each of its working Subagents do now, below the diagram (agent-status.ts, the line
 * the Transcript shows at its end and on a Subagent's row): while the turn runs, and after its `result` while a
 * background Subagent still works. Nothing once all of it ended.
 */
function StatusLines({ turn, lines }: { turn: AgentTurnRead; lines: { main: AgentStatusLine | null; subagents: ReadonlyMap<string, AgentStatusLine> } }) {
  const rows: { key: string; who: string; line: AgentStatusLine }[] = []
  if (lines.main !== null) rows.push({ key: AGENT, who: 'Agent', line: lines.main })
  for (const [id, line] of lines.subagents) rows.push({ key: id, who: subagentName(turn.subagents.find((subagent) => subagent.toolUseId === id || subagent.taskId === id)), line })
  if (rows.length === 0) return null
  return (
    <div className="w-seq__status" role="status" data-testid="sequence-status">
      {rows.map((row) => (
        <div key={row.key} className="w-seq__status-row" data-testid="sequence-status-row">
          <span className="w-seq__status-who">{row.who}</span>
          <SubagentStatusLine line={row.line} testId="sequence-status-line" />
        </div>
      ))}
    </div>
  )
}

/** The note of a wait for the person: how long it took, or, while it lasts, how long it has lasted so far. */
function WaitNote({ start, end }: { start: number; end: number | null }) {
  return <>waiting for you{end === null ? <WaitSoFar start={start} /> : ` · ${formatDuration(end - start)}`}</>
}

function WaitSoFar({ start }: { start: number }) {
  const now = useWindowClock()
  return <> {stepTime(now - start)}</>
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="w-seq__empty" data-testid="sequence-empty">
      {children}
    </div>
  )
}

/** The outlines of the steps of a turn (worfy-polish ticket 622): from which lane each goes and over how many. */
const STEPS = [
  [0, 1],
  [1, 1],
  [1, 2],
  [1, 1],
  [1, 3],
  [1, 2],
  [0, 1],
] as const

function TurnLoading({ what }: { what: string }) {
  return (
    <Skeleton what={what} testId="sequence-reading">
      {STEPS.map(([lane, lanes], row) => (
        <div key={row} style={{ height: ROW_HEIGHT, paddingTop: 8, boxSizing: 'border-box' }}>
          <SkeletonBlock style={{ marginLeft: laneX(lane), width: lanes * LANE_WIDTH, height: 10 }} />
        </div>
      ))}
    </Skeleton>
  )
}

interface DiagramProps {
  turn: AgentTurnRead
  subagents: readonly SubagentSteps[]
  next: number | null
  /**
   * A live turn: while the reader is at the bottom, the view follows the rows it grows by — not while a moment asked
   * for holds a section in view — and what still runs counts up to the window's clock.
   */
  live?: boolean
  /** A moment to bring into view: the section that holds it, unfolded and lit; `onFocused` once it is. */
  focus: SequenceAim | null
  onFocused?: (() => void) | undefined
  onShowInTranscript: (toolUseId: string) => void
}

function Diagram({ turn, subagents, next, live = false, focus, onFocused, onShowInTranscript }: DiagramProps) {
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set())
  // The section a moment asked for falls in (ticket 08): lit while the turn is shown, brought into view once per ask.
  const [lit, setLit] = useState<{ section: number; seq: number } | null>(null)
  if (focus !== null && focus.seq !== lit?.seq) {
    const section = sectionAt(turn, focus.at)
    setLit({ section, seq: focus.seq })
    if (folded.has(section)) setFolded((set) => new Set([...set].filter((each) => each !== section)))
  }
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const [selected, setSelected] = useState<string | null>(null)
  const layout = useMemo(() => sequenceOf(turn, subagents, { next, folded, opened }), [turn, subagents, next, folded, opened])
  const { lanes, rows } = layout
  const sizes = useMemo(() => rows.map(rowHeight), [rows])
  const tops = useMemo(() => {
    const at: number[] = [0]
    for (const size of sizes) at.push(at[at.length - 1]! + size)
    return at
  }, [sizes])
  const total = tops[tops.length - 1] ?? 0
  const width = GUTTER + lanes.length * LANE_WIDTH
  const laneIndex = useMemo(() => new Map(lanes.map((lane, at) => [lane.id, at])), [lanes])
  const x = (lane: string): number => laneX(laneIndex.get(lane) ?? 0)

  // The rows to draw for where the reader is (row-window.ts).
  const scroller = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, height: 0 })
  // Whether the reader is at the bottom: a live turn's new rows keep them there; scrolled up, the view stays put.
  const atBottom = useRef(true)
  // Where the lit section put the view (ticket 08): the scroll it makes is no reader's, and leaves the view unfollowed
  // until the reader scrolls themselves.
  const aimedTop = useRef<number | null>(null)
  const onScroll = () => {
    const element = scroller.current
    if (element === null) return
    if (aimedTop.current === null || element.scrollTop !== aimedTop.current) {
      aimedTop.current = null
      atBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight <= ROW_HEIGHT
    }
    setView({ top: element.scrollTop, height: element.clientHeight })
  }
  const keepBottom = useEffectEvent(() => {
    const element = scroller.current
    if (!live || focus !== null || !atBottom.current || element === null || element.scrollHeight <= element.clientHeight) return
    element.scrollTop = element.scrollHeight
  })
  useLayoutEffect(() => {
    keepBottom()
  }, [live, focus, total])
  // The height left for the rows changes with no new row too: the strip above takes a second line on a tick of the clock.
  useEffect(() => {
    const element = scroller.current
    if (element === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => keepBottom())
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  let start = 0
  let end = rows.length
  if (rows.length > DRAW_ALL_UP_TO) {
    let at = 0
    while (at + 1 < rows.length && tops[at + 1]! <= view.top) at += 1
    ;({ start, end } = rowWindow(sizes, 0, at, tops[at]! - view.top, view.height || window.innerHeight))
  }

  // The lit section brought to the top, once per ask; the scroll that follows moves the window of rows drawn there.
  const litRow = lit === null ? -1 : rows.findIndex((row) => row.kind === 'section' && row.section === lit.section)
  const scrollToLit = useEffectEvent(() => {
    if (litRow === -1) return
    const element = scroller.current
    if (element !== null) {
      element.scrollTop = tops[litRow]!
      aimedTop.current = element.scrollTop
      atBottom.current = false
    }
    onFocused?.()
  })
  // Only a new ask scrolls: the rows growing under a live turn leave the reader where they are.
  const litSeq = lit?.seq
  useLayoutEffect(() => {
    if (litSeq !== undefined) scrollToLit()
  }, [litSeq])

  const step = selected === null ? undefined : layout.steps.get(selected)
  const turnStart = turn.start ?? 0
  const toggle = <T,>(set: ReadonlySet<T>, value: T): Set<T> => {
    const changed = new Set(set)
    if (changed.has(value)) changed.delete(value)
    else changed.add(value)
    return changed
  }

  return (
    <div className="w-seq__body">
      <div className="w-seq__scroll" ref={scroller} onScroll={onScroll} data-testid="sequence-scroll">
        <div className="w-seq__lanes" style={{ width }}>
          {lanes.map((lane, at) => (
            <span key={lane.id} className={`w-seq__lane w-seq__lane--${lane.kind}`} style={{ left: laneX(at) }} title={lane.label} data-testid="sequence-lane" data-lane={lane.id}>
              {lane.label}
            </span>
          ))}
        </div>
        <div className="w-seq__diagram" style={{ width, height: total }}>
          <Lifelines lanes={lanes} rows={rows} tops={tops} total={total} />
          <div style={{ height: spanOf(sizes, 0, 0, start) }} data-testid="sequence-space-before" />
          {rows.slice(start, end).map((row) => (
            <Row
              key={row.key}
              row={row}
              x={x}
              width={width}
              turnStart={turnStart}
              lit={lit?.section ?? null}
              selected={selected}
              onSelect={(id) => setSelected(id)}
              onFold={(section) => setFolded((set) => toggle(set, section))}
              onOpen={(fold) => setOpened((set) => toggle(set, fold))}
            />
          ))}
          <div style={{ height: end >= rows.length ? 0 : total - tops[end]! }} data-testid="sequence-space-after" />
        </div>
      </div>
      {step === undefined ? null : <StepPanel step={step} lanes={lanes} turn={turn} live={live} onClose={() => setSelected(null)} onShowInTranscript={onShowInTranscript} />}
    </div>
  )
}

/**
 * The lifelines: You, the Agent and each tool through the whole turn; a Subagent's from its start to its end, dashed
 * after the person's next message (sequence.ts, lifelinesOf). Drawn again only with a new layout: a scroll of the view
 * changes none of its props (worfy-polish ticket 236).
 */
const Lifelines = memo(function Lifelines({ lanes, rows, tops, total }: { lanes: readonly Lane[]; rows: readonly SequenceRow[]; tops: readonly number[]; total: number }) {
  const lines = new Map(lifelinesOf(lanes, rows, tops, ROW_HEIGHT).map((line) => [line.lane, line]))
  return (
    <>
      {lanes.map((lane, at) => {
        const left = laneX(at)
        const line = lines.get(lane.id)
        if (line === undefined) return <span key={lane.id} className={`w-seq__life w-seq__life--${lane.kind}`} style={{ left, top: 0, height: total }} />
        const { from, solidTo, to } = line
        return (
          <span key={lane.id}>
            <span className="w-seq__life w-seq__life--subagent" style={{ left, top: from, height: solidTo - from }} data-testid="sequence-lifeline" data-lane={lane.id} />
            {to > solidTo ? <span className="w-seq__life w-seq__life--subagent w-seq__life--after" style={{ left, top: solidTo, height: to - solidTo }} /> : null}
          </span>
        )
      })}
    </>
  )
})

interface RowProps {
  row: SequenceRow
  x: (lane: string) => number
  width: number
  turnStart: number
  /** The section a moment asked for falls in (ticket 08), lit; null — none. */
  lit: number | null
  selected: string | null
  onSelect: (id: string) => void
  onFold: (section: number) => void
  onOpen: (fold: string) => void
}

/** An arrow between two lanes, its head at `to`. */
function Arrow({ from, to, dashed, tone }: { from: number; to: number; dashed: boolean; tone: string }) {
  const left = Math.min(from, to)
  const style: CSSProperties = { left, width: Math.max(Math.abs(to - from), 1) }
  return <span className={`w-seq__arrow w-seq__arrow--${tone}${dashed ? ' w-seq__arrow--dashed' : ''}${to < from ? ' w-seq__arrow--back' : ''}`} style={style} aria-hidden="true" />
}

function Argument({ step }: { step: Pick<Step, 'name' | 'argument'> }) {
  const parts = argumentParts(step.name, step.argument)
  return (
    <span className="w-seq__arg w-mono" data-testid="sequence-arg" title={step.argument}>
      {parts.kind === 'file' ? (
        <>
          <span className="w-seq__dir" data-testid="sequence-arg-dir">
            {parts.dir}
          </span>
          <b data-testid="sequence-arg-name">{parts.name}</b>
        </>
      ) : parts.kind === 'command' ? (
        <>
          {parts.before}
          <b data-testid="sequence-arg-program">{parts.program}</b>
          <span className="w-seq__rest">{parts.rest}</span>
        </>
      ) : (
        <span className="w-seq__rest">{parts.text}</span>
      )}
    </span>
  )
}

function Chip({ step }: { step: Step }) {
  const kind = step.to.startsWith('sub:') ? 'subagent' : step.isError === true ? 'error' : 'tool'
  return (
    <span className={`w-seq__chip w-seq__chip--${kind}`} data-testid="sequence-chip" data-error={step.isError === true ? 'true' : undefined}>
      {step.name}
    </span>
  )
}

function Row({ row, x, width, turnStart, lit, selected, onSelect, onFold, onOpen }: RowProps) {
  const time = row.at === null || row.kind === 'section' ? null : (
    <span className="w-seq__at w-mono" title={clock(row.at)}>
      {since(row.at, turnStart)}
    </span>
  )
  const base = `w-seq__row${row.after ? ' w-seq__row--after' : ''}`
  const after = row.after ? 'true' : undefined
  const labelAt = (from: number, to: number): CSSProperties => ({ left: Math.min(from, to) + 8, maxWidth: Math.max(160, width - Math.min(from, to) - 16) })

  switch (row.kind) {
    case 'section':
      return (
        <div
          className={`${base} w-seq__row--section${lit === row.section ? ' w-seq__row--lit' : ''}`}
          style={{ height: SECTION_HEIGHT }}
          data-testid="sequence-section"
          data-after={after}
          data-aimed={lit === row.section ? 'true' : undefined}
        >
          <button type="button" className="w-seq__section" aria-expanded={!row.folded} onClick={() => onFold(row.section)}>
            <span className="w-seq__caret" aria-hidden="true">
              {row.folded ? '▸' : '▾'}
            </span>
            <b>{row.label}</b>
            {row.after ? <span className="w-seq__mark">after your next message</span> : null}
            <span className="w-seq__muted">{row.durationMs === null ? '' : formatDuration(row.durationMs)}</span>
            <span className="w-seq__muted">{plural(row.steps, 'step')}</span>
            {row.numbers === null ? null : (
              <>
                <span
                  className="w-seq__muted"
                  data-testid="sequence-section-tokens"
                  title={`${row.numbers.tokens.input} input, ${row.numbers.tokens.output} output, ${row.numbers.tokens.cacheCreation} cache write, ${row.numbers.tokens.cacheRead} cache read`}
                >
                  {tokensShort(row.numbers.tokens.input + row.numbers.tokens.output + row.numbers.tokens.cacheCreation + row.numbers.tokens.cacheRead)} tokens
                </span>
                <span className="w-seq__muted" data-testid="sequence-section-cost" title={apiDollars(row.numbers.costUsd)}>
                  ${row.numbers.costUsd.toFixed(row.numbers.costUsd !== 0 && row.numbers.costUsd < 1 ? 4 : 2)}
                </span>
              </>
            )}
          </button>
        </div>
      )
    case 'next':
      return (
        <div className={`${base} w-seq__row--next`} style={{ height: ROW_HEIGHT }} data-testid="sequence-next" data-after="true">
          {time}
          <span className="w-seq__next-line" />
          <span className="w-seq__next-label" style={{ left: x(YOU) - 12 }}>
            Your next message — what follows came after it
          </span>
        </div>
      )
    case 'prompt':
      return (
        <div className={base} style={{ height: ROW_HEIGHT }} data-testid="sequence-prompt">
          {time}
          <Arrow from={x(YOU)} to={x(AGENT)} dashed={false} tone="you" />
          <span className="w-seq__note" style={labelAt(x(YOU), x(AGENT))} title={row.text}>
            {row.text.split(/\r?\n/, 1)[0]}
          </span>
        </div>
      )
    case 'frame':
      return (
        <div className={`${base} w-seq__row--frame`} style={{ height: ROW_HEIGHT }} data-frame={row.frame}>
          <span className={`w-seq__frame-tab w-seq__frame-tab--${row.frame}`} style={{ left: x(AGENT) - 24 }} data-testid="sequence-frame">
            {row.frame} ×{row.count}
          </span>
        </div>
      )
    case 'call': {
      const { step } = row
      const took = ownDuration(step)
      const answer = row.compact && took !== null ? `✓ ${formatDuration(took)}` : step.end === null ? 'running' : null
      return (
        <div
          className={`${base}${row.frame ? ` w-seq__row--framed w-seq__row--${row.frame.kind}${row.frame.last ? ' w-seq__row--frame-end' : ''}` : ''}`}
          style={{ height: ROW_HEIGHT, ...(row.frame ? ({ '--w-seq-frame-left': `${x(AGENT) - 24}px` } as CSSProperties) : {}) }}
          data-testid={`sequence-row-${step.id}`}
          data-step={step.id}
          data-by={step.by}
          data-to={step.to}
          data-frame={row.frame?.kind}
          data-after={after}
        >
          {time}
          <Arrow from={x(step.by)} to={x(step.to)} dashed={false} tone={step.to.startsWith('sub:') ? 'subagent' : 'tool'} />
          <button type="button" className={`w-seq__label${selected === step.id ? ' w-seq__label--selected' : ''}`} style={labelAt(x(step.by), x(step.to))} onClick={() => onSelect(step.id)}>
            <Chip step={step} />
            <Argument step={step} />
            {answer === null ? null : (
              <span className={`w-seq__answer${step.end === null ? ' w-seq__answer--running' : ''}`} data-testid="sequence-answer">
                {answer}
              </span>
            )}
          </button>
        </div>
      )
    }
    case 'reply': {
      const { step } = row
      const error = step.isError === true
      // It ended with its agent's process, or its Subagent: neither ✓ nor an error of its own.
      const cut = step.isError === null
      const took = ownDuration(step)
      return (
        <div
          className={`${base}${row.frame ? ` w-seq__row--framed w-seq__row--${row.frame.kind}${row.frame.last ? ' w-seq__row--frame-end' : ''}` : ''}`}
          style={{ height: ROW_HEIGHT, ...(row.frame ? ({ '--w-seq-frame-left': `${x(AGENT) - 24}px` } as CSSProperties) : {}) }}
          data-testid={`sequence-reply-${step.id}`}
          data-reason={error ? 'error' : cut ? 'no-result' : 'long'}
          data-after={after}
        >
          {time}
          <Arrow from={x(step.to)} to={x(step.by)} dashed tone={error ? 'error' : 'tool'} />
          <button type="button" className={`w-seq__label w-seq__label--reply${selected === step.id ? ' w-seq__label--selected' : ''}`} style={labelAt(x(step.by), x(step.to))} onClick={() => onSelect(step.id)}>
            {error ? (
              <span className="w-seq__error">✗ {step.resultLine ?? 'error'}</span>
            ) : cut ? (
              <span className="w-seq__muted">no result: the agent stopped first</span>
            ) : (
              <span className="w-seq__answer w-seq__answer--long">✓ {took === null ? '' : formatDuration(took)}</span>
            )}
          </button>
        </div>
      )
    }
    case 'repeat': {
      const first = row.steps[0]!
      const took = row.steps.reduce((sum, each) => sum + (ownDuration(each) ?? 0), 0)
      return (
        <div className={base} style={{ height: ROW_HEIGHT }} data-testid="sequence-repeat" data-after={after}>
          {time}
          <Arrow from={x(first.by)} to={x(first.to)} dashed={false} tone="tool" />
          <button type="button" className="w-seq__label" style={labelAt(x(first.by), x(first.to))} title={`${row.steps.length} calls of ${first.name} in a row; click to show each`} onClick={() => onOpen(row.fold)}>
            <span className="w-seq__chip w-seq__chip--tool">
              {first.name} ×{row.steps.length}
            </span>
            <span className="w-seq__answer">✓ {formatDuration(took)}</span>
          </button>
        </div>
      )
    }
    case 'report':
      return (
        <div className={base} style={{ height: ROW_HEIGHT }} data-testid="sequence-report" data-after={after}>
          {time}
          <Arrow from={x(row.from)} to={x(AGENT)} dashed tone="subagent" />
          <span className="w-seq__note w-seq__note--report" style={labelAt(x(AGENT), x(row.from))}>
            {row.label}
            {row.after ? <span className="w-seq__mark">after your next message</span> : null}
          </span>
        </div>
      )
    case 'wait':
      return (
        <div className={base} style={{ height: ROW_HEIGHT }} data-testid="sequence-wait" data-after={after}>
          {time}
          <Arrow from={x(AGENT)} to={x(YOU)} dashed tone="wait" />
          <span className="w-seq__note w-seq__note--wait" style={labelAt(x(YOU), x(AGENT))}>
            <WaitNote start={row.start} end={row.end} />
          </span>
        </div>
      )
    case 'compaction':
      return (
        <div className={`${base} w-seq__row--compaction`} style={{ height: ROW_HEIGHT }} data-testid="sequence-compaction" data-after={after}>
          {time}
          <span className="w-seq__band" style={{ left: GUTTER, width: width - GUTTER }}>
            Context compacted{row.start !== null && row.end !== null && row.end > row.start ? ` · ${formatDuration(row.end - row.start)}` : ''}
          </span>
        </div>
      )
    case 'quiet':
      return (
        <div className={base} style={{ height: ROW_HEIGHT }} data-after={after}>
          {time}
          <span className="w-seq__quiet" style={{ left: x(AGENT) }} data-testid="sequence-quiet" data-lane={AGENT}>
            quiet {row.minutes} min
          </span>
        </div>
      )
  }
}

/** How long a call waited for the person, in the panel of its step; nothing when it did not. */
function Waited({ ms }: { ms: number }) {
  if (ms <= 0) return null
  return (
    <>
      <dt>Waited for you</dt>
      <dd className="w-mono" data-testid="sequence-panel-waited">
        {formatDuration(ms)}
      </dd>
    </>
  )
}

/** A running call of the live turn: a wait for you still open counts up to the window's clock. */
function WaitedSoFar({ step, waits }: { step: Step; waits: AgentTurnRead['waits'] }) {
  const now = useWindowClock()
  return <Waited ms={waitedIn(step, waits, now)} />
}

/** The panel of a step: its tool, argument, start, length, the first line of its result or error, and «Show in Transcript». */
function StepPanel({ step, lanes, turn, live, onClose, onShowInTranscript }: { step: Step; lanes: readonly Lane[]; turn: AgentTurnRead; live: boolean; onClose: () => void; onShowInTranscript: (toolUseId: string) => void }) {
  const took = ownDuration(step)
  const by = lanes.find((lane) => lane.id === step.by)
  // A Subagent's step is no row of the Session's Transcript: the call that started the Subagent is.
  const shown = step.by === AGENT ? step.id : (turn.subagents.find((subagent) => `sub:${subagent.taskId}` === step.by)?.toolUseId ?? null)
  return (
    <aside className="w-seq__panel" aria-label="Step" data-testid="sequence-panel">
      <div className="w-seq__panel-head">
        <span className={`w-seq__chip w-seq__chip--${step.isError === true ? 'error' : 'tool'}`} data-testid="sequence-panel-tool">
          {step.name}
        </span>
        {by !== undefined && by.id !== AGENT ? <span className="w-seq__muted">by {by.label}</span> : null}
        <span className="w-seq__spacer" />
        <button type="button" className="w-seq__close" aria-label="Close" title="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <dl className="w-seq__facts">
        <dt>Argument</dt>
        <dd className="w-mono" data-testid="sequence-panel-argument">
          {step.argument}
        </dd>
        <dt>Started</dt>
        <dd className="w-mono" data-testid="sequence-panel-start">
          {step.start === null ? '—' : clock(step.start)}
        </dd>
        <dt>Took</dt>
        <dd className="w-mono" data-testid="sequence-panel-took">
          {took === null ? 'running' : formatDuration(took)}
        </dd>
        {live && step.end === null ? <WaitedSoFar step={step} waits={turn.waits} /> : <Waited ms={step.waited} />}
        <dt>{step.isError === true ? 'Error' : 'Result'}</dt>
        <dd className={`w-mono${step.isError === true ? ' w-seq__error' : ''}`} data-testid="sequence-panel-result">
          {step.resultLine ?? '—'}
        </dd>
      </dl>
      {shown === null ? null : (
        <button type="button" className="w-session__button" onClick={() => onShowInTranscript(shown)}>
          Show in Transcript
        </button>
      )}
    </aside>
  )
}
