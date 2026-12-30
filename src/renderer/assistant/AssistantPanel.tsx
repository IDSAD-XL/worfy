// The body of the Assistant's section (worfy-assistant ticket 14; spec, UI; stories 1, 2, 16, 21–23, 35 and 38), after the
// prototype Card the owner accepted: the status, four tabs — Waits, Summary, Journal, Chat — the line of usage and the
// box to write to the Assistant at any moment. Waits shows what waits on each Linked machine too, read-only (ticket 18).
// While the one offer to turn the Assistant on stands, it heads the body (ticket 16, Offer.tsx); in the conversation the
// card of the first setup of its introduction follows the message that hands it over. Chat is one conversation that goes
// on (worfy-polish ticket 371): New chat begins another below a line, and the messages above it stay.
//
// Two machines may share one Assistant (worfy-assistant-home ticket 03; ADR-0129): the same section then stands on both. On
// the one where it does not work, `home` of the view says so: while its screen is there, the section names the Machine; when
// it is not, one card says why, over the items of this Machine, each with Open alone.
import { Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import type { LimitsShareMethod } from '../../shared/assistant/budget'
import { offForNote } from '../../shared/assistant/pair'
import { openQuestions, type AssistantView, type ChatQuestion, type HomeTrouble, type HomeView, type JournalRow, type WindowItem, type WindowProposal } from '../../shared/assistant/window'
import { tokensFine } from '../../shared/usage/tokens-text'
import { windowMachine } from '../ipc'
import { TasksContext } from '../live-blocks/tasks-context'
import { writeAction } from '../projects/read-only'
import { ASSISTANT_DRAFT, clearDraft, keepDraft, readDraft, useDraft, withReturned } from '../session/drafts'
import { useGrowingField } from '../session/growing-field'
import { NowContext, rowTimeOf, useToday } from '../session/row-time'
import { RowTime } from '../session/RowTime'
import { openSettings } from '../settings/settings-window'
import { ErrorBoundary } from '../shell/ErrorBoundary'
import { useSectionOnScreen } from '../shell/sidebar-visibility'
import { Button } from '../theme/Button'
import { GearIcon } from '../theme/GearIcon'
import { useKeptFocus } from '../theme/kept-focus'
import { Tab, TabList, TabPanel, Tabs } from '../theme/kit/Tabs'
import { Tooltip } from '../theme/kit/Tooltip'
import { Answer } from './Answer'
import { ChangeCards } from './ChangeCards'
import { useChatPolls } from './chat-polls'
import { AskedThere, ChatQuestions } from './ChatQuestion'
import { ChatSteps } from './ChatSteps'
import { shortTime } from './format'
import { canvasOf, heldHint, HomeContext, sendHeld, troubleText, useActs, worksOn } from './home'
import { Icon, Spark } from './icons'
import { OfferCard } from './Offer'
import { openItem } from './open'
import { GoneCard, ItemCard, LinkedMachine, MachineChip, OpenStarted, RateButtons, StartedNote } from './parts'
import { ScheduleProposalCard } from './ScheduleProposalCard'
import { SummaryText } from './SummaryText'
import { applyChange, ASSISTANT_SECTION, canPrepare, dismissProposal, forgetRule, newChat, prepareItem, sendMessage, stopAnswer, turnOnHere, undoChange, unsendMessage, useAssistant, type AssistantTab } from './useAssistant'
import { cardsByMessage, useCardsOfChat } from './useChangeCards'
import { useChatStrips } from './useChatStrips'

const TABS: readonly { tab: AssistantTab; label: string }[] = [
  { tab: 'waits', label: 'Waits' },
  { tab: 'summary', label: 'Summary' },
  { tab: 'journal', label: 'Journal' },
  { tab: 'chat', label: 'Chat' },
]

/**
 * Where the focus goes from a card that asked for a decision, of whatever kind, and from the last row of a list: one more
 * Enter decides nothing there. The message field, while it takes the focus and holds no draft that Enter would send; else
 * the tab. Only what is marked `data-next-row` hands the focus to its next row, so a new kind of card comes here by itself.
 */
function neutralPlace(): HTMLElement | null {
  const field = document.querySelector<HTMLTextAreaElement>('.w-asst-composer textarea')
  return field !== null && !field.disabled && field.value === '' ? field : document.querySelector<HTMLElement>('.w-asst-tabs [aria-selected="true"]')
}

/**
 * The card «before → after» of a change of the settings (ticket 15; story 26): each setting as it is and as it would be.
 * Nothing changes until Apply; Not now dismisses the proposal; once applied, the card says when and offers Undo (ticket
 * 25), which puts the settings back and shows Apply again, as the prototype does. A card applied before Undo existed
 * keeps ticket 15's line.
 */
function ChangeCard({ proposal, change }: { proposal: WindowProposal; change: NonNullable<WindowProposal['change']> }): ReactElement {
  const applied = change.applied !== null
  const acts = useActs(proposal.id)
  return (
    <article className={`w-asst-change${applied ? ' w-asst-change--applied' : ''}`} data-testid="assistant-change" data-proposal-id={proposal.id}>
      <div className="w-asst-change__head">
        <Spark />
        <span className="w-asst-change__title">{proposal.title}</span>
        <span className="w-asst-change__hint">before → after</span>
      </div>
      <div className="w-asst-change__why">{proposal.why}</div>
      {change.rows.map((row, index) => (
        // Rows never move within a card, and two may share a label: the place keeps the key apart.
        <div key={`${index}:${row.label}`} className="w-asst-change__row">
          <span className="w-asst-change__label">{row.label}</span>
          <span className="w-asst-change__before">{row.before}</span>
          <span className="w-asst-change__after">{row.after}</span>
        </div>
      ))}
      {/* The key: Dismiss is not the button Apply was, or the focus would stay on it and a second Enter drop the card with its Undo. */}
      <div key={String(applied)} className="w-asst-change__foot">
        {applied ? (
          <>
            <Icon name="check" />
            <span>
              Applied at {shortTime(change.applied ?? 0)}.{change.undoable === true ? null : ' Change it back in Settings → Assistant.'}
            </span>
            <button type="button" className="w-asst-button w-asst-button--ghost" {...acts(() => void dismissProposal(proposal.id))}>
              Dismiss
            </button>
            {change.undoable === true ? (
              <button type="button" className="w-asst-button" {...acts(() => void undoChange(proposal.id))}>
                <Icon name="undo" />
                Undo
              </button>
            ) : null}
          </>
        ) : (
          <>
            <span className="w-asst-change__note">Nothing changes until you press Apply.</span>
            <button type="button" className="w-asst-button w-asst-button--ghost" {...acts(() => void dismissProposal(proposal.id))}>
              Not now
            </button>
            <button type="button" className="w-asst-button w-asst-button--assistant" {...acts(() => void applyChange(proposal.id))}>
              <Icon name="check" />
              Apply
            </button>
          </>
        )}
      </div>
    </article>
  )
}

function ProposalCard({ proposal }: { proposal: WindowProposal }): ReactElement {
  const acts = useActs(proposal.id)
  const home = useContext(HomeContext)
  if (proposal.change !== null) return <ChangeCard proposal={proposal} change={proposal.change} />
  // The card of a Schedule works with the Schedules and the Projects of the window's Machine: in a window of the other
  // Machine's Projects it would read, and make, a Schedule there.
  const here = windowMachine() === null
  if (proposal.schedule != null && here) return <ScheduleProposalCard proposal={proposal} schedule={proposal.schedule} />
  return (
    <article className="w-asst-item" data-testid="assistant-proposal">
      <div className="w-asst-item__top">
        <span className="w-asst-kind w-asst-kind--assistant">
          <Spark />
        </span>
        <div className="w-asst-item__main">
          <div className="w-asst-item__title">{proposal.title}</div>
          <div className="w-asst-item__why">{proposal.why}</div>
        </div>
        <span className="w-asst-item__since w-mono">{shortTime(proposal.createdAt)}</span>
      </div>
      {proposal.scheduleThere === true ? (
        <div className="w-asst-source w-asst-source--note">
          <Icon name="clock" size={12} />
          <span>A Schedule of {worksOn(home) ?? 'the other machine'}: look at it and accept it there</span>
        </div>
      ) : proposal.schedule != null ? (
        <div className="w-asst-source w-asst-source--note">
          <Icon name="clock" size={12} />
          <span>A Schedule of this machine: open one of its Projects to look at it and accept it</span>
        </div>
      ) : proposal.prepare !== null && home !== undefined ? (
        <div className="w-asst-source w-asst-source--note" data-testid="assistant-starts-on">
          <Icon name="term" size={12} />
          <span>
            Starts in {proposal.prepare.projectName ?? proposal.prepare.projectId}, on {canvasOf(proposal.prepare.projectId, home)}
          </span>
        </div>
      ) : null}
      <StartedNote started={proposal.started} />
      <div className="w-asst-actions">
        <OpenStarted id={proposal.id} started={proposal.started} />
        {canPrepare(proposal) ? (
          <button
            type="button"
            className="w-asst-button w-asst-button--assistant"
            data-action="prepare"
            {...acts(() => {
              const prepare = proposal.prepare
              if (prepare !== null) useAssistant.setState({ prepare: { title: proposal.title, projectId: prepare.projectId, projectName: prepare.projectName, text: prepare.text, by: prepare.by, itemId: null, proposalId: proposal.id } })
            })}
          >
            <Icon name="doc" />
            Prepare
          </button>
        ) : null}
        <button type="button" className="w-asst-button w-asst-button--ghost" data-action="dismiss" {...acts(() => void dismissProposal(proposal.id))}>
          Dismiss
        </button>
        <RateButtons target={{ kind: 'proposal', id: proposal.id }} rating={proposal.rating} />
      </div>
    </article>
  )
}

function Group({ title, items, openOnly }: { title: string; items: readonly WindowItem[]; openOnly?: boolean }): ReactElement | null {
  const focus = useAssistant((state) => state.focus)
  if (items.length === 0) return null
  return (
    <>
      <div className="w-asst-group">
        {title} <span className="w-asst-group__count">{items.length}</span>
      </div>
      {items.map((item) => (
        <ItemCard key={item.id} item={item} focus={focus === item.id} {...(openOnly === undefined ? {} : { openOnly })} />
      ))}
    </>
  )
}

/** An item the user's dislikes hide, with the rule. */
function HiddenItem({ item, rule }: AssistantView['hidden'][number]): ReactElement {
  const acts = useActs(rule.id)
  return (
    <div className="w-asst-hidden" data-next-row="">
      <s>{item.title}</s>
      <span className="w-mono">{rule.text}</span>
      <button type="button" className="w-asst-button" {...acts(() => void forgetRule(rule.id))}>
        Show again
      </button>
    </div>
  )
}

function Waits({ view }: { view: AssistantView }): ReactElement {
  const gone = useAssistant((state) => state.gone)
  const [hiddenOpen, setHiddenOpen] = useState(false)
  const now = view.items.filter((item) => item.urgent)
  const later = view.items.filter((item) => !item.urgent)
  const shownIds = new Set(view.items.map((item) => item.id))
  const goneNow = gone.filter((each) => !shownIds.has(each.item.id) && view.hidden.some((hidden) => hidden.item.id === each.item.id))
  const summary = view.summary
  return (
    <>
      <button type="button" className="w-asst-banner" onClick={() => useAssistant.setState({ tab: 'summary' })}>
        <span className="w-asst-banner__sun">
          <Icon name="sun" />
        </span>
        <span className="w-asst-banner__text">
          <b>Summary · since {shortTime(summary.since)}</b>
          <span>
            {summary.came} came · {summary.done} done on its own · {summary.waiting} wait for you
          </span>
        </span>
        <Icon name="chevr" size={12} />
      </button>
      <Group title="Needs you now" items={now} />
      <Group title="Waiting" items={later} />
      {view.proposals.length > 0 ? (
        <>
          <div className="w-asst-group">
            Proposals <span className="w-asst-group__count">{view.proposals.length}</span>
          </div>
          {view.proposals.map((proposal) => (
            <ProposalCard key={proposal.id} proposal={proposal} />
          ))}
        </>
      ) : null}
      {goneNow.map((each) => (
        <GoneCard key={each.item.id} gone={each} />
      ))}
      <Group title="Snoozed" items={view.snoozed} />
      {view.items.length === 0 && view.proposals.length === 0 ? (
        <div className="w-asst-empty" data-testid="assistant-empty">
          <Spark size={18} />
          <p>Nothing waits for you. I’ll tell you when something does.</p>
        </div>
      ) : null}
      {view.linked.map((machine) => (
        <LinkedMachine key={machine.id} machine={machine} />
      ))}
      {view.hidden.length > 0 ? (
        <div className="w-asst-hidden-line" data-testid="assistant-hidden">
          <Icon name="eyeoff" size={12} />
          {view.hidden.length} hidden by your ratings ·{' '}
          <button type="button" className="w-link w-asst-link" onClick={() => setHiddenOpen(!hiddenOpen)}>
            {hiddenOpen ? 'Hide' : 'Show'}
          </button>
        </div>
      ) : null}
      {hiddenOpen
        ? view.hidden.map(({ item, rule }) => <HiddenItem key={item.id} item={item} rule={rule} />)
        : null}
    </>
  )
}

/** Prepare in «What to take first». */
function PrepareStep({ item }: { item: WindowItem }): ReactElement {
  const acts = useActs(item.id)
  return (
    <button type="button" className="w-asst-button w-asst-button--assistant" {...acts(() => prepareItem(item))}>
      <Icon name="doc" />
      Prepare
    </button>
  )
}

function Summary({ view }: { view: AssistantView }): ReactElement {
  const there = worksOn(view.home)
  const summary = view.summary
  const first = summary.first.map((id) => view.items.find((item) => item.id === id)).filter((item): item is WindowItem => item !== undefined)
  return (
    <div data-testid="assistant-summary">
      <div className="w-asst-hero">
        <h3>Since {shortTime(summary.since)}</h3>
        <p>
          Over {view.projects === 1 ? 'one Project' : `${view.projects} Projects`} of {view.home === undefined ? 'this machine' : `this machine and ${view.home.machine.name}`}. worfy counts this itself, without the model.
        </p>
        <div className="w-asst-tiles">
          <div className="w-asst-tile">
            <b>{summary.came}</b>
            <span>came</span>
          </div>
          <div className="w-asst-tile w-asst-tile--assistant">
            <b>{summary.done}</b>
            <span>done on its own</span>
          </div>
          <div className="w-asst-tile w-asst-tile--blocked">
            <b>{summary.stopped}</b>
            <span>{summary.stopped === 1 ? 'Run stopped' : 'Runs stopped'}</span>
          </div>
          <div className="w-asst-tile">
            <b>{summary.waiting}</b>
            <span>wait for you</span>
          </div>
        </div>
      </div>
      <SummaryText text={summary.text} projects={view.projects} />
      {summary.projects.length > 0 ? (
        <div className="w-asst-card">
          <h4>
            <Icon name="folder" size={12} />
            By Project
          </h4>
          {summary.projects.map((project) => (
            <div key={project.projectId ?? 'machine'} className="w-asst-project">
              <span className="w-asst-project__name w-mono">
                <span className="w-asst-dot" data-urgent={project.urgent > 0 ? '' : undefined} />
                {/* What is of no Project is of the Machine where the Assistant works. */}
                {project.projectId === null ? (there ?? project.name) : project.name}
                {project.projectId === null ? null : <MachineChip id={project.projectId} />}
              </span>
              <span>
                {project.came} came · {project.waiting} wait for you{project.urgent > 0 ? ` · ${project.urgent} urgent` : ''}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {first.length > 0 ? (
        <div className="w-asst-card">
          <h4>
            <Spark size={12} />
            What to take first
          </h4>
          {first.map((item, index) => (
            <div key={item.id} className="w-asst-step">
              <span className="w-asst-step__number">{index + 1}</span>
              <span className="w-asst-step__text">
                {item.title}
                <small>{item.why ?? item.duty?.title ?? item.sourceLabel}</small>
              </span>
              {canPrepare(item) ? (
                <PrepareStep item={item} />
              ) : item.open !== null ? (
                <button type="button" className="w-asst-button" onClick={() => void openItem(item)}>
                  <Icon name="open" />
                  Open
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

type JournalFilter = 'all' | 'own' | 'you'
const FILTERS: readonly { filter: JournalFilter; label: string }[] = [
  { filter: 'all', label: 'All' },
  { filter: 'own', label: 'Done on its own' },
  { filter: 'you', label: 'Your actions' },
]
const WHO: Record<JournalRow['by'], string> = { worfy: 'worfy · no model', assistant: 'Assistant', you: 'You' }

function Journal({ view }: { view: AssistantView }): ReactElement {
  const [filter, setFilter] = useState<JournalFilter>('all')
  const rows = view.journal.filter((row) => filter === 'all' || (filter === 'you' ? row.by === 'you' : row.by !== 'you'))
  const show = (row: JournalRow) => {
    if (row.cause.open) useAssistant.setState({ tab: 'waits', focus: row.cause.itemId })
  }
  return (
    <div data-testid="assistant-journal">
      <div className="w-asst-filters">
        {FILTERS.map((each) => (
          <button key={each.filter} type="button" aria-pressed={filter === each.filter} onClick={() => setFilter(each.filter)}>
            {each.label}
          </button>
        ))}
      </div>
      {rows.length === 0 ? <p className="w-asst-empty">Nothing here yet. What Assistant and worfy do on their own shows here, each with the item that caused it.</p> : null}
      {rows.map((row) => (
        <div key={row.id} className="w-asst-journal" data-testid="assistant-journal-row" data-outcome={row.outcome}>
          <span className="w-asst-journal__time w-mono">{shortTime(row.at)}</span>
          <div className="w-asst-journal__text">
            <span className="w-asst-who" data-who={row.by}>
              {WHO[row.by]}
            </span>
            <MachineChip id={row.cause.itemId} />
            {row.text}
            <div className="w-asst-cause">
              <span>caused by</span>
              <button type="button" className="w-asst-cause__item" disabled={!row.cause.open} title={row.cause.open ? 'Show the item that caused it' : 'That item no longer waits'} onClick={() => show(row)}>
                <Icon name={row.cause.open ? 'chevr' : 'info'} size={12} />
                {row.cause.text}
              </button>
            </div>
          </div>
          <RateButtons target={{ kind: 'journal', id: row.id }} rating={row.rating} />
        </div>
      ))}
    </div>
  )
}

/** When a message of Chat was written, in the format of a Session's chat (worfy-polish ticket 171); none without a time. */
function MessageTime({ at, now }: { at: number; now: number }): ReactElement | null {
  const when = rowTimeOf(at, now)
  return when === null ? null : <RowTime at={at} when={when} className="w-asst-time" />
}

/** New chat, above the conversation, so in sight while it scrolls: active once the user wrote something below the last line. */
function ChatBar({ view }: { view: AssistantView }): ReactElement {
  const acts = useActs('chat')
  const below = view.conversation.slice(view.conversation.findLastIndex((message) => message.line !== undefined) + 1)
  return (
    <div className="w-asst-chatbar">
      <button
        type="button"
        className="w-asst-button w-asst-button--ghost"
        disabled={!view.on || !below.some((message) => message.who === 'you')}
        {...acts(() => void newChat(), 'Your next message begins a new conversation. The messages above stay; Assistant does not remember them.')}
      >
        New chat
      </button>
    </div>
  )
}

/** The Assistant has not answered yet: it writes, or its conversation is being compacted first. */
function Pending({ compacting }: { compacting: boolean }): ReactElement {
  return (
    <span className="w-asst-pending">
      <span className="w-asst-typing" role="img" aria-label="Assistant is writing">
        <i />
        <i />
        <i />
      </span>
      {compacting ? <span className="w-asst-pending__why">Summing up the conversation so far. Your message goes right after.</span> : null}
    </span>
  )
}

/** Under the person's message that waits for the answer before it: it says so, and × takes it back. */
function Waiting({ id }: { id: string }): ReactElement {
  // The button goes with its click.
  const remove = () => {
    neutralPlace()?.focus()
    void unsendMessage(id)
  }
  const acts = useActs(id)
  return (
    <div className="w-asst-queued">
      <span data-testid="assistant-queued">queued, goes after this answer</span>
      <button type="button" className="w-asst-queued__remove" aria-label="Remove queued message" {...acts(remove, 'Remove: it is not sent')}>
        <Icon name="x" size={12} />
      </button>
    </div>
  )
}

/** Ends the answer `id`, which is under way. */
function StopButton({ id }: { id: string }): ReactElement {
  const acts = useActs(id)
  const stop = () => {
    neutralPlace()?.focus()
    void stopAnswer(id)
  }
  return (
    <button type="button" className="w-asst-send w-asst-send--stop" aria-label="Stop" {...acts(stop, 'Stop this answer. The conversation stays, and so does what is done')}>
      <Icon name="stop" />
    </button>
  )
}

const NO_QUESTIONS: readonly ChatQuestion[] = []

/** How long the chat stands still after a press in it: what a press opens is drawn, or read, by then. */
const HOLD_MS = 1000
/** What a person presses to have something happen; a press on the words of a message only holds the chat. */
const PRESSED = 'button, a, input, label, summary, [role="button"], [role="radio"], [role="checkbox"]'

function Chat({ view }: { view: AssistantView }): ReactElement {
  const end = useRef<HTMLDivElement>(null)
  const now = useToday()
  const stripOf = useChatStrips(view)
  const polls = useChatPolls(view)
  const count = view.conversation.length
  const changeCards = useCardsOfChat()
  const cardsUnder = cardsByMessage(view.conversation, changeCards)
  const questions = view.questions ?? []
  // A question of the chat below the messages is a row of its own, and so is a card of changes.
  const rows = count + openQuestions(view) + changeCards.length
  const last = view.conversation.at(-1)
  const newest = `${rows} ${last?.id} ${last?.state}`
  const onScreen = useSectionOnScreen(ASSISTANT_SECTION)
  // What the conversation was when it was last on the screen. Out of sight, in a collapsed sidebar or behind another
  // section, it cannot be scrolled: what came meanwhile — a message, or the answer in place of its dots — is caught up
  // when it is back; with nothing new the place the person left it at stays.
  const seen = useRef<{ rows: number; newest: string; now: boolean; mine: string | undefined } | null>(null)
  const mine = view.conversation.findLast((message) => message.who === 'you')?.id
  // On the screen it follows what comes as the chat of a Session does: while the person is at its end, and to what they
  // sent. Somebody who types an answer to a poll keeps their place.
  const atEnd = useRef(true)
  const isTyping = (): boolean => document.activeElement instanceof HTMLTextAreaElement && end.current?.parentElement?.contains(document.activeElement) === true
  // After a press or a key in the chat it stands still for HOLD_MS, so nothing leaves from under the pointer. `row`: the
  // message or card of a control that was pressed, and its height then; null for a press on anything else.
  const held = useRef<{ row: HTMLElement | null; height: number } | null>(null)
  useEffect(() => {
    const chat = end.current?.parentElement
    const body = chat?.closest('.w-asst-body')
    if (chat == null || body == null) return
    const isNear = (): boolean => body.scrollHeight - body.scrollTop - body.clientHeight < 24
    let top = body.scrollTop
    let timer: ReturnType<typeof setTimeout> | undefined
    // Only a step up leaves the end: an event that comes after the chat grew finds it further away, and nobody moved.
    const onScroll = (): void => {
      if (body.clientHeight === 0) return
      if (isNear()) atEnd.current = true
      else if (body.scrollTop < top) atEnd.current = false
      top = body.scrollTop
    }
    const follow = (): void => {
      if (body.clientHeight === 0) return
      if (isNear()) atEnd.current = true
      else if (held.current === null && atEnd.current && !isTyping()) end.current?.scrollIntoView?.({ block: 'end' })
    }
    // What the person opened grew in its own row, below their eyes: they read it from its start. What grew elsewhere, as an
    // answer that is being written, is followed again.
    const settle = (): void => {
      const { row, height } = held.current ?? { row: null, height: 0 }
      held.current = null
      if (row !== null && row.offsetHeight > height && !isNear()) atEnd.current = false
    }
    const onPress = ({ target }: Event): void => {
      if (!(target instanceof Element)) return
      const control = target.closest(PRESSED)
      const row = control === null ? null : ([...chat.children].find((each): each is HTMLElement => each instanceof HTMLElement && each.contains(control)) ?? null)
      if (held.current === null || held.current.row !== row) {
        settle()
        held.current = { row, height: row?.offsetHeight ?? 0 }
      }
      clearTimeout(timer)
      timer = setTimeout(() => {
        settle()
        follow()
      }, HOLD_MS)
    }
    body.addEventListener('scroll', onScroll, { passive: true })
    chat.addEventListener('click', onPress, true)
    chat.addEventListener('keydown', onPress, true)
    // Steps under an answer, a list that is read, a narrower panel: the chat grows without a new message too.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(follow)
    observer?.observe(body)
    observer?.observe(chat)
    return () => {
      body.removeEventListener('scroll', onScroll)
      chat.removeEventListener('click', onPress, true)
      chat.removeEventListener('keydown', onPress, true)
      clearTimeout(timer)
      held.current = null
      observer?.disconnect()
    }
  }, [])
  useEffect(() => {
    const before = seen.current
    if (!onScreen) {
      if (before !== null) before.now = false
      return
    }
    seen.current = { rows, newest, now: true, mine }
    // What they send ends the stillness of a press: they go on to the answer.
    if (before !== null && before.mine !== mine) held.current = null
    // As a statement: Chromium may answer scrollIntoView with a Promise, and React calls what an effect returns (worfy-polish 165).
    const news = before === null || before.rows !== rows || (!before.now && before.newest !== newest)
    const follows = before?.now !== true || before.mine !== mine || (atEnd.current && held.current === null && !isTyping())
    if (!news || !follows) return
    atEnd.current = true
    end.current?.scrollIntoView?.({ block: 'end' })
  }, [rows, newest, mine, onScreen])
  // The cards of changes come by a store of their own, which draws the chat anew and not the panel (`Panel` below).
  useKeptFocus({ in: '.w-asst-body', or: neutralPlace })
  return (
    // A log, as the chat of a Session: a screen reader reads each answer once, whole, and not what was there at opening.
    <div className="w-asst-chat" role="log" aria-label="Chat with Assistant" data-testid="assistant-chat">
      {count === 0 ? <p className="w-asst-empty">Write to Assistant at any moment: to set it up, or to understand worfy. It answers in the language of the Guide.</p> : null}
      {view.conversation.map((message) => {
        if (message.line !== undefined) {
          return (
            <div key={message.id} className="w-asst-line" role="separator" aria-label={message.text} data-testid="assistant-chat-line" data-line={message.line}>
              <span>{message.text}</span>
            </div>
          )
        }
        if (message.note === true) {
          return (
            <p key={message.id} className="w-asst-chat-note" data-testid="assistant-chat-note">
              {message.text}
            </p>
          )
        }
        if (message.who === 'you') {
          return (
            <div key={message.id} className="w-asst-message w-asst-message--you" data-testid="assistant-your-message" data-waiting={message.waiting}>
              <div className="w-asst-said">
                <div className="w-asst-bubble">{message.text}</div>
                {message.waiting === true ? <Waiting id={message.id} /> : <MessageTime at={message.at} now={now} />}
              </div>
            </div>
          )
        }
        const pending = message.state === 'pending'
        const strip = message.steps === true ? stripOf(message.id) : undefined
        const handed = message.proposalId === undefined || message.proposalId === null ? undefined : view.proposals.find((proposal) => proposal.id === message.proposalId)
        return (
          <Fragment key={message.id}>
            <div className="w-asst-message" data-testid="assistant-message" data-state={message.state} data-reason={message.reason}>
              <span className="w-asst-avatar w-asst-avatar--small">
                <Spark size={11} />
              </span>
              <div className="w-asst-said">
                {/* The steps are above the answer; the room of those not read yet is kept. */}
                {message.steps !== true ? null : strip === null ? (
                  <p className="w-asst-steps w-asst-steps--gone">The steps of this answer are no longer kept.</p>
                ) : strip === undefined ? (
                  <div className="w-asst-steps" />
                ) : (
                  <NowContext.Provider value={now}>
                    <ChatSteps strip={strip} live={pending} questions={pending ? questions : NO_QUESTIONS} />
                  </NowContext.Provider>
                )}
                {/* While it works the strip says what goes on; before its first step, the dots. */}
                {pending && strip ? null : (
                  <div className="w-asst-bubble">
                    {pending ? (
                      <Pending compacting={view.compacting === true} />
                    ) : (
                      <>
                        <Answer message={message} polls={polls} />
                        <RateButtons target={{ kind: 'message', id: message.id }} rating={message.rating} />
                      </>
                    )}
                  </div>
                )}
                {/* A pending answer's time is when the question went, not when it was answered: none until it comes. */}
                {pending ? null : <MessageTime at={message.at} now={now} />}
              </div>
            </div>
            {handed?.change === null || handed?.change === undefined ? null : <ChangeCard proposal={handed} change={handed.change} />}
            <ChangeCards cards={cardsUnder.get(message.id)} />
          </Fragment>
        )
      })}
      {/* The cards of Schedules (worfy-schedules ticket 09) follow the conversation while they wait for the person's click. */}
      {view.proposals.flatMap((proposal) => (proposal.schedule == null ? [] : [<ProposalCard key={proposal.id} proposal={proposal} />]))}
      <ChangeCards cards={cardsUnder.get(null)} />
      <ChatQuestions questions={questions} />
      {view.asks === undefined || view.home === undefined ? null : <AskedThere name={view.home.machine.name} />}
      <div ref={end} />
    </div>
  )
}

const percent = (value: number | null): string => (value === null ? '—' : `≈${value < 10 ? value.toFixed(1) : Math.round(value)}%`)

/**
 * Where the week's share comes from (worfy-limits-ledger ticket 10; owner's decision 2026-11-28, Q8 (a)): the Limits
 * ledger, which sees the terminal too, once it has an estimate; until then the Assistant's own cost.
 */
const WEEK_FROM: Readonly<Record<LimitsShareMethod, string>> = {
  ledger: 'From the Limits ledger: the Assistant’s calls at this window’s rate, counted by every response on this Machine',
  'cost-share': 'From the Assistant’s own cost: the Limits ledger has no estimate of the week yet',
}

/** The Assistant's own use of tokens and of the Limits: the share is an estimate, and says so. */
function UsageLine({ view }: { view: AssistantView }): ReactElement {
  const five = view.usage.fiveHour
  return (
    <div
      className="w-asst-usage"
      data-testid="assistant-usage"
      title="Assistant’s own use of tokens and of the Limits. worfy sees only the whole percentage of a Limits window, so Assistant’s share is estimated from its tokens."
    >
      <Spark size={12} />
      <span>
        Today <b>{tokensFine(view.usage.today)}</b> tokens
      </span>
      <span className="w-asst-usage__bar" aria-hidden="true">
        <i style={{ width: `${Math.min(100, (five ?? 0) * 20)}%` }} />
      </span>
      <span>
        <b>{percent(five)}</b> 5-hour
      </span>
      <span data-testid="assistant-usage-week" data-method={view.usage.sevenDayMethod ?? undefined} title={WEEK_FROM[view.usage.sevenDayMethod ?? 'cost-share']}>
        <b>{percent(view.usage.sevenDay)}</b> week
      </span>
      <span className="w-asst-chip w-asst-chip--estimate">estimate</span>
    </div>
  )
}

/**
 * The box to write to the Assistant. It grows with its text as a Session's field does (session/growing-field.ts), and what
 * is typed and not sent is its draft (session/drafts.ts; worfy-polish ticket 367): there again after another section, a
 * closed panel or a restart. A send empties it at once; a message main did not take comes back, before what
 * is written there by then. While an answer is under way, `answering` is its id: Stop ends it, and a message sent goes
 * after it (worfy-polish ticket 558). While the Assistant's screen is not here it can be written in, and nothing is sent.
 */
function Composer({ on, answering, onWriting }: { on: boolean; answering: string | null; onWriting: (writing: boolean) => void }): ReactElement {
  const box = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const home = useContext(HomeContext)
  const hint = heldHint(home)
  const [sending, setSending] = useState(false)
  const away = home?.trouble === undefined ? null : `${home.machine.name} cannot be asked now`
  const off = on ? null : `Assistant is off on ${worksOn(home) ?? 'this machine'}`
  /** Why nothing can be sent now; null: it can. */
  const held = sendHeld(on, home)
  const [draft, setDraft] = useDraft(ASSISTANT_DRAFT)
  useGrowingField(field, draft)
  // A disabled field loses the focus: not for a connection that may be back at once.
  const disabled = away === null && held !== null
  const gone = away !== null
  // Chromium takes the focus from a disabled field, and from Send once the text went, without a blur.
  useLayoutEffect(() => {
    if (disabled || (gone && box.current?.contains(document.activeElement) !== true)) onWriting(false)
  }, [disabled, gone, onWriting])
  const send = () => {
    const text = draft.trim()
    if (text === '' || held !== null || sending) return
    clearDraft(ASSISTANT_DRAFT)
    setSending(true)
    void sendMessage(text).then((taken) => {
      setSending(false)
      if (taken) useAssistant.setState({ tab: 'chat' })
      else keepDraft(ASSISTANT_DRAFT, withReturned(draft, readDraft(ASSISTANT_DRAFT)))
    })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      // A held Enter sends once.
      if (!event.repeat) send()
    }
  }
  return (
    // The person writes while the focus is anywhere in the box: on Send, or Stop, too.
    <div
      ref={box}
      className="w-asst-composer"
      onFocus={() => onWriting(true)}
      // Another window has the keyboard: the focus is still here.
      onBlur={({ currentTarget, relatedTarget }) => onWriting(currentTarget.contains(relatedTarget) || currentTarget.contains(document.activeElement))}
    >
      <textarea
        ref={field}
        rows={1}
        aria-label="Message to Assistant"
        placeholder={away ?? off ?? (hint === null ? 'Ask Assistant, or tell it what to change…' : `${worksOn(home)}: read-only access`)}
        title={away ?? hint ?? undefined}
        disabled={disabled}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {answering === null ? null : <StopButton id={answering} />}
      <button type="button" className="w-asst-send" aria-label="Send" disabled={held === null && (sending || draft.trim() === '')} {...writeAction(held, send, answering === null ? 'Send (Enter)' : 'Send after this answer (Enter)')}>
        <Icon name="send" />
      </button>
    </div>
  )
}

/** The status under the header: what the Assistant watches, whether it runs, and the way to its settings. */
function Status({ view }: { view: AssistantView }): ReactElement {
  const there = worksOn(view.home)
  return (
    <div className="w-asst-status">
      <span className="w-asst-avatar" data-live={view.on ? '' : undefined}>
        <Spark />
      </span>
      <div className="w-asst-status__text">
        <div className="w-asst-status__first">{view.on ? `Watching ${view.projects === 1 ? 'one Project' : `${view.projects} Projects`}` : `Assistant is off on ${there ?? 'this machine'}`}</div>
        <div className="w-asst-status__second">
          <span className="w-asst-status__hours" data-in={view.workHours ? '' : undefined}>
            {view.workHours ? 'Work hours' : 'Outside work hours'}
          </span>
          {/* Off, the line above has named its Machine, and it works on none. */}
          {there === null || !view.on ? null : <span data-testid="assistant-home">Works on {there}</span>}
          <span>{view.on ? 'It tells you of what waits, here and next to its icon.' : 'The list still shows what waits.'}</span>
        </div>
      </div>
      <Tooltip label="Assistant settings">
        <Button variant="icon" className="w-asst-status__settings" icon={<GearIcon size={16} />} aria-label="Assistant settings" onClick={() => openSettings('AssistantSection')} />
      </Tooltip>
    </div>
  )
}

/** Why the Assistant's screen is not here, over what waits on this Machine: the Assistant alone does more with it than Open. */
function Trouble({ view, trouble, home }: { view: AssistantView; trouble: HomeTrouble; home: HomeView }): ReactElement {
  const { title, text } = troubleText(trouble, home)
  return (
    <div className="w-asst-body">
      <section className="w-asst-away" data-testid="assistant-trouble" data-kind={trouble.kind} role="status">
        <span className="w-asst-avatar">
          <Spark />
        </span>
        <div className="w-asst-status__text">
          <div className="w-asst-status__first">{title}</div>
          <p>{text}</p>
        </div>
      </section>
      <Group title="On this machine" items={view.items} openOnly />
    </div>
  )
}

/** A pair with Machine `name` was not made, and the Assistant here has been off since: nobody on this Machine turned it off. */
function TurnedOff({ name }: { name: string }): ReactElement {
  return (
    <section className="w-asst-away" data-testid="assistant-off-for">
      <span className="w-asst-avatar">
        <Spark />
      </span>
      <div className="w-asst-status__text">
        <div className="w-asst-status__first">Assistant was turned off</div>
        <p>{offForNote(name)}</p>
        <button type="button" className="w-asst-button w-asst-button--assistant" onClick={() => void turnOnHere()}>
          Turn on
        </button>
      </div>
    </section>
  )
}

/**
 * The section's body: the Assistant's screen, or why it is not here. The box to write stands under both, as one element: a
 * break of the connection takes it from nobody who writes in it. Without the screen it leaves with the focus.
 */
export function AssistantPanel({ view }: { view: AssistantView }): ReactElement {
  const { home } = view
  const [writing, setWriting] = useState(false)
  return (
    <HomeContext.Provider value={home}>
      <div className="w-asst">
        {home?.trouble === undefined ? <Panel view={view} /> : <Trouble view={view} trouble={home.trouble} home={home} />}
        {home?.trouble === undefined || writing ? <Composer on={view.on} answering={view.conversation.find((message) => message.state === 'pending')?.id ?? null} onWriting={setWriting} /> : null}
      </div>
    </HomeContext.Provider>
  )
}

function Panel({ view }: { view: AssistantView }): ReactElement {
  const tab = useAssistant((state) => state.tab)
  const focus = useAssistant((state) => state.focus)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // The same task may stand in an answer of the chat, which opens at its end.
    if (focus === null || tab !== 'waits') return
    body.current?.querySelector(`[data-item-id="${CSS.escape(focus)}"]`)?.scrollIntoView?.({ block: 'center' })
  }, [focus, tab])
  // Dismiss, Dislike and the like take their row away, Accept its card, and New chat turns inactive.
  useKeptFocus({ in: '.w-asst-body, .w-asst-chatbar', rows: '[data-next-row]', or: neutralPlace })
  return (
    <Tabs className="w-asst-screen" value={tab} onValueChange={(next) => useAssistant.setState({ tab: next, focus: null })}>
      <Status view={view} />
      <TabList className="w-asst-tabs" aria-label="Assistant">
        {TABS.map((each) => (
          <Tab key={each.tab} value={each.tab} data-tab={each.tab}>
            {each.label}
            {each.tab === 'waits' && view.items.length > 0 ? <span className="w-asst-tabs__count">{view.items.length}</span> : null}
            {each.tab === 'chat' && openQuestions(view) > 0 ? <span className="w-asst-tabs__count w-asst-tabs__count--asks" title="Waits for your answer" aria-label="waits for your answer" data-testid="assistant-chat-asks">{openQuestions(view)}</span> : null}
          </Tab>
        ))}
      </TabList>
      {tab === 'chat' && view.conversation.length > 0 ? <ChatBar view={view} /> : null}
      <TabPanel ref={body} value={tab} className="w-asst-body">
        {view.offFor === undefined ? null : <TurnedOff name={view.offFor} />}
        {view.offer.owed ? <OfferCard /> : null}
        {/* A throw in one tab stays in it (worfy-polish 163); the key gives each tab its own boundary. */}
        <ErrorBoundary key={tab} scope="tab" name={`assistant-${tab}`}>
          {tab === 'waits' ? <Waits view={view} /> : tab === 'summary' ? <Summary view={view} /> : tab === 'journal' ? <Journal view={view} /> : <TasksContext.Provider value={view}><Chat view={view} /></TasksContext.Provider>}
        </ErrorBoundary>
      </TabPanel>
      <UsageLine view={view} />
    </Tabs>
  )
}
