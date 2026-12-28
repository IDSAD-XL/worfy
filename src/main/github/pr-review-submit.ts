// Submit review (worfy-pr-review ticket 11, ADR-0112): the review of someone else's PR goes to GitHub as one POST, only
// on the person's click in the Finish review dialog, with exactly the texts the dialog shows. The third write of main to
// GitHub, beside the two of pr-reply-send.ts (ADR-0105, point 4), and built the same way: look, check, mark, one POST.
//
// Submit, in this order, one at a time per draft file:
// 1. The draft as the file has it (pr-review-draft.ts). Nothing while the Session of an Agent review writes it, nor
//    for a review submitted already. The texts shown must be the file's: the verdict and the summary the person chose
//    (the summary may be new — it goes into the file with the mark), and each comment shown one of the file's, as it
//    is. A comment the person removed in the dialog (`removed`) is not posted; one of the file the dialog did not show, as
//    the agent asked for one more wrote it since, refuses the Submit, which would drop it (worfy-polish ticket 496). A draft whose
//    Submit GitHub did not confirm (submitPending: the mark `submitting` left by a crash, or the words of UNCONFIRMED)
//    takes exactly the texts that went and no others. The commit the dialog says the comments go on must be the
//    draft's (`anchoredOn`, else `startedOn`): the lines of each comment are numbered on it, so the review goes on it —
//    never on a later head, where the numbers name other lines.
// 2. The account the Project's Profile names (`github.account`); none named — nothing is posted.
// 3. A draft whose Submit GitHub did not confirm first reads the reviews of the PR, before any other check, and looks
//    for the one that Submit made: this account's, on the same commit, with the same body, in any state, given no
//    earlier than the mark less the clock skew, with exactly the draft's line comments. Found — the draft is only
//    marked submitted. None within LISTING_WAIT_MS of the mark — refused (GitHub may list a review late), the mark
//    kept. None later — the Submit goes on with the same texts; the mark stays until the mark of its POST (step 6), so
//    a refusal of the checks below leaves the texts locked.
// 4. review-draft-lint over those texts (the body of the POST): the traces of the workflow, an AI signature, personal
//    data, the length — the Team reviewer's lint.json when the Project has one (`--untiered`: the draft has no
//    tiers), else the template's lengths. A finding, or a lint that could not run, and nothing is posted.
// 5. GitHub as it is now, by reads only: the PR (its head; the author — Approve and Request changes on the account's own
//    PR are refused), a head that moved since the dialog opened is refused with the head now, so the dialog says so
//    before the person submits on the old commit; then the files of the diff on that commit — every comment on a line
//    of a hunk, a range within one hunk (GitHub refuses the review whole otherwise, 422), and a comment on deleted lines
//    on the same text as when it was written: a PR moved to another base without a push has other lines under the same
//    numbers, and GitHub would take the comment there (worfy-polish ticket 541).
// 6. The mark `submitting` in the file with the texts that go and its time, then the file read again, then one
//    `POST repos/{o}/{r}/pulls/{n}/reviews` as that account, its body `{ commit_id, event, body, comments }` from the
//    file, without a byte added. GitHub's answer marks the draft `submitted` with the review's link. A refusal of
//    GitHub (4xx) takes the draft back to `draft` with GitHub's reason and the comments it had before the mark:
//    nothing was created. A mark that could not be written (a full disk) is taken back: no POST, the draft as it was.
//    Any other failure — 5xx, the network, gh's time limit — takes it back with UNCONFIRMED in
//    the reason and the texts that went, and the next Submit looks first. Never retried by itself.
// - Never: a request without `event` (a pending review on GitHub), a second POST on one click, resolve, re-request
//   review, dismiss, merge.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { ChangesPrRef, DiffHunk } from '../../shared/changes/types'
import { LISTING_WAIT_MS, markAge, oldLinesChanged, submitPending, UNCONFIRMED, type PrReviewSubmitAnswer, type ReviewComment, type ReviewDraft, type ReviewEvent } from '../../shared/ipc/pr-review'
import { PrDiffs, patchHunks, type GhReader } from '../changes/github'
import type { GithubAccount } from '../workflow/profile'
import { isSignInFailure, NO_GITHUB_HEALTH, type GithubHealth } from './github-health'
import { lintRulesPath, noAccountReason, type LintRun } from './pr-reply-send'
import { reviewPayloadOf, type PrReviewDrafts } from './pr-review-draft'
import { accountAuth, GhExitError, type GhEnv, type GhRunner } from './prs'

export type { LintRun }
export { UNCONFIRMED }
export const NO_ACCOUNT =
  "Not submitted: the Project's Profile names no GitHub account (github.account). Set it to the account reviews go from; worfy never posts as the gh login of the machine"
export const AGENT_WRITING = 'Not submitted: the agent is still writing the review. Wait until it finishes, or stop it'
export const OWN_PULL = 'GitHub does not let you approve or request changes on your own pull request'
/** A Submit GitHub did not confirm, not listed by GitHub within LISTING_WAIT_MS of its mark yet. */
export const NOT_LISTED_YET = 'GitHub did not confirm the review, and it has not listed it yet — try again in a minute'
/** GitHub needs a body for these verdicts: a summary or a comment. */
export const NEEDS_TEXT = 'GitHub needs a summary or a comment for this verdict'
/** How many pages of the PR's reviews, and of the line comments of one, a Submit GitHub did not confirm reads to find it. */
const REVIEW_PAGES_MAX = 30
/** How far GitHub's clock may be behind this machine's: a review given this long before the mark may still be it. */
const CLOCK_SKEW_MS = 2 * 60_000

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const firstLine = (text: string): string => text.trim().split('\n')[0]?.trim() ?? ''
const sameSha = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
/** GitHub keeps a body as sent, but line ends may come back as LF and trailing white space may go. */
const sameText = (a: string, b: string): boolean => a.replace(/\r\n/gu, '\n').trimEnd() === b.replace(/\r\n/gu, '\n').trimEnd()
const sameComment = (a: ReviewComment, b: ReviewComment): boolean =>
  a.path === b.path && a.line === b.line && a.side === b.side && a.start_line === b.start_line && a.start_side === b.start_side && a.body === b.body
/** The commit the comments of a draft are numbered on, which the review goes on. */
export const draftCommitOf = (draft: Pick<ReviewDraft, 'anchoredOn' | 'startedOn'>): string => draft.anchoredOn ?? draft.startedOn
const whereOf = (comment: ReviewComment): string => `${comment.path}:${comment.start_line === undefined ? comment.line : `${comment.start_line}–${comment.line}`}`

/**
 * The arguments of review-draft-lint for Submit, the draft on stdin: the Team reviewer's lint.json of the Project with
 * --untiered (a draft the person wrote has no tiers: each text is held to its largest length), else the template's.
 */
export const submitLintArgs = (root: string, rules: string | null): string[] => ['-', '-C', root, ...(rules === null ? [] : ['--rules', rules, '--untiered'])]

/** The texts the dialog shows and Submit sends. */
export interface SubmittedTexts {
  event: ReviewEvent
  body: string
  comments: readonly ReviewComment[]
}

/** What Submit gets from the dialog: the texts, and the comments it showed that the person removed there; absent — none. */
type SubmitInput = SubmittedTexts & { removed?: readonly ReviewComment[] | undefined; commit: string; head: string }

/** The refusal of a Submit whose dialog did not show `comments` of the draft: the Submit would take them out of it unread. */
export const unseenReason = (comments: readonly ReviewComment[]): string =>
  `Not submitted: the draft has ${comments.length === 1 ? 'a comment' : `${comments.length} comments`} this dialog did not show — ${comments.map(whereOf).join('; ')}. Close the dialog and press Finish review again to see ${comments.length === 1 ? 'it' : 'them'}`

export interface PrReviewSubmitterOptions {
  /** gh, as the PR inbox runs it; WORFY_GH points it at a stand-in in tests. */
  run: GhRunner
  /** The GitHub account the Project's Profile names (`github.account`); null, with the reason, when there is none, and then nothing is posted. */
  account: (root: string) => Promise<GithubAccount>
  drafts: Pick<PrReviewDrafts, 'draft' | 'changeNow'>
  /** The Project's Profile folder: the Team reviewer's lint.json lies there. */
  profileDir: (root: string) => Promise<{ dir: string | null; reason: string | null }>
  /** review-draft-lint with submitLintArgs and `draft` on its stdin. */
  lint: (draft: string, root: string, rules: string | null) => Promise<LintRun>
  /** What a Submit tells Health check, as Send does. Nothing by default. */
  health?: GithubHealth
  /** The folder Health check keeps GitHub's refusals of the repository `repo` by (repoFolder, ./inbox.ts). The Project's root by default. */
  folder?: (root: string, repo: string) => Promise<string>
}

/** A refusal before any POST, with the reason the dialog shows. */
class Refusal extends Error {
  constructor(
    message: string,
    readonly head: string | null = null,
  ) {
    super(message)
  }
}

export class PrReviewSubmitter {
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly diffs = new PrDiffs()
  private readonly health: GithubHealth

  constructor(private readonly options: PrReviewSubmitterOptions) {
    this.health = options.health ?? NO_GITHUB_HEALTH
  }

  /** The check of the dialog: review-draft-lint over the texts shown. Never reaches GitHub. */
  async check(root: string, repo: string, pr: number, texts: SubmittedTexts): Promise<{ findings: string[]; reason: string | null }> {
    const lint = await this.lint(root, texts)
    return lint.kind === 'findings' ? { findings: lint.findings, reason: null } : lint.kind === 'clean' ? { findings: [], reason: null } : { findings: [], reason: lint.reason }
  }

  /** Submit, on the person's click: see the head of the file. One at a time per PR. */
  submit(root: string, repo: string, pr: number, input: SubmitInput): Promise<PrReviewSubmitAnswer> {
    const key = `${root}\n${repo.toLowerCase()}#${pr}`
    const before = this.queues.get(key) ?? Promise.resolve()
    const next = before.then(
      () => this.submitNow(root, repo, pr, input),
      () => this.submitNow(root, repo, pr, input),
    )
    const settled = next.catch(() => undefined)
    this.queues.set(key, settled)
    void settled.then(() => {
      if (this.queues.get(key) === settled) this.queues.delete(key)
    })
    return next
  }

  private async submitNow(root: string, repo: string, pr: number, input: SubmitInput): Promise<PrReviewSubmitAnswer> {
    const answer = async (outcome: PrReviewSubmitAnswer['outcome'], reason: string | null, extra: { reviewUrl?: string | null; head?: string | null } = {}): Promise<PrReviewSubmitAnswer> => ({
      outcome,
      reason,
      reviewUrl: extra.reviewUrl ?? null,
      head: extra.head ?? null,
      draft: (await this.options.drafts.draft(root, repo, pr)).draft,
    })
    try {
      // 1. The draft, and the texts shown in it.
      const draft = await this.read(root, repo, pr)
      const texts = textsOf(draft, input)
      // 2. As the Project's account, and no other.
      const { account, reason: missing } = await this.options.account(root)
      if (account === null) {
        const refusal = noAccountReason('Not submitted', NO_ACCOUNT, missing)
        this.health.signInFailed(root, refusal)
        throw new Refusal(refusal)
      }
      let env: GhEnv
      try {
        env = await accountAuth({ account: () => Promise.resolve(account), run: this.options.run })(root)
      } catch (error) {
        // Of the account, whatever the repository.
        if (isSignInFailure(messageOf(error))) this.health.signInFailed(root, messageOf(error))
        throw new Refusal(`Not submitted: ${messageOf(error)}`)
      }
      const folder = (await this.options.folder?.(root, repo)) ?? root
      const get = async (path: string): Promise<string> => this.options.run(['api', path], root, env)
      const commit = draftCommitOf(draft)
      // 3. A Submit that may have landed looks on GitHub first, before any other check: found, it is only marked.
      if (submitPending(draft)) {
        let found: { url: string | null } | null
        try {
          found = await this.posted(get, repo, pr, account, commit, draft)
        } catch (error) {
          this.health.failed(root, messageOf(error), folder)
          throw new Refusal(`Not submitted: ${UNCONFIRMED} before, and worfy could not look whether it is on GitHub now: ${firstLine(messageOf(error))}`)
        }
        if (found !== null) {
          const marked = await this.markSubmitted(root, repo, pr, found.url)
          this.health.answered(root, folder)
          return answer('already-submitted', marked, { reviewUrl: found.url })
        }
        // GitHub lists none. Soon after the mark that is no proof: GitHub may list a review late. Later, this Submit
        // goes on with the same texts; the mark stays until the mark of its POST, so a refusal below keeps the lock.
        if (markAge(draft) < LISTING_WAIT_MS) throw new Refusal(`Not submitted: ${NOT_LISTED_YET}`)
      }
      // 4. The check over exactly those texts.
      const lint = await this.lint(root, texts)
      if (lint.kind === 'findings') throw new Refusal(`Not submitted: review-draft-lint found ${lint.findings.join('; ')}`)
      if (lint.kind === 'broken') throw new Refusal(lint.reason)
      // 5. GitHub as it is now: the head, the author, the lines of the diff on the commit.
      let pull: PullNow
      try {
        pull = pullSchema.parse(JSON.parse(await get(`repos/${repo}/pulls/${pr}`)))
      } catch (error) {
        this.health.failed(root, messageOf(error), folder)
        throw new Refusal(`Not submitted: worfy could not read ${repo}#${pr} on GitHub: ${firstLine(messageOf(error))}`)
      }
      if (input.event !== 'COMMENT' && pull.user?.login?.toLowerCase() === account.toLowerCase()) throw new Refusal(OWN_PULL)
      if (!sameSha(pull.head.sha, input.head)) throw new Refusal(`Not submitted: the head of ${repo}#${pr} moved to ${pull.head.sha.slice(0, 7)} since the dialog opened. Look at it again`, pull.head.sha)
      const off = await this.offLines(texts.comments, anchorsOf(draft, texts.comments), { who: root, get }, { kind: 'pr', repo, number: pr, headOid: commit, baseOid: pull.base.sha }, sameSha(pull.head.sha, commit))
      if (off.length > 0) throw new Refusal(`Not submitted: a comment goes only on a line of the diff on ${commit.slice(0, 7)} — ${off.join('; ')}. Move it to a changed line or remove it`)
      // 6. The mark, the file read again, one POST. The draft as it was before the mark comes back on GitHub's refusal.
      let before: ReviewDraft | null = null
      // A mark that could not be written is taken back: nothing is posted, so the draft stays as it was.
      const marking = await this.options.drafts.changeNow(
        root,
        repo,
        pr,
        (current) => {
          before = current
          return markSubmitting(current, texts, input.removed, commit, new Date().toISOString())
        },
        { orDrop: true },
      )
      const marked = (await this.options.drafts.draft(root, repo, pr)).draft
      if (marking.problem !== null || marked === null || marked.state !== 'submitting' || before === null)
        throw new Refusal(`Not submitted: the draft could not be marked before the POST${marking.problem === null ? '' : `: ${marking.problem}`}`)
      return await this.post(root, repo, pr, folder, env, marked, before, answer)
    } catch (error) {
      if (error instanceof Refusal) return answer('refused', error.message, { head: error.head })
      return answer('refused', `Not submitted: ${messageOf(error)}`)
    }
  }

  /**
   * The one POST, from the draft marked `submitting`; its answer marks the draft. GitHub's refusal gives the draft back
   * its comments as they were before the mark (`before`): nothing was created, and a comment removed in the dialog is
   * the person's again. Any other failure keeps the texts that went, which the next Submit looks for.
   */
  private async post(
    root: string,
    repo: string,
    pr: number,
    folder: string,
    env: GhEnv,
    marked: ReviewDraft,
    before: ReviewDraft,
    answer: (outcome: PrReviewSubmitAnswer['outcome'], reason: string | null, extra?: { reviewUrl?: string | null }) => Promise<PrReviewSubmitAnswer>,
  ): Promise<PrReviewSubmitAnswer> {
    const payload = reviewPayloadOf(marked)
    const body = JSON.stringify({ commit_id: draftCommitOf(marked), event: payload.event, body: payload.body, comments: payload.comments })
    const temp = await mkdtemp(join(tmpdir(), 'worfy-review-'))
    try {
      const file = join(temp, 'review.json')
      await writeFile(file, body)
      let printed: string
      try {
        printed = await this.options.run(['api', '--method', 'POST', `repos/${repo}/pulls/${pr}/reviews`, '--input', file], root, env, 'all')
      } catch (error) {
        this.health.failed(root, messageOf(error), folder)
        const refused = refusedByGithub(error)
        const reason = refused !== null ? `GitHub refused the review: ${refused}` : `${UNCONFIRMED}: ${firstLine(messageOf(error))}. Submit again: worfy first looks whether it is on GitHub already`
        await this.options.drafts
          .changeNow(root, repo, pr, (current) => {
            if (current === null || current.state !== 'submitting') throw new Error('not submitting')
            if (refused === null) return { ...current, state: 'draft', error: reason }
            const next: ReviewDraft = { ...current, state: 'draft', error: reason, payload: { ...current.payload, comments: before.payload.comments }, anchors: before.anchors }
            delete next.submittingAt
            return next
          })
          .catch(() => undefined)
        return answer('failed', reason)
      }
      this.health.answered(root, folder)
      const url = urlOf(printed)
      return answer('submitted', await this.markSubmitted(root, repo, pr, url), { reviewUrl: url })
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  }

  /** Marks the draft submitted; null when it is, else why the file could not say so (the review is on GitHub either way). */
  private async markSubmitted(root: string, repo: string, pr: number, url: string | null): Promise<string | null> {
    try {
      const done = await this.options.drafts.changeNow(root, repo, pr, (current) => {
        if (current === null) throw new Error('the draft is gone')
        const next: ReviewDraft = { ...current, state: 'submitted', submittedAt: new Date().toISOString() }
        delete next.error
        if (url === null) delete next.reviewUrl
        else next.reviewUrl = url
        return next
      })
      if (done.problem !== null) return `Submitted, but the draft file does not say so yet: ${done.problem}`
      return null
    } catch (error) {
      return `Submitted, but the draft file does not say so: ${messageOf(error)}`
    }
  }

  /**
   * The review the Submit of `draft` that GitHub did not confirm created, when GitHub lists it; null when it lists none.
   * It is a review of `account` on `commit` with the draft's body, in any state (a reviewer may have dismissed it
   * since), given no earlier than the mark `submitting` less the clock skew, with exactly the draft's line comments —
   * so an earlier review of the same texts, or one of the same body with other comments, is not taken for it.
   */
  private async posted(get: (path: string) => Promise<string>, repo: string, pr: number, account: string, commit: string, draft: ReviewDraft): Promise<{ url: string | null } | null> {
    const since = draft.submittingAt === undefined ? Number.NaN : Date.parse(draft.submittingAt) - CLOCK_SKEW_MS
    const wanted = draft.payload.comments.map((comment) => `${comment.path}\n${comment.body.replace(/\r\n/gu, '\n').trimEnd()}`).sort()
    for (let page = 1; page <= REVIEW_PAGES_MAX; page++) {
      const reviews = z.array(reviewSchema).parse(JSON.parse(await get(`repos/${repo}/pulls/${pr}/reviews?per_page=100&page=${page}`)))
      for (const review of reviews) {
        if (review.user?.login?.toLowerCase() !== account.toLowerCase() || review.commit_id == null || !sameSha(review.commit_id, commit) || !sameText(review.body ?? '', draft.payload.body)) continue
        const given = review.submitted_at == null ? Number.NaN : Date.parse(review.submitted_at)
        if (!Number.isNaN(since) && !(given >= since)) continue
        if (review.id == null) continue
        const comments = await this.reviewComments(get, repo, pr, review.id)
        const got = comments.map((comment) => `${comment.path}\n${comment.body.replace(/\r\n/gu, '\n').trimEnd()}`).sort()
        if (got.length === wanted.length && got.every((each, at) => each === wanted[at])) return { url: review.html_url ?? null }
      }
      if (reviews.length < 100) return null
    }
    return null
  }

  /** The line comments GitHub lists for review `id`. */
  private async reviewComments(get: (path: string) => Promise<string>, repo: string, pr: number, id: number): Promise<{ path: string; body: string }[]> {
    const all: { path: string; body: string }[] = []
    for (let page = 1; page <= REVIEW_PAGES_MAX; page++) {
      const comments = z.array(reviewCommentSchema).parse(JSON.parse(await get(`repos/${repo}/pulls/${pr}/reviews/${id}/comments?per_page=100&page=${page}`)))
      all.push(...comments)
      if (comments.length < 100) break
    }
    return all
  }

  /**
   * The comments GitHub would refuse on the diff of `pr` at its commit: a file not in it or without lines, a line not
   * in a hunk, a range across hunks; and those it would put under other deleted lines than they were written on, by
   * their `anchors`. Reads `pulls/{n}/files` when the commit is the head, else
   * `compare/{base}...{commit}`. GitHub lists only so many files (300 of a compare): when it stopped there, a file it
   * did not list may be in the diff, and GitHub decides (worfy-polish ticket 431).
   */
  private async offLines(comments: readonly ReviewComment[], anchors: ReviewDraft['anchors'], reader: GhReader, pr: ChangesPrRef, atHead: boolean): Promise<string[]> {
    if (comments.length === 0) return []
    let listing
    try {
      listing = await this.diffs.files(reader, pr, atHead ? { kind: 'all' } : { kind: 'compare', repo: pr.repo, ref: pr.baseOid })
    } catch (error) {
      throw new Refusal(`Not submitted: worfy could not read the diff of ${pr.repo}#${pr.number} on GitHub: ${firstLine(messageOf(error))}`)
    }
    const hunks = new Map<string, DiffHunk[] | null>()
    for (const each of listing.files) hunks.set(each.file.path, each.patch === null ? null : patchHunks(each.patch))
    const off: string[] = []
    for (const [index, comment] of comments.entries()) {
      const file = hunks.get(comment.path)
      if (file === undefined) {
        if (listing.truncatedAt === null) off.push(`${whereOf(comment)} is not a file of the diff`)
      } else if (file === null) off.push(`${whereOf(comment)} is in a file GitHub shows no lines of`)
      else {
        const last = hunkOf(file, comment.side, comment.line)
        if (last === -1) off.push(`${whereOf(comment)} is not on a changed line`)
        else if (comment.start_line !== undefined && hunkOf(file, comment.start_side ?? comment.side, comment.start_line) !== last) off.push(`${whereOf(comment)} covers lines of two hunks`)
        else if (oldLinesChanged(comment, anchors[index]!.text, file)) off.push(`${whereOf(comment)} is on a deleted line that is another one now: the base of the pull request changed`)
      }
    }
    return off
  }

  private async read(root: string, repo: string, pr: number): Promise<ReviewDraft> {
    const read = await this.options.drafts.draft(root, repo, pr)
    // A problem beside the draft is a change not written yet: the mark `submitting` writes it, or nothing is posted.
    if (read.draft === null) throw new Refusal(`Not submitted: ${read.problem ?? `there is no review draft of ${repo}#${pr}`}`)
    return read.draft
  }

  private async lint(root: string, texts: SubmittedTexts): Promise<{ kind: 'clean' } | { kind: 'findings'; findings: string[] } | { kind: 'broken'; reason: string }> {
    const folder = await this.options.profileDir(root)
    const rules = folder.dir === null ? null : lintRulesPath(folder.dir)
    const draft = JSON.stringify({ payload: { event: texts.event, body: texts.body, comments: texts.comments } })
    let run: LintRun
    try {
      run = await this.options.lint(draft, root, rules !== null && existsSync(rules) ? rules : null)
    } catch (error) {
      return { kind: 'broken', reason: `Not submitted: review-draft-lint could not run: ${messageOf(error)}` }
    }
    if (run.code === 1) return { kind: 'findings', findings: run.stdout.split('\n').map((line) => line.trim()).filter((line) => line !== '') }
    // Clean means these texts were checked; anything else is no check at all.
    if (run.code !== 0 || !/clean \(/u.test(run.stdout)) return { kind: 'broken', reason: `Not submitted: review-draft-lint gave exit ${run.code ?? 'none'}${firstLine(run.stderr) ? `: ${firstLine(run.stderr)}` : ''}` }
    return { kind: 'clean' }
  }
}

/**
 * The texts that go, checked against the draft: a draft submitted or written by the agent now, a commit or a text the
 * file does not hold, a comment of the file the dialog did not show, a verdict GitHub refuses without a text — refused.
 */
function textsOf(draft: ReviewDraft, input: SubmitInput): SubmittedTexts {
  if (draft.state === 'submitted') throw new Refusal(`Submitted already${draft.reviewUrl === undefined ? '' : `: ${draft.reviewUrl}`}`)
  if (draft.agent?.state === 'writing') throw new Refusal(AGENT_WRITING)
  const commit = draftCommitOf(draft)
  if (!sameSha(commit, input.commit)) throw new Refusal(`Not submitted: the comments are on ${commit.slice(0, 7)} now, not on ${input.commit.slice(0, 7)}. Look at them again`)
  const texts: SubmittedTexts = { event: input.event, body: input.body, comments: input.comments }
  if (input.event !== 'APPROVE' && input.body.trim() === '' && input.comments.length === 0) throw new Refusal(NEEDS_TEXT)
  if (submitPending(draft)) {
    // The texts of the Submit GitHub did not confirm, and no others: they may be on GitHub already.
    const was = draft.payload
    const same = was.event === input.event && was.body === input.body && was.comments.length === input.comments.length && was.comments.every((comment, at) => sameComment(comment, input.comments[at]!))
    if (!same) throw new Refusal(`Not submitted: ${UNCONFIRMED} for other texts. Submit those, and worfy first looks whether they are on GitHub`)
    return texts
  }
  const taken = new Set<number>()
  for (const comment of input.comments) {
    const at = draft.payload.comments.findIndex((each, index) => !taken.has(index) && sameComment(each, comment))
    if (at === -1) throw new Refusal(`Not submitted: the draft changed meanwhile — ${whereOf(comment)} is not in it as shown. Look at it again`)
    taken.add(at)
  }
  refuseUnseen(draft, input.comments, input.removed)
  return texts
}

/**
 * Refuses when the draft has a comment that is neither among those that go nor among those the person removed in the
 * dialog: an agent asked for one more comment, or another window, wrote it since (worfy-polish ticket 496).
 */
function refuseUnseen(draft: ReviewDraft, comments: readonly ReviewComment[], removed: readonly ReviewComment[] = []): void {
  const shown = [...comments, ...removed]
  const unseen = draft.payload.comments.filter((comment) => {
    const at = shown.findIndex((each) => sameComment(each, comment))
    if (at !== -1) shown.splice(at, 1)
    return at === -1
  })
  if (unseen.length > 0) throw new Refusal(unseenReason(unseen))
}

/** The anchors the draft keeps with `comments`, in their order. */
function anchorsOf(draft: ReviewDraft, comments: readonly ReviewComment[]): ReviewDraft['anchors'] {
  const taken = new Set<number>()
  return comments.map((comment) => {
    const index = draft.payload.comments.findIndex((each, place) => !taken.has(place) && sameComment(each, comment))
    const anchor = draft.anchors[index]
    if (index === -1 || anchor === undefined) throw new Refusal('The draft changed meanwhile')
    taken.add(index)
    return anchor
  })
}

/** The draft marked `submitting`, holding exactly the texts that go: the comments shown, in their order, with their anchors. */
function markSubmitting(current: ReviewDraft | null, texts: SubmittedTexts, removed: readonly ReviewComment[] | undefined, commit: string, at: string): ReviewDraft {
  if (current === null) throw new Refusal('There is no review draft')
  if (current.state === 'submitted') throw new Refusal('Submitted already')
  if (current.agent?.state === 'writing') throw new Refusal(AGENT_WRITING)
  if (!sameSha(draftCommitOf(current), commit)) throw new Refusal('The comments moved meanwhile')
  const anchors = anchorsOf(current, texts.comments)
  // Again, on the file as it is now: the checks since the first look took seconds.
  refuseUnseen(current, texts.comments, removed)
  const next: ReviewDraft = {
    ...current,
    state: 'submitting',
    payload: { ...current.payload, event: texts.event, body: texts.body, comments: texts.comments.map((comment) => ({ ...comment })) },
    anchors,
    submittingAt: at,
    ...(texts.body === current.payload.body ? {} : { bodyBy: 'person' as const }),
  }
  delete next.error
  return next
}

/** The hunk `line` of `side` is in, by its place; -1 when it is in none. */
function hunkOf(hunks: readonly DiffHunk[], side: ReviewComment['side'], line: number): number {
  return hunks.findIndex((hunk) => hunk.lines.some((each) => (side === 'RIGHT' ? each.kind !== 'del' && each.newLine === line : each.kind !== 'add' && each.oldLine === line)))
}

/** GitHub's reason when it refused the request (an HTTP status 4xx but 408): nothing was created then. Null otherwise. */
function refusedByGithub(error: unknown): string | null {
  const status = /\(HTTP (\d{3})\)/u.exec(messageOf(error))?.[1]
  if (status === undefined || !status.startsWith('4') || status === '408') return null
  const said = error instanceof GhExitError ? githubMessage(error.output) : null
  return said ?? firstLine(messageOf(error))
}

/** The `message` of GitHub's error body, with the messages of its `errors`; null without one. */
function githubMessage(output: string): string | null {
  const start = output.indexOf('{')
  const end = output.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    const parsed = z.object({ message: z.string(), errors: z.array(z.union([z.string(), z.object({ message: z.string() }).loose()])).optional() }).loose().parse(JSON.parse(output.slice(start, end + 1)))
    const more = (parsed.errors ?? []).map((each) => (typeof each === 'string' ? each : each.message))
    return [parsed.message, ...more].join(': ')
  } catch {
    return null
  }
}

/** `html_url` of the review GitHub created; null when the answer has none. */
function urlOf(printed: string): string | null {
  const start = printed.indexOf('{')
  const end = printed.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    const url: unknown = (JSON.parse(printed.slice(start, end + 1)) as { html_url?: unknown }).html_url
    return typeof url === 'string' && url.startsWith('https://') ? url : null
  } catch {
    return null
  }
}

const pullSchema = z.object({ head: z.object({ sha: z.string().min(7) }).loose(), base: z.object({ sha: z.string().min(7) }).loose(), user: z.object({ login: z.string() }).loose().nullish() }).loose()
type PullNow = z.infer<typeof pullSchema>

const reviewSchema = z
  .object({ id: z.number().nullish(), user: z.object({ login: z.string() }).loose().nullish(), body: z.string().nullish(), html_url: z.string().nullish(), commit_id: z.string().nullish(), submitted_at: z.string().nullish() })
  .loose()
const reviewCommentSchema = z.object({ path: z.string(), body: z.string() }).loose()
