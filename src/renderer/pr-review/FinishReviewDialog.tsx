// The Finish review dialog (worfy-pr-review ticket 11; spec, implementation decisions, 7; ADR-0112): the review as it
// will go to GitHub, and Submit review — the one POST, on the person's click (`prReview.submit`, pr-review-submit.ts).
//
// - Summary, the verdict Comment / Approve / Request changes — always starting on Comment; an Agent review's suggested
//   verdict is a line beside it, never chosen by itself — and every comment exactly as it goes: `path:line` and its
//   text, «by the agent» on a comment the agent wrote and the person did not edit, Remove on each (the comment stays
//   in the draft until a Submit takes the rest).
// - The dialog keeps the texts it opened with: a change of the draft while it is open does not change what goes, and main
//   refuses the Submit when the draft got a comment the dialog did not show (worfy-polish ticket 496). One
//   change it takes: GitHub did not confirm a Submit (of this dialog, or of one closed before its answer), and the texts
//   that went are locked, or they are free again. A summary typed since stands under the one that went (worfy-polish 354).
// - Inactive: Approve and Request changes on the person's own PR; Comment and Request changes without a summary and
//   without comments (GitHub needs a body); Submit while a comment is not on a changed line (GitHub refuses the review
//   whole) or review-draft-lint found something in the texts (`prReview.check`, run again as they change).
// - The commit the comments are numbered on (`anchoredOn`, else `startedOn`) is the one they go on. A head past it:
//   «Your comments are on <a>; the head is <b>.» and Submit on <a>. A head that moved while the dialog was open comes
//   back from main, which posts nothing then, and the dialog shows it before the next click.
// - After a Submit that did not go through Review mode reads the draft again (onFailed): the bar, Discard and the next
//   opening of the dialog show the state after it (worfy-polish ticket 348).
// - Enter does not submit: a click on Submit or ⌘↵ in the dialog does, once; a second one while it runs does nothing.
// - A summary the person changed and did not submit stays with the PR while worfy runs (typedSummary): Cancel and Finish
//   review again give it back. One left as the draft has it is not kept, so the next text of the draft shows. A summary
//   the agent wrote after the person typed theirs stands under the field, with Add it to yours (worfy-polish ticket 326).
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { failureReason } from '../../shared/ipc/channels'
import '../../shared/ipc/pr-review'
import { submitPending, type PrReviewSubmitAnswer, type ReviewComment, type ReviewDraft, type ReviewEvent } from '../../shared/ipc/pr-review'
import { invoke } from '../ipc'
import { useKeptFocus } from '../theme/kept-focus'
import { Dialog } from '../theme/kit/Dialog'
import { Radio, RadioGroup } from '../theme/kit/RadioGroup'
import { EVENT_WORDS, forgetSummary, keepSummary, openOutside, plural, short, typedSummary, type TypedSummary } from './review-store'

const OWN_PULL = 'GitHub does not let you approve or request changes on your own pull request'
const NEEDS_TEXT = 'GitHub needs a summary or a comment for this verdict'
const OFF_LINES = 'Remove the comments not on a changed line first: GitHub refuses the whole review with one of them'
const LINT_CLEAN = 'Checked: no workflow traces, no AI signature, no personal data'
/** How long the texts rest before review-draft-lint checks them again. */
const CHECK_PAUSE_MS = 400

const EVENTS: readonly ReviewEvent[] = ['COMMENT', 'APPROVE', 'REQUEST_CHANGES']

const whereOf = (comment: ReviewComment): string => `${comment.path}:${comment.start_line === undefined ? comment.line : `${comment.start_line}–${comment.line}`}`

export interface FinishReviewDialogProps {
  projectId: string
  repo: string
  number: number
  /** The draft as Finish review found it: the dialog keeps these texts. */
  draft: ReviewDraft
  /** The draft as it is now; null while it cannot be read. Its texts are taken only when a Submit locked or freed them. */
  current: ReviewDraft | null
  /** The head of the PR the view shows. */
  head: string
  /** The PR is the person's own: no Approve, no Request changes. */
  mine: boolean
  /** The places in the draft of the comments not on a changed line (Review mode knows them). */
  off: ReadonlySet<number>
  onClose: () => void
  /** GitHub has the review: posted now, or found there after a Submit whose answer was lost. */
  /** `since` — another summary typed while the Submit ran, which did not go; null without one. */
  onSubmitted: (answer: PrReviewSubmitAnswer, event: ReviewEvent, comments: number, since: string | null) => void
  /** A Submit was refused or failed, which may have changed the draft. Also after the dialog closed. */
  onFailed: () => void
}

interface Shown {
  index: number
  comment: ReviewComment
  by: 'person' | 'agent'
}

type Lint = { state: 'checking' } | { state: 'clean' } | { state: 'findings'; findings: string[] } | { state: 'broken'; reason: string }

/** What the dialog holds from the draft, as it opens and when a Submit locked or freed the texts. */
function openedOn(draft: ReviewDraft, off: ReadonlySet<number>, typed: TypedSummary | undefined) {
  // A Submit GitHub did not confirm, or one worfy stopped in: its texts went and may be on GitHub (ADR-0112).
  const unfinished = submitPending(draft)
  return {
    body: draft.payload.body,
    // A Submit that did not finish goes with the texts that went: nothing typed since replaces them.
    typed: unfinished ? undefined : typed,
    /** The summary typed since the texts went, shown beside them. */
    since: unfinished && typed !== undefined && typed.text.trim() !== '' && typed.text !== draft.payload.body ? typed.text : null,
    commit: draft.anchoredOn ?? draft.startedOn,
    unfinished,
    stopped: draft.state === 'submitting',
    suggested: draft.suggestedEvent,
    comments: draft.payload.comments.map<Shown>((comment, index) => ({ index, comment, by: draft.anchors[index]?.by ?? 'person' })),
    off: new Set(off),
  }
}

export function FinishReviewDialog({ projectId, repo, number, draft, current, head, mine, off, onClose, onSubmitted, onFailed }: FinishReviewDialogProps) {
  const titleId = useId()
  // The texts it opened with, kept: a draft that changes while it is open changes nothing here.
  const [opened, setOpened] = useState(() => openedOn(draft, off, typedSummary(projectId, repo, number)))
  // A Submit that did not finish goes again with its own texts, which may be on GitHub already.
  const [event, setEvent] = useState<ReviewEvent>(opened.unfinished ? (draft.payload.event ?? 'COMMENT') : 'COMMENT')
  const [summary, setSummary] = useState(opened.typed?.text ?? opened.body)
  /** The agent's summary written since the person typed theirs, until it is added; null — none. */
  const [agentSummary, setAgentSummary] = useState(() =>
    opened.typed !== undefined && draft.bodyBy === 'agent' && opened.body.trim() !== '' && opened.body !== opened.typed.over && opened.body !== opened.typed.text ? opened.body : null,
  )
  const [removed, setRemoved] = useState<ReadonlySet<number>>(new Set())
  const [headNow, setHeadNow] = useState(head)
  const [reason, setReason] = useState<string | null>(null)
  const [checked, setChecked] = useState<{ of: string; lint: Lint } | null>(null)
  const [sending, setSending] = useState(false)
  const sendingNow = useRef(false)
  // A Submit ended and left the texts locked (GitHub did not confirm it), or free again (GitHub refused them): the dialog
  // is on that draft now. Not while one runs: its answer is still to come.
  if (!sending && current?.state === 'draft' && submitPending(current) !== opened.unfinished) {
    const next = openedOn(current, off, typedSummary(projectId, repo, number))
    setOpened(next)
    if (next.unfinished) setEvent(current.payload.event ?? 'COMMENT')
    setSummary(next.typed?.text ?? next.body)
    setAgentSummary(null)
    setRemoved(new Set())
  }

  const list = useMemo(() => opened.comments.filter((each) => !removed.has(each.index)), [opened, removed])
  const offShown = list.filter((each) => opened.off.has(each.index))
  const comments = useMemo(() => list.map((each) => each.comment), [list])
  const moved = headNow.toLowerCase() !== opened.commit.toLowerCase()

  // review-draft-lint over the texts as they would go, again whenever they change.
  const texts = JSON.stringify([event, summary, comments])
  const lint: Lint = checked?.of === texts ? checked.lint : { state: 'checking' }
  useEffect(() => {
    let current = true
    const of = texts
    const timer = setTimeout(() => {
      void invoke('prReview.check', { projectId, repo, number, event, body: summary, comments }).then((answer) => {
        if (!current) return
        if (!answer.ok) setChecked({ of, lint: { state: 'broken', reason: failureReason('prReview.check', answer.error) } })
        else if (answer.value.reason !== null) setChecked({ of, lint: { state: 'broken', reason: answer.value.reason } })
        else setChecked({ of, lint: answer.value.findings.length > 0 ? { state: 'findings', findings: answer.value.findings } : { state: 'clean' } })
      })
    }, CHECK_PAUSE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
    // `texts` holds what is checked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [texts])

  const needsText = event !== 'APPROVE' && summary.trim() === '' && list.length === 0
  const why =
    mine && event !== 'COMMENT' ? OWN_PULL : needsText ? NEEDS_TEXT : offShown.length > 0 ? OFF_LINES : lint.state === 'findings' ? 'review-draft-lint found something in the texts: change them first' : sending ? 'Submitting…' : null

  /** Keeps the summary for the next opening when it is not the draft's; `noted` — the agent's one still stands beside it. */
  const keep = (text: string, noted = agentSummary !== null): void => {
    if (opened.unfinished) return
    if (text === opened.body) forgetSummary(projectId, repo, number)
    else keepSummary(projectId, repo, number, { text, over: noted && opened.typed !== undefined ? opened.typed.over : opened.body })
  }
  // Kept as it is typed, not on Cancel only: the dialog also goes when its PR leaves the list.
  const typeSummary = (text: string): void => {
    setSummary(text)
    keep(text)
  }
  const addAgentSummary = (): void => {
    if (agentSummary === null) return
    const text = summary.trim() === '' ? agentSummary : `${summary.trimEnd()}\n\n${agentSummary}`
    setSummary(text)
    setAgentSummary(null)
    keep(text, false)
  }

  /** GitHub takes no verdict but Comment on the person's own PR, and an unfinished Submit goes again as it was. */
  const canChoose = (each: ReviewEvent): boolean => !(mine && each !== 'COMMENT') && !(opened.unfinished && each !== event)
  const choose = (each: ReviewEvent): void => {
    if (canChoose(each)) setEvent(each)
  }
  // Remove takes its comment away: the next comment, or without one the summary, has the focus.
  useKeptFocus({ in: '.w-pr-review-finish', rows: '.w-pr-review-finish__item', or: () => document.querySelector<HTMLElement>('.w-pr-review-finish__summary') })

  const close = (): void => {
    keep(summary)
    onClose()
  }

  const send = (): void => {
    if (why !== null || sendingNow.current) return
    sendingNow.current = true
    setSending(true)
    setReason(null)
    const sentEvent = event
    const count = comments.length
    // Main refuses a comment of the draft it is not told of: one written since the dialog opened.
    const left = opened.comments.filter((each) => removed.has(each.index)).map((each) => each.comment)
    void invoke('prReview.submit', { projectId, repo, number, event, body: summary, comments, ...(left.length === 0 ? {} : { removed: left }), commit: opened.commit, head: headNow })
      .then((answer) => {
        if (!answer.ok) {
          setReason(failureReason('prReview.submit', answer.error))
          onFailed()
          return
        }
        if (answer.value.outcome === 'submitted' || answer.value.outcome === 'already-submitted') {
          // Typed here or in the dialog opened again meanwhile: it goes with the review, so the person is given it.
          const typed = typedSummary(projectId, repo, number)?.text ?? ''
          forgetSummary(projectId, repo, number)
          onSubmitted(answer.value, sentEvent, count, typed.trim() === '' || typed === summary ? null : typed)
          return
        }
        if (answer.value.head !== null) setHeadNow(answer.value.head)
        setReason(answer.value.reason)
        onFailed()
      })
      .finally(() => {
        sendingNow.current = false
        setSending(false)
      })
  }

  return (
    <Dialog
      open
      onClose={close}
      labelledBy={titleId}
      className="w-pr-review-finish"
      data-testid="pr-review-finish-dialog"
      closeOnBackdrop={false}
      onModifierKey={(key) => {
        if (key.key !== 'Enter' || !(key.metaKey || key.ctrlKey) || key.shiftKey || key.altKey) return false
        send()
        return true
      }}
    >
      <h3 id={titleId} className="w-pr-review-finish__title">
        Submit review to{' '}
        <span className="w-mono">
          {repo}#{number}
        </span>
      </h3>
      {opened.unfinished ? (
        <p className="w-pr-review-finish__stripe" role="status" data-testid="pr-review-dialog-unfinished">
          {opened.stopped ? 'A Submit of this review did not finish.' : 'GitHub did not confirm this review.'} Submit the same texts again: worfy first looks whether GitHub has it already.
        </p>
      ) : null}
      {moved ? (
        <p className="w-pr-review-finish__stripe" role="status" data-testid="pr-review-dialog-moved">
          <b>
            Your comments are on {short(opened.commit)}; the head is {short(headNow)}.
          </b>{' '}
          They go on the lines of {short(opened.commit)}, where you wrote them. GitHub may show a comment on a line {short(headNow)} changed as outdated.
        </p>
      ) : null}
      <label className="w-pr-review-finish__label" htmlFor={`${titleId}-summary`}>
        Summary
      </label>
      <textarea
        id={`${titleId}-summary`}
        className="w-pr-review-finish__summary"
        data-testid="pr-review-summary"
        placeholder="What you think of the change as a whole. Markdown."
        value={summary}
        readOnly={opened.unfinished}
        onChange={(change) => typeSummary(change.target.value)}
      />
      {opened.since !== null ? (
        <div className="w-pr-review-finish__agent" role="note" data-testid="pr-review-typed-since">
          <span className="w-pr-review-finish__agent-head">
            <b>You typed another summary since</b>
            <span className="w-changes__muted">It is not in this Submit. Copy it if you need it: it goes when GitHub has the review.</span>
          </span>
          <span className="w-pr-review-finish__body">{opened.since}</span>
        </div>
      ) : null}
      {agentSummary !== null ? (
        <div className="w-pr-review-finish__agent" role="note" data-testid="pr-review-agent-summary">
          <span className="w-pr-review-finish__agent-head">
            <b>The agent wrote a summary too</b>
            <span className="w-changes__muted">Yours above is the one that goes.</span>
            <span className="w-changes__spacer" />
            <button type="button" className="w-pr-inbox-button" onClick={addAgentSummary}>
              Add it to yours
            </button>
          </span>
          <span className="w-pr-review-finish__body">{agentSummary}</span>
        </div>
      ) : null}
      <div className="w-pr-review-finish__verdict">
        <RadioGroup className="w-segmented" aria-label="Verdict" value={event} onValueChange={choose}>
          {EVENTS.map((each) => {
            const own = mine && each !== 'COMMENT'
            const off = !canChoose(each)
            return (
              <Radio key={each} value={each} className="w-segmented__item" aria-disabled={off} title={own ? OWN_PULL : undefined} data-testid={`pr-review-event-${each}`}>
                {EVENT_WORDS[each]}
              </Radio>
            )
          })}
        </RadioGroup>
        {opened.suggested !== undefined ? (
          <span className="w-pr-review-finish__suggests" data-testid="pr-review-dialog-suggests">
            The agent suggests: <b>{EVENT_WORDS[opened.suggested]}</b> <span className="w-changes__muted">— you choose</span>
          </span>
        ) : null}
      </div>
      <p className="w-pr-review-finish__label" data-testid="pr-review-dialog-count">
        {plural(list.length - offShown.length, 'comment')} will be posted on <span className="w-mono">{short(opened.commit)}</span>, exactly as below
      </p>
      {list.length > 0 ? (
        <ul className="w-pr-review-finish__list">
          {list.map(({ index, comment, by }) => (
            <li key={index} className={`w-pr-review-finish__item${opened.off.has(index) ? ' is-off' : ''}`} data-testid="pr-review-dialog-comment">
              <span className="w-pr-review-finish__where w-mono" data-testid="pr-review-dialog-where">
                {whereOf(comment)}
                {by === 'agent' ? <span className="w-pr-review-flag w-pr-review-flag--agent">by the agent</span> : null}
              </span>
              {opened.off.has(index) ? <span className="w-pr-review-flag">Not posted · not on a changed line</span> : null}
              {opened.unfinished ? null : (
                <button type="button" className="w-pr-review-finish__remove" onClick={() => setRemoved((set) => new Set(set).add(index))}>
                  Remove
                </button>
              )}
              <span className="w-pr-review-finish__body" data-testid="pr-review-dialog-body">
                {comment.body}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="w-changes__muted w-pr-review-finish__none">No line comments: only the summary goes.</p>
      )}
      <div className={`w-pr-review-finish__lint is-${lint.state}`} data-testid="pr-review-dialog-lint">
        {lint.state === 'checking'
          ? 'Checking the texts…'
          : lint.state === 'clean'
            ? LINT_CLEAN
            : lint.state === 'broken'
              ? lint.reason
              : `review-draft-lint found: ${lint.findings.join('; ')}`}
      </div>
      {reason !== null ? (
        <p className="w-pr-review-finish__reason" role="alert" data-testid="pr-review-dialog-reason">
          {reason}{' '}
          <a href={`https://github.com/${repo}/pull/${number}`} onClick={(click) => openOutside(click, `https://github.com/${repo}/pull/${number}`)}>
            Open on GitHub
          </a>
        </p>
      ) : null}
      <div className="w-pr-review-finish__bar">
        <span className="w-changes__muted">One request to GitHub. Nothing was sent before this click.</span>
        <span className="w-changes__spacer" />
        <button type="button" className="w-pr-inbox-button" data-testid="pr-review-dialog-cancel" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="w-pr-inbox-button w-pr-inbox-button--primary"
          data-testid="pr-review-submit"
          aria-disabled={why !== null}
          title={why ?? 'Click or ⌘↵; Enter alone does not submit'}
          onClick={send}
          onKeyDown={(key) => {
            // A button takes Enter as a click: here only a click or ⌘↵ submits.
            if (key.key === 'Enter' && !key.metaKey && !key.ctrlKey) key.preventDefault()
          }}
        >
          {sending ? 'Submitting…' : moved ? `Submit on ${short(opened.commit)}` : 'Submit review'}
        </button>
      </div>
    </Dialog>
  )
}
