// The Pull requests view (worfy-pr-inbox ticket 03, two panes since worfy-polish 96): the PR inbox of the active
// Project — the user's open PRs and the review requests to the user in the Project's repositories — grouped by whose
// move it is, as main computes them (src/main/github/inbox-groups.ts). On the left a compact list of the PRs by group;
// on the right the selected PR in full: what to do next, CI, review, merge state and size, then its review threads with
// their last comments and links to the code lines on GitHub. ↑ and ↓ move the selection. Selecting a PR (a click, a
// key, an entry that names it) and "Mark seen" tell main the user has seen it (`prInbox.markSeen`); the PR the view
// selects by itself does not. Links open in the system's browser (`shell.openExternal`).
//
// The selected PR also has "Draft replies" (a Session with skill pr-reply, `actions.prReply`) and, under each thread,
// its draft reply (DraftThread.tsx, worfy-pr-inbox ticket 05): the only way to GitHub from this view is Send on a
// draft, on the user's click (ADR-0105). Drafts are read for the selected PR only.
//
// The strip of a PR to fix has its reasons for skill pr-fix as buttons — Resolve conflicts, Fix checks, Address
// comments, the first one the main button — and Open checks after them as a link; the user's own PR that waits for an
// answer has them beside Draft replies (PrFollowButton.tsx, worfy-pr-follow ticket 04). The buttons hand the PR to a
// Session; they write nothing to GitHub themselves.
//
// A PR of a Ticket whose Code story is in the Tickets root (`stories/<NN>-<slug>.md` of its Epic) has "Code story" beside
// "Open on GitHub": the Story view on it (stories/open.ts; worfy-code-stories ticket 10). Any other PR — an ordinary
// Session's, a colleague's, an old one — has "Code story" that builds its story by the button (ticket 11,
// StoryBuildButton.tsx): the progress bar in the button's place, then the Story view; a story kept before opens without
// a request, and "Rebuild story" builds it again. Of a colleague's PR worfy keeps the agent's text only (ADR-0105).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { PR_INBOX_GROUP_TITLES, type PrApprovals, type PrInboxComment, type PrInboxGroup, type PrInboxRow, type PrInboxSnapshot, type PrInboxThread } from '../../shared/ipc/pr-inbox'
import type { PrReplyItem } from '../../shared/ipc/pr-inbox'
import type { PrReviewDraftRow } from '../../shared/ipc/pr-review'
import type { ProjectView } from '../../shared/ipc/projects'
import type { PrSearchNotice, PrSearchPull, PrSearchRow } from '../../shared/ipc/pr-search'
import type { Epic, Ticket } from '../../shared/workflow/types'
import { ReviewMode } from '../pr-review/ReviewMode'
import { closeReviewMode, draftKey, lastReviewChoice, leaveReviewMode, openReviewMode, plural, reviewAway, reviewOpenOn, sayUnsaved, short, useReviewDrafts, useReviewMode } from '../pr-review/review-store'
import { StartReviewMenu } from '../pr-review/StartReviewMenu'
import { openStoryFile, ticketStoryPath } from '../stories/open'
import { StoryBuildButton } from '../stories/StoryBuildButton'
import { ticketTitle } from '../canvas/epic-layout'
import { invoke, readableReason } from '../ipc'
import { useNow } from '../limits/useLimits'
import { ticketRef } from '../pipeline/board'
import { activeProject, useProjects, useReadOnly } from '../projects/useProjects'
import { useNavigation } from '../session/navigation'
import { OpenHealthCheck } from '../settings/OpenHealthCheck'
import { Button } from '../theme/Button'
import { LoadFailed } from '../theme/kit/Skeleton'
import { SpinnerWords } from '../theme/kit/Spinner'
import { layerOf } from '../theme/open-layers'
import { Chip, type ChipVariant } from '../theme/Chip'
import { useWorkflow } from '../workflow/useWorkflow'
import { ApprovalsChip } from './ApprovalsChip'
import { CommentBody } from './CommentBody'
import { DraftRepliesButton, PrDrafts } from './DraftThread'
import { PanesLoading } from './PanesLoading'
import { PrFollowButton } from './PrFollowButton'
import { SearchBar } from './SearchBar'
import { SearchResults } from './SearchResults'
import {
  ageHeat,
  ageOf,
  ageText,
  lastReadText,
  approvalsChip,
  approvalsNote,
  avatarTone,
  findRow,
  initialsOf,
  listedGroups,
  listOrder,
  markPullSeen,
  mergeText,
  missingText,
  newText,
  nextStep,
  reviewerText,
  reviewText,
  rowKey,
  searchStep,
  shownKey,
  sizeOf,
  statusLines,
  threadsText,
  unreadText,
  ticketOfRow,
  readPrInboxAgain,
  readPrInboxOnOpen,
  usePrInbox,
  usePrInboxFocus,
  usePrInboxReading,
  usePrSearch,
  type FactTone,
  type NextTone,
  type PrInboxFocus,
  type PullRef,
} from './usePrInbox'
import './pr-inbox.css'

function openLink(event: MouseEvent<HTMLAnchorElement>, url: string): void {
  event.preventDefault()
  void invoke('shell.openExternal', { url }).then((result) => {
    if (!result.ok) console.error('shell.openExternal failed:', result.error)
  })
}

/** A link that opens in the system's browser, never in the window. */
function ExternalLink({ url, className, testId, children }: { url: string; className?: string; testId?: string; children: ReactNode }) {
  return (
    <a href={url} className={className} data-testid={testId} title={url} onClick={(event) => openLink(event, url)}>
      {children}
    </a>
  )
}

// ── small parts ──────────────────────────────────────────────────────────────

const ICON_PATHS = {
  eye: (
    <>
      <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  reply: (
    <>
      <path d="M6 4 2 8l4 4" />
      <path d="M2.5 8H10a4 4 0 0 1 4 4v1" />
    </>
  ),
  wrench: <path d="M10.5 2.5a3 3 0 0 0-3.4 4L2.5 11.1l2.4 2.4 4.6-4.6a3 3 0 0 0 4-3.4l-1.8 1.8-2-.4-.4-2z" />,
  check: <path d="m3 8.5 3 3 7-7" />,
  clock: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.5V8l2.5 1.5" />
    </>
  ),
  chat: <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />,
} as const

/** A 16-unit line icon in the colour of its text; decoration only. */
function Icon({ name }: { name: keyof typeof ICON_PATHS }) {
  return (
    <svg className="w-pr-inbox-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICON_PATHS[name]}
    </svg>
  )
}

const NEXT_ICON: Readonly<Record<NextTone, keyof typeof ICON_PATHS>> = {
  review: 'eye',
  answer: 'reply',
  fix: 'wrench',
  ready: 'check',
  waiting: 'clock',
}

/** The colours an avatar may get, each a token of both themes; `--span-label` is the text on them. */
const AVATAR_TONES = ['--kind-session', '--kind-orchestrator', '--kind-epic', '--span-ticket', '--span-gate', '--span-script', '--span-wait', '--span-verifier'] as const

/** The initials of a login on a colour of its own; the login is the tooltip. The user's own has a ring. */
function Avatar({ login, viewer, small = false }: { login: string | null; viewer: string | null; small?: boolean }) {
  const tone = AVATAR_TONES[avatarTone(login, AVATAR_TONES.length)] ?? AVATAR_TONES[0]
  const me = login !== null && viewer !== null && login.toLowerCase() === viewer.toLowerCase()
  return (
    <span
      className={`w-pr-inbox-avatar${small ? ' w-pr-inbox-avatar--small' : ''}`}
      style={{ '--avatar': `var(${tone})` } as CSSProperties}
      data-me={me ? 'true' : undefined}
      title={login ?? 'ghost'}
      aria-hidden="true"
    >
      {initialsOf(login)}
    </span>
  )
}

const CI_TEXT = {
  passing: 'CI passing',
  failing: 'CI failing',
  running: 'CI running',
} as const

/** The CI of the PR: a dot, its text the tooltip and the accessible name; with `label`, the text beside it too. */
function CiDot({ ci, label = false }: { ci: PrInboxRow['ci']; label?: boolean }) {
  const text = ci === null ? 'No CI' : CI_TEXT[ci]
  const dot = <span className="w-pr-inbox-ci" data-testid="pr-inbox-ci" data-ci={ci ?? 'none'} role="img" aria-label={text} title={text} />
  if (!label) return dot
  return (
    <span className="w-pr-inbox-ci-text" data-ci={ci ?? 'none'}>
      {dot}
      <span aria-hidden="true">{text}</span>
    </span>
  )
}

/** `<epic> <NN>`; a long Epic name is cut by the stylesheet, the number stays whole, the whole `<epic> <NN> — title` is the tooltip. */
function TicketChip({ ticket }: { ticket: Ticket | undefined }) {
  if (ticket === undefined) return null
  const ref = ticketRef(ticket)
  return (
    <Chip
      variant="neutral"
      icon={null}
      className="w-mono w-pr-inbox-ticket"
      data-testid="pr-inbox-ticket"
      title={`${ref} — ${ticketTitle(ticket)}`}
      label={
        <>
          <span className="w-pr-inbox-ticket__epic" data-testid="pr-inbox-ticket-epic">
            {ticket.epic}
          </span>
          <span className="w-pr-inbox-ticket__number">{ref.slice(ticket.epic.length)}</span>
        </>
      }
    />
  )
}

/** The chip of a fact of the pane: its status variant; a problem (Conflicts) is blocked in the problem colour of pr-inbox.css. */
const FACT_CHIP: Record<FactTone, { variant: ChipVariant; className?: string }> = {
  ready: { variant: 'ready' },
  blocked: { variant: 'blocked' },
  open: { variant: 'neutral' },
  problem: { variant: 'blocked', className: 'w-pr-inbox-chip--problem' },
}

function Comment({ comment, repo, now }: { comment: PrInboxComment; repo: string; now: number }) {
  return (
    <li className="w-pr-inbox-comment" data-testid="pr-inbox-comment">
      <span className="w-pr-inbox-comment__meta">
        <span className="w-pr-inbox-comment__author">{comment.author ?? 'ghost'}</span>
        <span title={new Date(comment.createdAt).toLocaleString()}>{ageText(comment.createdAt, now)}</span>
      </span>
      <CommentBody body={comment.body} repo={repo} />
    </li>
  )
}

function Thread({ thread, repo, now, draft }: { thread: PrInboxThread; repo: string; now: number; draft?: ReactNode }) {
  const first = thread.comments[0]
  const place = thread.path === null ? 'Conversation' : thread.line === null ? thread.path : `${thread.path}:${thread.line}`
  return (
    <li className="w-pr-inbox-thread" data-testid="pr-inbox-thread" data-resolved={thread.isResolved ? 'true' : undefined}>
      <div className="w-pr-inbox-thread__head">
        {/* The first comment's page on GitHub shows the code line the thread is about. */}
        {first === undefined ? (
          <span className="w-mono">{place}</span>
        ) : (
          <ExternalLink url={first.url} className="w-pr-inbox-link w-mono" testId="pr-inbox-thread-link">
            {place}
          </ExternalLink>
        )}
        {thread.isResolved ? <span className="w-pr-inbox-flag">Resolved</span> : null}
        {thread.isOutdated ? <span className="w-pr-inbox-flag">Outdated</span> : null}
      </div>
      <ul className="w-pr-inbox-comments">
        {thread.comments.map((comment) => (
          <Comment key={comment.id} comment={comment} repo={repo} now={now} />
        ))}
      </ul>
      <div className="w-pr-inbox-thread__draft">{draft}</div>
    </li>
  )
}

/** The threads and the conversation of a PR; with `render`, each draft reply under its thread or the conversation, and the drafts of threads it does not list below them. */
function RowThreads({ row, now, render, drafts = [] }: { row: PrInboxRow; now: number; render?: (item: PrReplyItem) => ReactNode; drafts?: readonly PrReplyItem[] }) {
  // Open threads first, each kind in GitHub's order.
  const threadList = [...row.threads.filter((thread) => !thread.isResolved), ...row.threads.filter((thread) => thread.isResolved)]
  const draftsOf = (threadId: string | null): ReactNode =>
    render === undefined ? null : drafts.filter((item) => item.threadId === threadId && (threadId !== null || item.kind === 'conversation')).map(render)
  const listed = new Set(row.threads.map((thread) => thread.id))
  const elsewhere = drafts.filter((item) => item.kind === 'thread' && (item.threadId === null || !listed.has(item.threadId)))
  const conversationDrafts = draftsOf(null)
  const hasConversationDrafts = drafts.some((item) => item.kind === 'conversation')
  return (
    <>
      {threadList.length > 0 ? (
        <ul className="w-pr-inbox-threads" aria-label="Review threads">
          {threadList.map((thread) => (
            <Thread key={thread.id} thread={thread} repo={row.repo} now={now} draft={draftsOf(thread.id)} />
          ))}
        </ul>
      ) : (
        <p className="w-pr-inbox__message">No review threads.</p>
      )}
      {row.comments.length > 0 || hasConversationDrafts ? (
        <section className="w-pr-inbox-conversation" aria-label="Conversation">
          <h4 className="w-pr-inbox-conversation__title">Conversation</h4>
          <ul className="w-pr-inbox-comments">
            {row.comments.map((comment) => (
              <Comment key={comment.id} comment={comment} repo={row.repo} now={now} />
            ))}
          </ul>
          {conversationDrafts}
        </section>
      ) : null}
      {render !== undefined && elsewhere.length > 0 ? (
        <section className="w-pr-inbox-conversation" aria-label="Other draft replies">
          <h4 className="w-pr-inbox-conversation__title">Replies to threads not shown here</h4>
          {elsewhere.map(render)}
        </section>
      ) : null}
    </>
  )
}

// ── the list ─────────────────────────────────────────────────────────────────

export interface PrListItemProps {
  /** The inbox group of the PR; null for a search result the inbox lacks. */
  group: PrInboxGroup | null
  row: PrInboxRow
  ticket: Ticket | undefined
  viewer: string | null
  now: number
  selected: boolean
  onSelect: () => void
  /** The review draft of the PR on this machine (worfy-pr-review ticket 10): the chip `Review draft`. */
  draft?: PrReviewDraftRow | undefined
}

/** A draft the chip `Review draft` stands for: one with comments, not submitted yet. */
const draftShown = (draft: PrReviewDraftRow | undefined): draft is PrReviewDraftRow => draft !== undefined && draft.state !== 'submitted' && draft.comments > 0

/** One PR of the list: the author, the title, `name#N`, the Ticket chip and CI, the age, open threads and a new mark. */
export function PrListItem({ group, row, ticket, viewer, now, selected, onSelect, draft }: PrListItemProps) {
  const unread = unreadText(row)
  const threads = [threadsText(row.unresolvedThreads), unread].filter((part) => part !== null).join(', ') || null
  const fresh = newText(row.newSinceSeen)
  const age = ageOf(group, row)
  const name = row.repo.slice(row.repo.indexOf('/') + 1)
  const chip = approvalsChip(row.approvals) !== null
  const reviewDraft = draftShown(draft) ? draft : null
  return (
    <li className="w-pr-inbox-row" data-testid="pr-inbox-row" data-repo={row.repo} data-number={row.number} data-selected={selected ? 'true' : undefined}>
      <button type="button" className="w-pr-inbox-item" aria-current={selected ? 'true' : undefined} onClick={onSelect}>
        <Avatar login={row.author} viewer={viewer} small />
        <span className="w-pr-inbox-item__main">
          <span className="w-pr-inbox-item__title" data-testid="pr-inbox-title" title={row.title}>
            {row.title}
          </span>
          <span className="w-pr-inbox-item__sub">
            {/* A long repository name is cut with an ellipsis; #N stays whole. */}
            <span className="w-mono w-pr-inbox-item__ref" data-testid="pr-inbox-ref" title={`${row.repo}#${row.number}`}>
              <span className="w-pr-inbox-item__repo" data-testid="pr-inbox-ref-repo">
                {name}
              </span>
              <span className="w-pr-inbox-item__number">#{row.number}</span>
            </span>
            <TicketChip ticket={ticket} />
            <CiDot ci={row.ci} label={row.ci !== 'passing'} />
          </span>
        </span>
        <span className="w-pr-inbox-item__side">
          <span className="w-pr-inbox-age w-mono" data-testid="pr-inbox-age" data-heat={ageHeat(age, now)} title={new Date(age).toLocaleString()}>
            {ageText(age, now)}
          </span>
          {threads !== null || fresh !== null || chip || reviewDraft !== null ? (
            <span className="w-pr-inbox-item__marks">
              {reviewDraft !== null ? (
                <span className="w-pr-inbox-flag w-pr-review-draft-chip" data-testid="pr-review-draft-chip" title={`${plural(reviewDraft.comments, 'pending comment')}, started on ${short(reviewDraft.startedOn)}`}>
                  Review draft
                </span>
              ) : null}
              {threads !== null ? (
                <span
                  className="w-pr-inbox-bubble"
                  data-testid="pr-inbox-threads"
                  data-mine={row.author !== null && viewer !== null && row.author.toLowerCase() === viewer.toLowerCase() ? 'true' : undefined}
                  title={threads}
                  aria-label={threads}
                >
                  <Icon name="chat" />
                  {row.unresolvedThreads}
                  {unread !== null ? '+' : null}
                </span>
              ) : null}
              {fresh !== null ? <span className="w-pr-inbox-newdot" data-testid="pr-inbox-new" role="img" title={fresh} aria-label={fresh} /> : null}
              {/* The approvals chip last on the right of the row (worfy-pr-review ticket 03); none when nothing asks for reviews. */}
              {chip ? <ApprovalsChip approvals={row.approvals} /> : null}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  )
}

// ── the selected PR ──────────────────────────────────────────────────────────

export interface PrPaneProps {
  /** The Project the PR is of: its drafts of replies are read by it. */
  projectId: string
  /** The inbox group of the PR; null for a search result the inbox lacks: its strip is «Review this pull request». */
  group: PrInboxGroup | null
  row: PrInboxRow
  ticket: Ticket | undefined
  viewer: string | null
  now: number
  /** The read-only hint of a Linked machine's screen: "Mark seen" is off with it. */
  readOnly: string | null
  /** The list holds this PR alone: no ↑ ↓ hint. */
  single: boolean
  onMarkSeen: () => void
  /** The Code story of the PR's Ticket under the Tickets root; null or absent — none. */
  story?: string | null
}

/** "Code story" of a PR whose Ticket has one: opens it; main's reason, when it cannot be read, in its title. */
function CodeStoryButton({ projectId, path }: { projectId: string; path: string }) {
  const [error, setError] = useState<string | null>(null)
  return (
    <button
      type="button"
      className="w-pr-inbox-button"
      data-testid="pr-inbox-code-story"
      data-error={error ?? undefined}
      title={error ?? 'Open the Code story of this pull request'}
      onClick={() => void openStoryFile(projectId, path).then((failure) => setError(failure ?? null))}
    >
      Code story
    </button>
  )
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="w-pr-inbox-fact" data-testid="pr-inbox-fact" data-fact={name.toLowerCase()}>
      <div className="w-pr-inbox-fact__name">{name}</div>
      <div className="w-pr-inbox-fact__value">{children}</div>
    </div>
  )
}

function Size({ row }: { row: PrInboxRow }) {
  const size = sizeOf(row)
  if (size === null)
    return (
      <span className="w-pr-inbox-muted" data-testid="pr-inbox-size" title="GitHub gave no size for this pull request">
        —
      </span>
    )
  return (
    <span className="w-pr-inbox-size w-mono" data-testid="pr-inbox-size" title={`${size.additions} lines added, ${size.deletions} removed`}>
      <span className="w-pr-inbox-size__plus">+{size.additions}</span>
      <span className="w-pr-inbox-size__minus">−{size.deletions}</span>
      <span className="w-pr-inbox-size__bar" aria-hidden="true">
        <span className="w-pr-inbox-size__add" style={{ width: `${size.addedShare}%` }} />
        <span className="w-pr-inbox-size__del" style={{ width: `${100 - size.addedShare}%` }} />
      </span>
    </span>
  )
}

/**
 * The Approvals cell (worfy-pr-review ticket 03): the chip and what it comes to, then every reviewer with the state of
 * their review — approved, changes requested, commented, requested, stale, and a grey «does not count» for an approval
 * the rule does not count. Without a review rule, «No review rule · 1 approval» and no chip.
 */
function ApprovalsCell({ approvals, viewer }: { approvals: PrApprovals; viewer: string | null }) {
  const reviewers = approvals.reviewers ?? []
  return (
    <div className="w-pr-inbox-approvals">
      <div className="w-pr-inbox-approvals__head">
        <ApprovalsChip approvals={approvals} large />
        <span className={approvalsChip(approvals) === null ? undefined : 'w-pr-inbox-muted'} data-testid="pr-inbox-approvals-note">
          {approvalsNote(approvals)}
        </span>
      </div>
      {approvals.reviewers === undefined ? null : reviewers.length === 0 ? (
        <div className="w-pr-inbox-muted w-pr-inbox-approvals__empty" data-testid="pr-inbox-reviewers-empty">
          No reviewers asked yet.
        </div>
      ) : (
        <ul className="w-pr-inbox-reviewers">
          {reviewers.map((reviewer) => {
            const said = reviewerText(reviewer)
            const you = reviewer.kind === 'user' && viewer !== null && reviewer.login.toLowerCase() === viewer.toLowerCase()
            return (
              <li key={reviewer.login} className="w-pr-inbox-reviewer" data-testid="pr-inbox-reviewer" data-login={reviewer.login} data-state={reviewer.state} data-tone={said.tone}>
                <Avatar login={reviewer.kind === 'hidden' ? null : reviewer.login} viewer={viewer} small />
                <span className="w-pr-inbox-reviewer__who">
                  {reviewer.login}
                  {you ? <span className="w-pr-inbox-muted"> (you)</span> : null}
                </span>
                {reviewer.codeOwner ? (
                  <span className="w-pr-inbox-flag w-pr-inbox-reviewer__owner" data-testid="pr-inbox-reviewer-owner">
                    code owner
                  </span>
                ) : null}
                <span className="w-pr-inbox-reviewer__state" data-testid="pr-inbox-reviewer-state">
                  {said.state}
                </span>
                {said.why !== null ? (
                  <span className="w-pr-inbox-reviewer__why" data-testid="pr-inbox-reviewer-why">
                    {said.why}
                  </span>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** The selected PR in full: its title and facts, what to do next, the links and buttons, its threads with their drafts. */
export function PrPane({ projectId, group, row, ticket, viewer, now, readOnly, single, onMarkSeen, story = null }: PrPaneProps) {
  const review = reviewText(row.reviewDecision)
  const merge = mergeText(row.mergeStateStatus)
  const fresh = newText(row.newSinceSeen)
  const resolved = row.threads.filter((thread) => thread.isResolved).length
  const open = row.threads.length - resolved
  return (
    <article className="w-pr-inbox-pane" data-testid="pr-inbox-pane" data-repo={row.repo} data-number={row.number} aria-label={`${row.repo}#${row.number}`}>
      <div className="w-pr-inbox-pane__inner">
        <header className="w-pr-inbox-pane__head">
          <Avatar login={row.author} viewer={viewer} />
          <div className="w-pr-inbox-pane__heading">
            <h3 className="w-pr-inbox-pane__title" data-testid="pr-inbox-pane-title">
              {row.title}
            </h3>
            <div className="w-pr-inbox-pane__meta">
              <span className="w-mono" data-testid="pr-inbox-pane-ref">
                {row.repo}#{row.number}
              </span>
              <TicketChip ticket={ticket} />
              {row.isDraft ? <span className="w-pr-inbox-flag">Draft</span> : null}
              {row.viaTeam ? (
                <span className="w-pr-inbox-flag" data-testid="pr-inbox-via-team" title="The review is asked of a team you are in">
                  via team
                </span>
              ) : null}
              <span>by {row.author ?? 'ghost'}</span>
              <span className="w-mono w-pr-inbox-pane__branch" title={row.headRefName}>
                {row.headRefName}
              </span>
              {fresh !== null ? (
                <span className="w-pr-inbox-flag w-pr-inbox-flag--new" data-testid="pr-inbox-pane-new">
                  {fresh}
                </span>
              ) : null}
              <ApprovalsChip approvals={row.approvals} word />
            </div>
          </div>
        </header>
        <PrDrafts projectId={projectId} repo={row.repo} number={row.number} readOnly={readOnly} threads={row.threads}>
          {(render, drafts, sendAll) => {
            const step = group === null ? searchStep(row, now, viewer) : nextStep(group, row, now, drafts.filter((item) => item.state === 'draft').length, render !== null, viewer)
            const action = step.action
            return (
              <>
                <div className="w-pr-inbox-next" data-testid="pr-inbox-next-step" data-tone={step.tone}>
                  <span className="w-pr-inbox-next__icon">
                    <Icon name={NEXT_ICON[step.tone]} />
                  </span>
                  <span className="w-pr-inbox-next__text">
                    <b data-testid="pr-inbox-next-step-title">{step.title}</b>
                    <span>{step.text}</span>
                  </span>
                  {action?.kind === 'link' ? (
                    <ExternalLink url={action.url} className="w-pr-inbox-button w-pr-inbox-button--primary w-pr-inbox-button--link" testId="pr-inbox-next-step-action">
                      {action.label}
                    </ExternalLink>
                  ) : action?.kind === 'start-review' ? (
                    <>
                      {/* A Linked machine: the draft stays on the Machine of the Project; the diff and the threads open read-only. */}
                      {reviewAway() !== null ? (
                        <button type="button" className="w-pr-inbox-button" data-testid="pr-review-view" title="Review mode, read only: the diff and the threads" onClick={() => openReviewMode({ projectId, repo: row.repo, number: row.number }, 'myself', true)}>
                          View changes
                        </button>
                      ) : null}
                      <StartReviewMenu projectId={projectId} away={reviewAway()} onStart={(how) => openReviewMode({ projectId, repo: row.repo, number: row.number }, how, false)} />
                    </>
                  ) : action?.kind === 'send-all' && sendAll !== null ? (
                    // The dialog of Send all with every text first: nothing is posted without its own Send all (ADR-0105).
                    <button
                      type="button"
                      className="w-pr-inbox-button w-pr-inbox-button--primary"
                      data-testid="pr-inbox-next-step-action"
                      disabled={sendAll.off !== null}
                      title={sendAll.off ?? undefined}
                      onClick={sendAll.open}
                    >
                      Send all ({sendAll.count})
                    </button>
                  ) : action?.kind === 'draft-replies' ? (
                    <DraftRepliesButton projectId={projectId} repo={row.repo} number={row.number} readOnly={readOnly} primary />
                  ) : action?.kind === 'pr-follow' ? (
                    <PrFollowButton key={action.action} projectId={projectId} row={row} action={action.action} ticket={ticket} primary />
                  ) : null}
                  {/* The PR's other reasons for pr-fix beside the main button (worfy-pr-follow ticket 04), then Open checks as a link. */}
                  {step.more.map((each) =>
                    each.kind === 'pr-follow' ? (
                      <PrFollowButton key={each.action} projectId={projectId} row={row} action={each.action} ticket={ticket} />
                    ) : each.kind === 'link' ? (
                      <ExternalLink key={each.url} url={each.url} className="w-pr-inbox-button w-pr-inbox-button--link" testId="pr-inbox-next-step-link">
                        {each.label}
                      </ExternalLink>
                    ) : null,
                  )}
                </div>
                <div className="w-pr-inbox-facts">
                  <Fact name="CI">
                    <CiDot ci={row.ci} label />
                  </Fact>
                  {/* The Approvals cell in place of Review once main reads approvals (worfy-pr-review ticket 03). */}
                  {row.approvals !== undefined ? (
                    <Fact name="Approvals">
                      <ApprovalsCell approvals={row.approvals} viewer={viewer} />
                    </Fact>
                  ) : (
                    <Fact name="Review">
                      {review !== null ? (
                      <span data-testid="pr-inbox-review" data-value={row.reviewDecision ?? undefined}>
                        <Chip {...FACT_CHIP[review.status ?? 'open']} label={review.label} />
                      </span>
                    ) : (
                      <span className="w-pr-inbox-muted">None yet</span>
                    )}
                    </Fact>
                  )}
                  <Fact name="Merge">
                    {merge !== null ? (
                      <span data-testid="pr-inbox-merge" data-value={row.mergeStateStatus ?? undefined}>
                        <Chip {...FACT_CHIP[merge.tone]} label={merge.label} />
                      </span>
                    ) : (
                      <span className="w-pr-inbox-muted">Unknown</span>
                    )}
                  </Fact>
                  <Fact name="Size">
                    <Size row={row} />
                  </Fact>
                </div>
                <div className="w-pr-inbox-row__actions">
                  <ExternalLink url={row.url} className="w-pr-inbox-button w-pr-inbox-button--link" testId="pr-inbox-open-github">
                    Open on GitHub
                  </ExternalLink>
                  {story !== null ? (
                    <CodeStoryButton projectId={projectId} path={story} />
                  ) : (
                    <StoryBuildButton
                      key={`${row.repo}#${String(row.number)}`}
                      projectId={projectId}
                      target={{ kind: 'pr', repo: row.repo, number: row.number }}
                      title="Build the Code story of this pull request"
                      testId="pr-inbox-code-story"
                      className="w-pr-inbox-button"
                      savedKey={`${row.repo}#${String(row.number)}`}
                      readOnly={readOnly}
                    />
                  )}
                  <span style={{ flex: 1 }} />
                  {action?.kind === 'draft-replies' ? null : <DraftRepliesButton projectId={projectId} repo={row.repo} number={row.number} readOnly={readOnly} />}
                  <button type="button" className="w-pr-inbox-button" disabled={row.newSinceSeen === 0 || readOnly !== null} title={readOnly ?? undefined} onClick={onMarkSeen}>
                    Mark seen
                  </button>
                </div>
                <h4 className="w-pr-inbox-threads-head">
                  Threads
                  <span className="w-pr-inbox-threads-head__count w-mono" data-testid="pr-inbox-thread-count">
                    {open} open · {resolved} resolved
                    {row.unreadThreads === undefined ? null : ` · ${String(row.unreadThreads)} not read`}
                  </span>
                  <span style={{ flex: 1 }} />
                  {single ? null : (
                    <span className="w-pr-inbox-threads-head__keys" data-testid="pr-inbox-keys-hint" aria-hidden="true">
                      <kbd>↑</kbd>
                      <kbd>↓</kbd> next PR
                    </span>
                  )}
                </h4>
                <RowThreads row={row} now={now} render={render ?? undefined} drafts={drafts} />
              </>
            )
          }}
        </PrDrafts>
      </div>
    </article>
  )
}

// ── the view ─────────────────────────────────────────────────────────────────

export interface PrInboxBodyProps {
  name: string
  snapshot: PrInboxSnapshot
  tickets: readonly Ticket[]
  /** The Epics of the workflow model: their Code stories (worfy-code-stories ticket 10); absent — none. */
  epics?: readonly Epic[]
  now: number
  /** The key (`rowKey`) of the PR the user selected; null or a PR the snapshot no longer holds — the view picks one. */
  selected: string | null
  /** The group a sidebar row asked for: marked and scrolled into sight. */
  focusedGroup: PrInboxGroup | null
  /** A PR an entry asked for that the inbox does not hold. */
  missing: PullRef | null
  /** Why "Mark seen" failed, shown in the status line. */
  failure: string | null
  readOnly: string | null
  onSelect: (row: PrInboxRow) => void
  onMarkSeen: (row: PrInboxRow) => void
  /** The search bar under the heading (worfy-pr-review ticket 05); absent — none. */
  searchBar?: ReactNode
  /** A search shown: its results stand in place of the groups, its selected result in the pane; null or absent — the inbox. */
  results?: SearchPanes | null
  /** The read on opening the view is under way (worfy-polish 125): the status line says it reads, with the last read's time. */
  reading?: boolean
  /** Reads GitHub again when its first read failed (worfy-polish 622); absent — no Retry. */
  onRetry?: () => void
  /** Reads the PR Review mode shows again (worfy-pr-review ticket 09); absent — Review mode reads only its diff. */
  onRefreshPr?: (row: PrInboxRow) => void
  /** The review drafts of the Project on this machine, by draftKey (worfy-pr-review ticket 10): the chip `Review draft`. */
  reviewDrafts?: ReadonlyMap<string, PrReviewDraftRow>
}

/** The two panes of a search shown: the list of its results, and the result the pane shows. */
export interface SearchPanes {
  list: ReactNode
  /** The selected result as the pane shows it, with its inbox group (null when the inbox lacks it); null — none. */
  current: { group: PrInboxGroup | null; row: PrInboxRow } | null
  /** The results hold one PR: no ↑ ↓ hint. */
  single: boolean
  /** The results in order, for the column of Review mode; absent — the column lists none. */
  rows?: readonly PrInboxRow[]
  /** A result picked in the column of Review mode. */
  onPick?: (row: PrInboxRow) => void
  /** The search's answer is in: none runs, and it did not fail. Until then its rows say nothing of what left. */
  settled?: boolean
  /** The search runs: nothing is said to be missing yet. */
  running?: boolean
}

/**
 * The list folded into a column of 48 px beside Review mode (worfy-pr-review ticket 09): `← Results` or `← Inbox` gives
 * the list back, an avatar with its number picks another PR — Review mode closes on it, the draft stays. A comment typed
 * and not saved keeps Review mode open (leaveReviewMode).
 */
function ReviewColumn({ rows, current, viewer, results, onPick }: { rows: readonly PrInboxRow[]; current: PrInboxRow; viewer: string | null; results: boolean; onPick: (row: PrInboxRow) => void }) {
  const back = results ? 'Results' : 'Inbox'
  return (
    <nav className="w-pr-review-narrow" aria-label={back} data-testid="pr-review-column">
      <button type="button" className="w-pr-review-narrow__back" data-testid="pr-review-back" title="Back to the list (Escape). The draft stays." onClick={() => void leaveReviewMode()}>
        <span aria-hidden="true">←</span>
        <span>{back}</span>
      </button>
      {rows.map((row) => (
        <button
          key={rowKey(row)}
          type="button"
          className="w-pr-review-narrow__item"
          data-testid="pr-review-column-item"
          data-repo={row.repo}
          data-number={row.number}
          aria-current={rowKey(row) === rowKey(current) ? 'true' : undefined}
          title={`${row.repo}#${row.number} ${row.title}`}
          onClick={() => {
            if (leaveReviewMode()) onPick(row)
          }}
        >
          <Avatar login={row.author} viewer={viewer} small />
          <span className="w-mono">#{row.number}</span>
        </button>
      ))}
    </nav>
  )
}

/** The view over one snapshot, without IPC. */
export function PrInboxBody({ name, snapshot, tickets, epics = EMPTY_EPICS, now, selected, focusedGroup, missing, failure, readOnly, onSelect, onMarkSeen, searchBar = null, results = null, reading = false, onRetry, onRefreshPr, reviewDrafts }: PrInboxBodyProps) {
  const status = statusLines(snapshot, now)
  // Before the first read, or while the read on opening runs: the rows of the last read stay, with its time.
  const readingNow = snapshot.enabled && (reading || (snapshot.readAt === null && status.error === null))
  const groups = listedGroups(snapshot)
  const empty = results === null && snapshot.readAt !== null && groups.length === 0
  const shown = shownKey(snapshot, selected)
  const order = listOrder(snapshot)
  const current = results !== null ? (results.current ?? undefined) : shown === null ? undefined : order.find(({ row }) => rowKey(row) === shown)
  const currentTicket = current === undefined ? undefined : ticketOfRow(current.row, tickets)
  // Review mode on the PR the pane shows (worfy-pr-review ticket 09): it takes the pane's place, the list folds.
  const reviewOpen = useReviewMode((store) => store.open)
  const reviewing = current !== undefined && reviewOpenOn(reviewOpen, snapshot.projectId, current.row)
  // Review mode on a PR this view no longer lists (it left the inbox on a read; the search was cleared or changed):
  // closed, so the list takes its keys again and the PR does not come back in Review mode later. Only a finished read
  // decides: a search running again shows no rows until its answer, and an inbox read keeps the last ones.
  const listed = results !== null ? [...(results.rows ?? []), ...(results.current === null ? [] : [results.current.row])] : order.map(({ row }) => row)
  const decided = results !== null ? results.settled !== false : snapshot.readAt !== null && !readingNow
  const reviewGone = reviewOpen !== null && reviewOpen.projectId === snapshot.projectId && decided && !listed.some((row) => reviewOpenOn(reviewOpen, snapshot.projectId, row))
  // A comment typed there and not saved keeps Review mode in its place, on the PR as it was read last, whatever the view
  // would show instead (worfy-polish ticket 327): it closes, or gives way, once the comment is saved or cancelled.
  const unsaved = useReviewMode((store) => store.unsaved)
  const [reviewed, setReviewed] = useState<PrInboxRow | null>(null)
  if (reviewing && reviewed !== current.row) setReviewed(current.row)
  const kept = !reviewing && unsaved && reviewed !== null && reviewOpenOn(reviewOpen, snapshot.projectId, reviewed) ? (listed.find((row) => reviewOpenOn(reviewOpen, snapshot.projectId, row)) ?? reviewed) : null
  useEffect(() => {
    if (!reviewGone) return
    if (unsaved && reviewOpen !== null) sayUnsaved(`${reviewOpen.repo}#${reviewOpen.number} left the list. Save or cancel the comment you are writing: Review mode closes then`)
    else closeReviewMode()
  }, [reviewGone, unsaved, reviewOpen])
  // Another PR was asked for over it (a notification, the digest).
  const keptOver = kept !== null && !reviewGone && current !== undefined
  useEffect(() => {
    if (keptOver) sayUnsaved()
  }, [keptOver])
  const reviewRow = reviewing ? current.row : kept
  const review =
    reviewRow !== null ? (
      <>
        <ReviewColumn
          rows={results !== null ? (results.rows ?? []) : order.map(({ row }) => row)}
          current={reviewRow}
          viewer={snapshot.viewer}
          results={results !== null}
          onPick={(row) => (results !== null ? results.onPick?.(row) : onSelect(row))}
        />
        <ReviewMode key={rowKey(reviewRow)} projectId={snapshot.projectId} row={reviewRow} readOnly={reviewAway()} onRefresh={() => onRefreshPr?.(reviewRow)} viewer={snapshot.viewer} />
      </>
    ) : null
  // GitHub has not been read once: the outlines stand where the panes will, and say it in place of the status line.
  const firstRead = readingNow && snapshot.readAt === null && groups.length === 0 && results === null && review === null
  const pane =
    current !== undefined ? (
      // Keyed by the PR: another one starts with its own drafts, typed texts and scroll.
      <PrPane
        key={rowKey(current.row)}
        projectId={snapshot.projectId}
        group={current.group}
        row={current.row}
        ticket={currentTicket}
        story={currentTicket === undefined ? null : ticketStoryPath(epics.find((epic) => epic.epic === currentTicket.epic), currentTicket.num)}
        viewer={snapshot.viewer}
        now={now}
        readOnly={readOnly}
        single={results !== null ? results.single : order.length === 1}
        onMarkSeen={() => onMarkSeen(current.row)}
      />
    ) : null
  return (
    <div className="w-pr-inbox" data-testid="pr-inbox-view" data-project={snapshot.projectId}>
      <header className="w-pr-inbox__head">
        <h2 className="w-pr-inbox__heading">{name}</h2>
        <p role="status" className="w-pr-inbox__status" data-testid="pr-inbox-status">
          {!snapshot.enabled ? (
            <span data-testid="pr-inbox-off">Pull requests are not read for this Project: reading is off in Project settings, or none of its repositories is on GitHub.</span>
          ) : readingNow && !firstRead ? (
            <span data-testid="pr-inbox-reading">
              <SpinnerWords>Reading pull requests…</SpinnerWords>
            </span>
          ) : null}
          {readingNow && snapshot.readAt !== null ? (
            <span data-testid="pr-inbox-read-at" title={new Date(snapshot.readAt).toLocaleString()}>
              {lastReadText(snapshot.readAt, now)}
            </span>
          ) : null}
          {status.next !== null && !readingNow ? (
            <span className="w-pr-inbox__next" data-testid="pr-inbox-next" title={snapshot.nextSearchAt === null ? undefined : new Date(snapshot.nextSearchAt).toLocaleString()}>
              {status.next}
            </span>
          ) : null}
          {status.error !== null && !firstRead ? (
            snapshot.signInFailed === true ? (
              // GitHub refused the sign-in (worfy-auth-check ticket 07): the reason of the Project's GitHub access row, and Health check one click away.
              <span className="w-pr-inbox__status-error" data-testid="pr-inbox-error" data-sign-in="true">
                <span>GitHub refused the sign-in: {snapshot.error}</span>{' '}
                <OpenHealthCheck testId="pr-inbox-health" />
              </span>
            ) : (
              <span className="w-pr-inbox__status-error" data-testid="pr-inbox-error">
                {status.error}
              </span>
            )
          ) : null}
          {/* Nothing was read yet, so there are no rows to go on with; after a good read the next search is enough. */}
          {onRetry !== undefined && snapshot.enabled && snapshot.readAt === null && snapshot.error !== null && !readingNow ? (
            <Button variant="link" data-testid="pr-inbox-retry" onClick={onRetry}>
              Retry
            </Button>
          ) : null}
          {status.notice !== null ? <span data-testid="pr-inbox-notice">{status.notice}</span> : null}
          {failure !== null ? (
            <span className="w-pr-inbox__status-error" data-testid="pr-inbox-seen-failure">
              {failure}
            </span>
          ) : null}
        </p>
      </header>
      {searchBar}
      {missing !== null && results === null ? (
        <p role="alert" className="w-pr-inbox__missing" data-testid="pr-inbox-missing">
          {missingText(missing, snapshot)}
        </p>
      ) : null}
      {firstRead ? <PanesLoading /> : null}
      {snapshot.enabled && empty && review === null ? (
        <div className="w-pr-inbox-empty" data-testid="pr-inbox-empty">
          <span className="w-pr-inbox-empty__icon">
            <Icon name="check" />
          </span>
          <p className="w-pr-inbox-empty__title">No open pull requests and no review requests.</p>
          <p className="w-pr-inbox-empty__text">Your open pull requests and the reviews asked of you in this Project&apos;s repositories show here after a search.</p>
        </div>
      ) : null}
      {/* One place for both lists: a search begun or cleared does not mount Review mode again. */}
      {review !== null && (results !== null || snapshot.enabled || kept !== null) ? (
        <div className="w-pr-inbox__panes is-reviewing" data-testid="pr-review-panes">
          {review}
        </div>
      ) : null}
      {results === null && snapshot.enabled && groups.length > 0 && review === null ? (
        <div className="w-pr-inbox__panes">
          <nav className="w-pr-inbox-list" aria-label="Pull requests of the Project" data-testid="pr-inbox-list">
            {groups.map(({ group, rows }) => (
              <section
                key={group}
                className="w-pr-inbox-group"
                data-testid="pr-inbox-group"
                data-group={group}
                data-focused={focusedGroup === group ? 'true' : undefined}
                aria-label={PR_INBOX_GROUP_TITLES[group]}
              >
                <h3 className="w-pr-inbox-group__title">
                  <span className="w-pr-inbox-group__dot" aria-hidden="true" />
                  <span data-testid="pr-inbox-group-title">{PR_INBOX_GROUP_TITLES[group]}</span>
                  <span className="w-pr-inbox-group__count w-mono" data-testid="pr-inbox-group-count">
                    {rows.length}
                  </span>
                </h3>
                <ul className="w-pr-inbox-group__rows">
                  {rows.map((row) => (
                    <PrListItem
                      key={rowKey(row)}
                      group={group}
                      row={row}
                      ticket={ticketOfRow(row, tickets)}
                      viewer={snapshot.viewer}
                      now={now}
                      selected={shown === rowKey(row)}
                      onSelect={() => onSelect(row)}
                      draft={reviewDrafts?.get(draftKey(row.repo, row.number))}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </nav>
          {pane}
        </div>
      ) : null}
      {results !== null && review === null ? (
        <div className="w-pr-inbox__panes" data-testid="pr-search-panes">
          {results.list}
          {pane ?? (
            <div className="w-pr-inbox-pane" data-testid="pr-search-no-pane">
              {results.running === true ? null : <p className="w-pr-inbox__message w-pr-inbox__message--padded">Nothing selected: no pull request found to show here.</p>}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}

const EMPTY_TICKETS: readonly Ticket[] = []
const EMPTY_EPICS: readonly Epic[] = []

export interface PrInboxViewProps {
  /** The active Project; undefined while there is none. */
  project: Pick<ProjectView, 'id' | 'name' | 'path'> | undefined
}

/** The Pull requests view of one Project, kept current by main. */
export function PrInboxView({ project }: PrInboxViewProps) {
  if (project === undefined) return <p className="w-pr-inbox__message w-pr-inbox__message--padded">No project</p>
  // Keyed by the Project: another one starts with its own selection.
  return <ProjectPrInbox key={project.id} project={project} />
}

/** Whether ↑ or ↓ of this event is the view's: the view is shown, no field, menu or dialog has the key, no modifier. */
function listKey(event: KeyboardEvent, frame: HTMLElement | null): 1 | -1 | null {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return null
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null
  // The views of the shell stay mounted and hidden: only the shown one takes keys.
  if (frame === null || frame.closest('[hidden]') !== null) return null
  const target = event.target
  if (target instanceof Element && target !== document.body && target !== document.documentElement && !frame.contains(target)) return null
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest('textarea, input, select') !== null || layerOf(target) !== null)) return null
  return event.key === 'ArrowDown' ? 1 : -1
}

/** Whether this `/` is the view's: it puts the focus in the search field from anywhere in the shown view but a field. */
function slashKey(event: KeyboardEvent, frame: HTMLElement | null): boolean {
  if (event.key !== '/' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return false
  if (frame === null || frame.closest('[hidden]') !== null) return false
  const target = event.target
  if (target instanceof Element && target !== document.body && target !== document.documentElement && !frame.contains(target)) return false
  return !(target instanceof HTMLElement && (target.isContentEditable || target.closest('textarea, input, select') !== null || layerOf(target) !== null))
}

/** How old a read of the selected result may be before the window's focus reads it again. */
const PULL_STALE_MS = 60_000

/** A search row as the view shows it: one the inbox lacks has no "new since you looked", which only the inbox clears. */
const unseenless = (row: PrSearchRow): PrSearchRow => (row.inInbox || row.newSinceSeen === 0 ? row : { ...row, newSinceSeen: 0 })

/** The logins the Author chip offers besides Me: the authors of the rows shown, each once, not the user's own, at most 8. */
function authorsOf(rows: readonly PrInboxRow[], viewer: string | null): string[] {
  const seen = new Set<string>()
  for (const row of rows) {
    if (row.author === null || (viewer !== null && row.author.toLowerCase() === viewer.toLowerCase())) continue
    seen.add(row.author)
    if (seen.size === 8) break
  }
  return [...seen]
}

function ProjectPrInbox({ project }: { project: Pick<ProjectView, 'id' | 'name' | 'path'> }) {
  const { snapshot, error } = usePrInbox(project.id)
  const openRead = usePrInboxReading(project.id)
  // The review drafts on this machine, for the chip `Review draft` of a row (worfy-pr-review ticket 10).
  const reviewDrafts = useReviewDrafts(project.id)
  // Each time the view is shown — its tab, an entry of open.ts, another Project while it is shown — main reads GitHub
  // now, within its limits (worfy-polish 125); the views of the shell stay mounted, so this follows the shown view.
  const shown = useNavigation((store) => store.view === 'pull-requests')
  useEffect(() => {
    if (shown) readPrInboxOnOpen(project.id)
  }, [shown, project.id])
  const { model } = useWorkflow(project.path)
  const now = useNow()
  const readOnly = useReadOnly()
  const focus = usePrInboxFocus((store) => store.focus)
  const [selected, setSelected] = useState<string | null>(null)
  // The last ask of an entry (open.ts) this view took: a PR to select, or a group to show.
  const [taken, setTaken] = useState<PrInboxFocus | null>(null)
  // The ask whose PR its snapshot lacked: a later read that finds it selects it (worfy-polish 233), once.
  const [late, setLate] = useState<{ seq: number; found: boolean } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  /** A key moved the selection: the list follows it, and the focus too when it was on the list. */
  const moved = useRef(false)

  const markSeen = (row: PrInboxRow): void => {
    if (readOnly !== null) return
    void markPullSeen(project.id, row.repo, row.number).then((refused) => setFailure(refused === undefined ? null : `Mark seen failed: ${readableReason(refused)}`))
  }

  /** The user chose this PR: the pane shows it, and main hears it was seen. An asked PR found later no longer takes the pane. */
  const select = (row: PrInboxRow): void => {
    setSelected(rowKey(row))
    setLate(null)
    markSeen(row)
  }

  // An ask for this Project is taken once its snapshot is there: the asked PR is selected; an asked group gets its first PR.
  let pick = selected
  if (focus !== null && focus.projectId === project.id && snapshot !== undefined && focus.seq !== taken?.seq) {
    setTaken(focus)
    const found = focus.pr === null ? null : findRow(snapshot, focus.pr)
    const first = focus.pr === null && focus.group !== null ? listedGroups(snapshot).find(({ group }) => group === focus.group)?.rows[0] : undefined
    if (found !== null) pick = rowKey(found.row)
    else if (first !== undefined) pick = rowKey(first)
    setLate(focus.pr !== null && focus.pr.search !== true && found === null ? { seq: focus.seq, found: false } : null)
  } else if (shown && late !== null && !late.found && late.seq === taken?.seq && taken.pr !== null && snapshot !== undefined) {
    // The asked PR the snapshot lacked, found by a later read (worfy-polish 233): selected as on opening — only while
    // the view is shown, so a hidden view marks nothing seen, and only until the user chooses a PR (select clears it).
    const found = findRow(snapshot, taken.pr)
    if (found !== null) {
      pick = rowKey(found.row)
      setLate({ seq: late.seq, found: true })
    }
  }
  // The view's own pick is made once — on the first snapshot with PRs, or when the selected PR leaves it — and then
  // kept: a later snapshot that reorders the groups does not move the pane off a PR whose draft is being typed.
  // It does not mark the PR seen; only the user's click, key or entry does.
  if (snapshot !== undefined && snapshot.enabled) pick = shownKey(snapshot, pick)
  if (pick !== selected) setSelected(pick)
  const takenRow = taken?.pr == null || snapshot === undefined ? null : findRow(snapshot, taken.pr)
  const missing = taken?.pr != null && taken.pr.search !== true && snapshot !== undefined && takenRow === null ? taken.pr : null
  const focusedGroup = taken !== null && taken.pr === null ? taken.group : null

  // ── the search (worfy-pr-review ticket 05) ──
  const search = usePrSearch(project.id)
  const field = useRef<HTMLInputElement>(null)
  /** The result the user chose, of the search it was chosen in: a new search selects its first result by itself. */
  const [found, setFound] = useState<{ search: string; key: string } | null>(null)
  /** The result the pane shows, while these results stand: rows that the repeat after a rate-limit pause puts above it do not move the pane. */
  const [held, setHeld] = useState<string | null>(null)
  /**
   * The results the inbox lacks, read by `prSearch.pull` when selected, by `rowKey` and the `updatedAt` the results
   * gave: a later search that finds the PR changed reads it again.
   */
  const [pulls, setPulls] = useState<Readonly<Record<string, PrSearchPull>>>({})
  const pulling = useRef(new Set<string>())
  /** Reads on their way, so a second focus does not ask again. */
  const reading = useRef(new Set<string>())
  /** Refresh asked to read the selected PR past main's memory. */
  const forced = useRef(false)
  const searchId = search.shown === null ? null : `${search.shown.scope} ${search.shown.text}`
  // "N new since you looked" belongs to the inbox: a PR it lacks is never marked seen (spec, implementation decisions 2).
  const resultRows = useMemo(() => (search.shown === null ? null : (search.result?.rows ?? []).map(unseenless)), [search.shown, search.result])
  const chosen = found !== null && found.search === searchId ? resultRows?.find((each) => rowKey(each) === found.key) : undefined
  const currentResult = chosen ?? resultRows?.find((each) => rowKey(each) === held) ?? resultRows?.[0]
  // No rows while a search the user started runs, so `held` ends with the results it is of.
  const heldNow = currentResult === undefined ? null : rowKey(currentResult)
  if (heldNow !== held) setHeld(heldNow)
  const pullKey = currentResult !== undefined && !currentResult.inInbox ? `${rowKey(currentResult)} ${currentResult.updatedAt}` : null
  const pulled = pullKey === null ? undefined : pulls[pullKey]
  // A read older than the result (a refused read, or main's memory behind GitHub) gives way to the result's row, and so
  // does a read from before the search answered: CI and mergeability change while `updatedAt` stays.
  const beforeSearch = pulled?.readAt != null && search.result !== null && Date.parse(pulled.readAt) < Date.parse(search.result.searchedAt)
  const pulledRow =
    pulled?.row != null && currentResult !== undefined && !beforeSearch && !(Date.parse(pulled.row.updatedAt) < Date.parse(currentResult.updatedAt)) ? pulled.row : null
  const groupOf = (row: PrSearchRow): PrInboxGroup | null => (row.inInbox && snapshot !== undefined ? (findRow(snapshot, row)?.group ?? null) : null)
  const viewer = snapshot?.viewer ?? search.result?.viewer ?? null
  const sameText = (each: { query: string; scope: string }, text: string, scope: string): boolean => text !== '' && each.query.trim() === text && each.scope === scope
  const savedHit = search.saved.find((each) => sameText(each, search.text.trim(), search.scope)) ?? null
  const shownHit = search.shown === null ? null : (search.saved.find((each) => sameText(each, search.shown!.text, search.shown!.scope)) ?? null)
  const invalid = search.shown !== null && search.text.trim() === search.shown.text ? (search.result?.notices.find((notice) => notice.kind === 'invalid')?.text ?? null) : null
  const pullNotices: readonly PrSearchNotice[] = pulled?.notices ?? []

  /** The user chose this result: the pane shows it; a PR of the inbox is a look main hears, as in the inbox. */
  const selectResult = (row: PrSearchRow): void => {
    if (searchId !== null) setFound({ search: searchId, key: rowKey(row) })
    if (row.inInbox) markSeen(row)
  }

  /** Reads the result into `pulls`; `refresh` past main's memory. A failed read again keeps the row read before. */
  const pull = (key: string, row: PrSearchRow, refresh: boolean): void => {
    if (reading.current.has(key)) return
    reading.current.add(key)
    const { repo, number, updatedAt } = row
    void invoke('prSearch.pull', { projectId: project.id, repo, number, updatedAt, ...(refresh ? { refresh: true } : {}) }).then((answer) => {
      reading.current.delete(key)
      const value: PrSearchPull = answer.ok ? answer.value : { row: null, readAt: null, notices: [{ kind: 'failed', text: `${repo}#${number} could not be read: ${readableReason(answer.error)}`, url: null }] }
      setPulls((before) => {
        const old = before[key]
        return { ...before, [key]: value.row === null && old?.row != null ? { ...old, notices: value.notices } : value }
      })
    })
  }
  // A selected result the inbox lacks is read once per `updatedAt` the results gave, in the shape of the inbox's row
  // (main answers from its memory while GitHub's updatedAt is that one).
  useEffect(() => {
    if (pullKey === null || currentResult === undefined || pulling.current.has(pullKey)) return
    pulling.current.add(pullKey)
    const refresh = forced.current
    forced.current = false
    pull(pullKey, currentResult, refresh)
    // Once per PR: the row is that of the render that selected it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pullKey])

  // The window's focus reads the selected PR again once its read is older than 60 s (spec, implementation decisions 9).
  const latest = useRef<{ key: string | null; row: PrSearchRow | undefined; readAt: string | null; pull: typeof pull }>({ key: null, row: undefined, readAt: null, pull })
  useLayoutEffect(() => {
    latest.current = { key: pullKey, row: currentResult, readAt: pulled?.readAt ?? null, pull }
  })
  useEffect(() => {
    const onFocus = (): void => {
      const { key, row, readAt, pull: read } = latest.current
      if (key === null || row === undefined || readAt === null || Date.now() - Date.parse(readAt) <= PULL_STALE_MS) return
      read(key, row, true)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  /**
   * Review mode reads its PR again (worfy-pr-review ticket 09): a PR of the inbox with the inbox's read, within its
   * limits; a result the inbox lacks past main's memory.
   */
  const refreshPr = (row: PrInboxRow): void => {
    const result = resultRows?.find((each) => rowKey(each) === rowKey(row))
    if (result !== undefined && !result.inInbox) pull(`${rowKey(result)} ${result.updatedAt}`, result, true)
    else readPrInboxOnOpen(project.id)
  }

  /** Refresh of the results reads the selected PR again too, past main's memory. */
  const refresh = (): void => {
    pulling.current.clear()
    forced.current = true
    setPulls({})
    search.refresh()
  }

  // After an ask is taken: it is cleared, so the view coming back does not take it again; the PR is marked
  // seen, as a click on it does, and what was asked for is scrolled into sight.
  const takenSeq = taken?.seq
  useEffect(() => {
    if (taken === null) return
    if (usePrInboxFocus.getState().focus?.seq === taken.seq) usePrInboxFocus.setState({ focus: null })
    if (takenRow === null && taken.pr?.search === true) {
      // Not in the inbox, and it need not be: the search for this one PR, where its row leads to the draft.
      const text = `${taken.pr.repo}#${taken.pr.number}`
      search.setText(text)
      search.run(text, 'project')
    }
    // An entry opens the inbox: a search shown gives way to it.
    else if (search.shown !== null) search.clear()
    if (takenRow !== null) markSeen(takenRow.row)
    const selector =
      takenRow !== null
        ? `[data-testid="pr-inbox-row"][data-repo="${CSS.escape(takenRow.row.repo)}"][data-number="${takenRow.row.number}"]`
        : taken.pr === null && taken.group !== null
          ? `[data-testid="pr-inbox-group"][data-group="${taken.group}"]`
          : null
    // jsdom has no scrollIntoView.
    if (selector !== null) root.current?.querySelector(selector)?.scrollIntoView?.({ block: 'nearest' })
    // Once per ask: the row and the read-only hint are those of the render that took it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takenSeq])

  // The asked PR a later read found (worfy-polish 233): marked seen and scrolled into sight, as on opening.
  const foundLate = late?.found === true ? late.seq : null
  useEffect(() => {
    if (foundLate === null || takenRow === null) return
    markSeen(takenRow.row)
    root.current?.querySelector(`[data-testid="pr-inbox-row"][data-repo="${CSS.escape(takenRow.row.repo)}"][data-number="${takenRow.row.number}"]`)?.scrollIntoView?.({ block: 'nearest' })
    // Once per find: the row is that of the render that found it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foundLate])

  // ↑ and ↓ move the selection along the list, from anywhere in the shown view but a field.
  // The handler is bound once; it moves along the order of the last render.
  // This ref and the others the bound handlers read are set in layout effects, within the commit: a passive effect may
  // run a task after the rows are on screen (on a loaded machine), and a key pressed in between met the old rows.
  const move = useRef<(step: 1 | -1) => void>(() => undefined)
  useLayoutEffect(() => {
    move.current = (step) => {
      if (resultRows !== null) {
        const at = currentResult === undefined ? -1 : resultRows.indexOf(currentResult)
        const next = resultRows[Math.max(0, Math.min(resultRows.length - 1, at + step))]
        if (next === undefined || next === currentResult) return
        moved.current = true
        selectResult(next)
        return
      }
      if (snapshot === undefined || !snapshot.enabled) return
      const order = listOrder(snapshot)
      const shown = shownKey(snapshot, selected)
      const at = order.findIndex(({ row }) => rowKey(row) === shown)
      const next = order[Math.max(0, Math.min(order.length - 1, at + step))]
      if (next === undefined || rowKey(next.row) === shown) return
      moved.current = true
      select(next.row)
    }
  })
  /** Enter on a result: Start review with the Project's last choice (spec, implementation decisions 12). */
  const startOn = useRef<(target: HTMLElement) => boolean>(() => false)
  useLayoutEffect(() => {
    startOn.current = (target) => {
      const item = target.closest<HTMLElement>('[data-testid="pr-search-results"] [data-testid="pr-inbox-row"]')
      if (item === null || resultRows === null) return false
      const row = resultRows.find((each) => each.repo === item.dataset.repo && String(each.number) === item.dataset.number)
      // A PR of one's own is not reviewed: Enter only selects it.
      if (row === undefined || (viewer !== null && row.author?.toLowerCase() === viewer.toLowerCase())) return false
      selectResult(row)
      openReviewMode({ projectId: project.id, repo: row.repo, number: row.number }, lastReviewChoice(project.id), reviewAway() !== null)
      return true
    }
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      // Review mode shown in this view takes its keys: ↑ ↓ move along its files, Escape closes it (pr-review/ReviewMode.tsx).
      // Open on another Project's PR, or on one this view no longer shows, it takes none.
      if (root.current?.querySelector('[data-testid="pr-review-mode"]') != null) return
      if (event.key === 'Enter' && !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.target instanceof HTMLElement && root.current?.contains(event.target) === true) {
        if (startOn.current(event.target)) {
          event.preventDefault()
          return
        }
      }
      if (slashKey(event, root.current)) {
        event.preventDefault()
        field.current?.focus()
        return
      }
      const step = listKey(event, root.current)
      if (step === null) return
      event.preventDefault()
      move.current(step)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (!moved.current || selected === null) return
    moved.current = false
    const item = root.current?.querySelector<HTMLElement>(`[data-testid="pr-inbox-row"][data-selected="true"]`)
    item?.scrollIntoView?.({ block: 'nearest' })
    if (document.activeElement instanceof HTMLElement && document.activeElement.closest('[data-testid="pr-inbox-list"], [data-testid="pr-search-results"]') !== null) item?.querySelector('button')?.focus()
  }, [selected, found])

  let content: ReactNode
  // Main refused, and what it said before has nothing to show: no pull request, and no reason of its own.
  const unread = snapshot === undefined || (snapshot.enabled && snapshot.readAt === null && snapshot.error === null && !openRead)
  if (error !== undefined && unread)
    content = (
      <div className="w-pr-inbox__message--padded">
        <LoadFailed text="Pull requests could not be read" reason={error} onRetry={() => readPrInboxAgain(project.id)} />
      </div>
    )
  else if (snapshot === undefined)
    content = (
      <div className="w-pr-inbox">
        <header className="w-pr-inbox__head">
          <h2 className="w-pr-inbox__heading">{project.name}</h2>
        </header>
        <PanesLoading />
      </div>
    )
  else
    content = (
      <PrInboxBody
        name={project.name}
        snapshot={snapshot}
        tickets={model?.tickets ?? EMPTY_TICKETS}
        epics={model?.epics ?? EMPTY_EPICS}
        now={now}
        selected={selected}
        focusedGroup={focusedGroup}
        missing={missing}
        failure={failure}
        readOnly={readOnly}
        onSelect={select}
        onMarkSeen={markSeen}
        reading={openRead}
        onRetry={() => readPrInboxAgain(project.id)}
        onRefreshPr={refreshPr}
        reviewDrafts={reviewDrafts}
        searchBar={<SearchBar search={search} authors={authorsOf(resultRows ?? listOrder(snapshot).map(({ row }) => row), viewer)} readOnly={readOnly} invalid={invalid} savedHit={savedHit} fieldRef={field} />}
        results={
          resultRows === null
            ? null
            : {
                list: (
                  <SearchResults
                    search={{ ...search, refresh }}
                    rows={resultRows}
                    savedHit={shownHit}
                    pullNotices={pullNotices}
                    now={now}
                    renderRow={(row) => (
                      <PrListItem
                        key={rowKey(row)}
                        group={groupOf(row)}
                        row={row}
                        ticket={ticketOfRow(row, model?.tickets ?? EMPTY_TICKETS)}
                        viewer={viewer}
                        now={now}
                        selected={currentResult === row}
                        onSelect={() => selectResult(row)}
                        draft={reviewDrafts.get(draftKey(row.repo, row.number))}
                      />
                    )}
                  />
                ),
                current: currentResult === undefined ? null : { group: groupOf(currentResult), row: pulledRow === null ? currentResult : unseenless(pulledRow) },
                single: resultRows.length === 1,
                rows: resultRows,
                settled: !search.running && search.result !== null,
                running: search.running,
                onPick: (row) => {
                  const found = resultRows.find((each) => rowKey(each) === rowKey(row))
                  if (found !== undefined) selectResult(found)
                },
              }
        }
      />
    )
  return (
    <div ref={root} className="w-pr-inbox__frame">
      {content}
    </div>
  )
}

/** The view of the window: the Pull requests of the active Project. */
export function PullRequestsView() {
  return <PrInboxView project={activeProject(useProjects())} />
}
