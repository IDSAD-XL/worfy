// The Tickets tab of the Epic overview (worfy-epic-overview ticket 06): the Tickets by wave, each with its number,
// title, state, the PRs of its `PR:` lines and its result (`## Result`, the first paragraph) with its time; «No result
// yet» when it has none. The full text of a Ticket opens in place: opening it reads that one file through
// `tickets.read` (the same source as `epic.read`), closing it drops the text. While an agent works on a Ticket, the
// status line its card on the Canvas shows is here too (canvas/ticket-agent-line.ts).
//
// An Epic of 200+ Tickets: the model carries titles and results only, and the tab draws TICKETS_PAGE Tickets at a
// time — the next part when the end of the list comes near the view (as a transition), or when the keyboard reaches
// the last Tickets drawn. A part draws only its own rows (TicketRow is memo'd, the parent's callbacks are stable), the
// result in a row is plain words (resultWords; markdown only in the opened text), and the rows far from the view are
// not laid out or painted (tickets-tab.css, content-visibility). Where the engine has no IntersectionObserver, every
// Ticket is drawn at once.
//
// The keyboard: each Ticket is a button (Tab, and Enter or Space opens it); the arrow keys, Home and End walk the
// Tickets, End to the Epic's last one, drawing the Tickets not drawn yet. A screen reader hears the number, the title
// and the state.
import { memo, startTransition, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { EpicRead } from '../../shared/ipc/epic'
import { invoke } from '../ipc'
import { useProjectRepos } from '../canvas/badges/use-checks'
import { TicketBody } from '../canvas/nodes/TicketBody'
import { linkFolderOf, useTicketText } from '../canvas/nodes/ticket-text'
import { Markdown } from '../markdown/Markdown'
import { useTicketAgentLine } from '../canvas/ticket-agent-line'
import { useProjects } from '../projects/useProjects'
import { localDate } from '../session/format'
import { SubagentStatusLine } from '../session/SubagentStatusLine'
import { ensureProject } from '../session/node-sessions'
import { SpinnerWords } from '../theme/kit/Spinner'
import { ticketPrUrl, type ProjectRepositories } from '../workflow/pr-url'
import { useWorkflow } from '../workflow/useWorkflow'
import { useEpicFile } from './edits-store'
import { EditableDoc } from './SectionEditor'
import { fileLinkOf, firstParagraph, titleOf } from './spec-text'
import './tickets-tab.css'

type OverviewTicket = EpicRead['overview']['tickets'][number]

/**
 * How many Tickets are drawn at first, and added each time the end of the list comes near. Small, so one commit stays
 * within the frame budget (ADR-0116): at 40, with a markdown result per row and every row drawn again on each part, the
 * macOS CI runner measured frames of 265 and 325 ms on an Epic of 210 Tickets.
 */
export const TICKETS_PAGE = 20

/** How near the end of the list, in px of the scrolling panel, the next part is drawn. */
const NEAR_PX = 600

/** The focus on one of the last this many Tickets drawn draws the next part. */
const KEYBOARD_AHEAD = 5

const STATE_WORDS: Readonly<Record<OverviewTicket['state'], string>> = { done: 'done', work: 'in work', blocked: 'blocked', open: 'open', none: 'no status' }

const nn = (num: number): string => String(num).padStart(2, '0')

/**
 * The words of a result's first paragraph, as the row shows them: links, code marks and emphasis reduced to their
 * words, the lines joined. Plain text, not markdown: a list of 200+ rows parses no markdown; the opened text does.
 */
const resultWords = (text: string): string =>
  firstParagraph(text)
    .replace(/^[ \t]*(?:#{1,6}|[-*+]|\d+[.)])[ \t]+/gmu, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/`+/gu, '')
    .replace(/(\*\*|__)(.+?)\1/gu, '$2')
    .replace(/(^|[^\w*])\*(?!\s)([^*]+?)\*(?!\w)/gu, '$1$2')
    .replace(/\s+/gu, ' ')
    .trim()

/** The Ticket's file in the Epic folder, as the materials name the files that link them. */
const fileOf = (ticket: Pick<OverviewTicket, 'num' | 'slug'>): string => `issues/${nn(ticket.num)}-${ticket.slug}.md`

/** Where the PRs of the Tickets are: the page of the Project's own repository on GitHub, from the workflow model, and its repositories. */
interface PrPages {
  /** null when there is none or it is not read yet. */
  repoUrl: string | null
  /** undefined until main has said which they are. */
  project: ProjectRepositories | undefined
}

function usePrPages(projectId: string): PrPages {
  const root = useProjects()?.projects.find((project) => project.id === projectId)?.path
  const { model } = useWorkflow(root)
  const repoUrl = model?.repoUrl ?? null
  const answer = useProjectRepos(root)
  // One object while nothing changed: each row is drawn again when it does.
  return useMemo(() => ({ repoUrl, project: root === undefined || answer === undefined ? undefined : { root, repos: answer.repos } }), [repoUrl, root, answer])
}

function PrLinks({ ticket, pages }: { ticket: OverviewTicket; pages: PrPages }) {
  if (ticket.prs.length === 0) return null
  return (
    <span className="w-eo-t__prs">
      {ticket.prs.map((pr) => {
        const label = `${pr.repo ?? ''}#${pr.number}`
        // shortcut: a PR of another repository of the Project (`PR: <repo>#N`) is its number alone, redo when the
        // overview knows the page of each repository of a multi-repository Project.
        const url = ticketPrUrl(ticket, pr, pages.repoUrl, pages.project)
        if (url === null) {
          return (
            <span key={label} className="w-mono" data-testid="epic-overview-ticket-pr">
              {label}
            </span>
          )
        }
        return (
          <button
            key={label}
            type="button"
            className="w-link w-mono"
            data-testid="epic-overview-ticket-pr"
            title={`Open ${url} in the browser`}
            onClick={() =>
              void invoke('shell.openExternal', { url }).then((result) => {
                if (!result.ok) console.error('shell.openExternal failed:', result.error)
              })
            }
          >
            {label}
          </button>
        )
      })}
    </span>
  )
}

/** The agent's line, as on the Ticket's card (TicketNode.tsx): what it does now, for how long, and «+N» more agents. */
function AgentLine({ projectId, epic, num }: { projectId: string; epic: string; num: number }) {
  const agent = useTicketAgentLine(projectId, epic, num)
  if (agent === null) return null
  const others = agent.more === 1 ? '1 more agent works' : `${agent.more} more agents work`
  return (
    <div className="w-eo-t__agent" data-testid="ticket-agent">
      <SubagentStatusLine line={agent.line} testId="ticket-agent-line" />
      {agent.more > 0 ? (
        <span className="w-eo-t__more" title={`${others} on this Ticket`} data-testid="ticket-agent-more">
          +{agent.more}
        </span>
      ) : null}
    </div>
  )
}

/**
 * The full text of an open Ticket: read once it opens, again for each new read of the overview, never while closed.
 * Its sections are edited in place (ticket 12, SectionEditor.tsx) once the edit channel's reader gave the file with its
 * version (`epic.material`, which shows an unsaved edit over main); until then, or when it refuses, the text is read-only.
 */
function TicketText({ projectId, epic, ticket, read, id, labelledBy }: { projectId: string; epic: string; ticket: OverviewTicket; read: EpicRead; id: string; labelledBy: string }) {
  const text = useTicketText({ projectId, ticket: { epic, num: ticket.num, slug: ticket.slug, version: read } })
  const file = useEpicFile(text.path, read)
  const fileLink = useMemo(() => fileLinkOf(read.materials, epic, fileOf(ticket)), [read.materials, epic, ticket])
  return (
    <div className="w-eo-t__text" role="region" id={id} aria-labelledby={labelledBy}>
      {(text.text === undefined && text.error === undefined) || (text.path !== undefined && file === undefined) ? (
        <p className="w-eo__muted" role="status">
          <SpinnerWords>Reading the Ticket…</SpinnerWords>
        </p>
      ) : file != null ? (
        <div className="w-ticket__body" data-testid="ticket-body" data-path={file.path}>
          <EditableDoc file={file} render={(part) => <Markdown text={part} projectId={projectId} baseDir={linkFolderOf(text)} fileLink={fileLink} />} />
        </div>
      ) : (
        <TicketBody projectId={projectId} read={text} fileLink={fileLink} />
      )}
    </div>
  )
}

interface RowProps {
  projectId: string
  epic: string
  ticket: OverviewTicket
  read: EpicRead
  pages: PrPages
  /** The Ticket's place in the whole list, in the order of the waves. */
  index: number
  onFocusRow: (index: number) => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
  /** The row starts open: the overview was opened on this Ticket (ticket 13). */
  startsOpen: boolean
}

/**
 * One Ticket of the list. Drawn again only when its own props change: a new part of the list draws its own rows, not
 * the rows drawn before it (the parent's callbacks are stable).
 */
const TicketRow = memo(function TicketRow({ projectId, epic, ticket, read, pages, index, onFocusRow, onKeyDown, startsOpen }: RowProps) {
  const [open, setOpen] = useState(startsOpen)
  const id = useId()
  const title = titleOf(ticket)
  const state = STATE_WORDS[ticket.state]
  const { result } = ticket
  const words = result === null ? '' : resultWords(result.text)
  return (
    <li className="w-eo-t" data-testid="epic-overview-ticket" data-num={ticket.num} data-state={ticket.state}>
      {/* Not a heading: the opened text brings its own H1 and H2, and a row heading above them would break their order. */}
      <div className="w-eo-t__head">
        <button
          type="button"
          className="w-eo-t__toggle"
          id={`${id}-toggle`}
          data-testid="epic-overview-ticket-toggle"
          data-ticket-toggle=""
          aria-expanded={open}
          aria-controls={open ? `${id}-text` : undefined}
          aria-label={`${nn(ticket.num)} ${title}, ${state}`}
          onClick={() => setOpen((was) => !was)}
          onFocus={() => onFocusRow(index)}
          onKeyDown={onKeyDown}
        >
          <svg className="w-eo-t__chevron" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 3.5L10.5 8 6 12.5" />
          </svg>
          <span className="w-mono w-eo-t__num" data-testid="epic-overview-ticket-num">
            {nn(ticket.num)}
          </span>
          <span className="w-eo-t__title" data-testid="epic-overview-ticket-title">
            {title}
          </span>
          <span className="w-eo-t__state" data-state={ticket.state} data-testid="epic-overview-ticket-state">
            {state}
          </span>
        </button>
      </div>
      <div className="w-eo-t__meta">
        <PrLinks ticket={ticket} pages={pages} />
        {result?.at != null ? (
          <span className="w-mono" data-testid="epic-overview-ticket-result-at" title={`Result written ${result.at}, by ${result.atFrom === 'commit' ? 'its commit on main' : "the file's time"}`}>
            {localDate(result.at)}
          </span>
        ) : null}
      </div>
      <AgentLine projectId={projectId} epic={epic} num={ticket.num} />
      {result === null ? (
        <p className="w-eo__muted w-eo-t__result" data-testid="epic-overview-ticket-result">
          No result yet
        </p>
      ) : (
        <p className="w-eo-t__result" data-testid="epic-overview-ticket-result" title={words}>
          {words}
        </p>
      )}
      {open ? <TicketText projectId={projectId} epic={epic} ticket={ticket} read={read} id={`${id}-text`} labelledBy={`${id}-toggle`} /> : null}
    </li>
  )
})

/**
 * The Tickets tab: the Tickets of the Epic by wave, drawn in parts. With `openTicket` (the overview opened on a Ticket,
 * ticket 13) the first part reaches that Ticket, its row starts open and is scrolled into view.
 */
export function TicketsTab({ projectId, read, openTicket = null }: { projectId: string; read: EpicRead; openTicket?: number | null | undefined }) {
  const { overview } = read
  const epic = overview.header.name
  const pages = usePrPages(projectId)
  const end = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const focusLast = useRef(false)

  // Whether a Session's turn runs is main's view of it, asked for once per Project (as the Canvas asks).
  useEffect(() => {
    ensureProject(projectId)
  }, [projectId])

  // The Tickets in the order of their waves, each wave with the place of its first Ticket in that order; a wave's
  // number the model has no Ticket for is left out.
  const waves = useMemo(() => {
    const byNum = new Map(overview.tickets.map((ticket) => [ticket.num, ticket]))
    const lists = overview.waves.list.map((wave) => wave.tickets.map((num) => byNum.get(num)).filter((ticket): ticket is OverviewTicket => ticket !== undefined))
    return overview.waves.list.map((wave, at) => ({ ...wave, list: lists[at]!, start: lists.slice(0, at).reduce((sum, list) => sum + list.length, 0) }))
  }, [overview])
  const [limit, setLimit] = useState(() => {
    const at = openTicket === null ? -1 : waves.flatMap((wave) => wave.list).findIndex((ticket) => ticket.num === openTicket)
    return Math.max(TICKETS_PAGE, at + 1)
  })
  // The Ticket the overview was opened on, scrolled into view once its row is drawn.
  useEffect(() => {
    if (openTicket === null) return
    const row = list.current?.querySelector<HTMLElement>(`[data-testid="epic-overview-ticket"][data-num="${openTicket}"]`)
    row?.scrollIntoView?.({ block: 'start' })
  }, [openTicket])
  const total = waves.reduce((sum, wave) => sum + wave.list.length, 0)
  const parts = typeof IntersectionObserver === 'function'
  const shown = parts ? Math.min(limit, total) : total
  // What the stable callbacks of the rows read: the counts of the last render.
  const counts = useRef({ shown, total })
  useEffect(() => {
    counts.current = { shown, total }
  }, [shown, total])

  // The end of the list near the view: the next part, drawn as a transition so the scroll is not held while it is
  // drawn. Observed again after each part, so a list still short of the view's end goes on drawing.
  useEffect(() => {
    const element = end.current
    if (!parts || element === null || shown >= total) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) startTransition(() => setLimit((was) => was + TICKETS_PAGE))
      },
      { root: element.closest('.w-eo__panel'), rootMargin: `${NEAR_PX}px 0px` },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [parts, shown, total])

  // After End drew the rest: the focus on the last Ticket.
  useEffect(() => {
    if (!focusLast.current || shown < total) return
    focusLast.current = false
    const all = list.current?.querySelectorAll<HTMLElement>('[data-ticket-toggle]')
    all?.[all.length - 1]?.focus()
  }, [shown, total])

  // The keys of the list, one function for every row.
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const all = [...(list.current?.querySelectorAll<HTMLElement>('[data-ticket-toggle]') ?? [])]
    const at = all.indexOf(event.currentTarget)
    if (at === -1) return
    event.preventDefault()
    // End is the Epic's last Ticket: the Tickets not drawn yet are drawn, and the focus goes there once they are.
    if (event.key === 'End' && counts.current.shown < counts.current.total) {
      focusLast.current = true
      setLimit(counts.current.total)
      return
    }
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : Math.min(all.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))
    all[next]?.focus()
  }, [])
  // The focus on one of the last Tickets drawn draws the next part at once: the keyboard needs the next row now.
  const onFocusRow = useCallback((index: number) => {
    const { shown: drawn, total: all } = counts.current
    if (index >= drawn - KEYBOARD_AHEAD && drawn < all) setLimit((was) => Math.max(was, drawn + TICKETS_PAGE))
  }, [])

  if (overview.tickets.length === 0) return <p className="w-eo__muted w-eo__pad">This Epic has no Tickets yet.</p>

  return (
    <div className="w-eo-tickets" ref={list} data-testid="epic-overview-tickets">
      {overview.waves.from === 'blocked-by' ? <p className="w-eo__muted">The spec has no Waves table: the waves follow the order of Blocked by.</p> : null}
      {waves.map((wave) => {
        if (wave.start >= shown || wave.list.length === 0) return null
        const drawn = wave.list.slice(0, shown - wave.start)
        const name = wave.wave === null ? 'Outside the plan' : `Wave ${wave.wave}`
        return (
          <section key={wave.wave ?? 'none'} className="w-eo-tickets__wave" data-testid="epic-overview-tickets-wave">
            <h2 className="w-eo__h">{`${name} · ${wave.done} of ${wave.total} done`}</h2>
            <ul className="w-eo-tickets__list">
              {drawn.map((ticket, at) => (
                <TicketRow key={ticket.num} projectId={projectId} epic={epic} ticket={ticket} read={read} pages={pages} index={wave.start + at} onFocusRow={onFocusRow} onKeyDown={onKeyDown} startsOpen={ticket.num === openTicket} />
              ))}
            </ul>
          </section>
        )
      })}
      {shown < total ? (
        <p className="w-eo__muted" data-testid="epic-overview-tickets-count">
          {`${shown} of ${total} Tickets shown`}
        </p>
      ) : null}
      <div ref={end} aria-hidden="true" />
    </div>
  )
}
