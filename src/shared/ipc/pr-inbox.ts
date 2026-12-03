// The `prInbox` domain (worfy-pr-inbox ticket 02): the open PRs of the user and the review requests to the user in
// the repositories of a Project, grouped by whose move it is (src/main/github/inbox.ts reads them with gh). The reader
// never writes to GitHub (ADR-0105); the one write is `prInbox.send` below, on the user's click (ticket 05). `prInbox.markSeen` writes only `pr-inbox.json` in the
// Project's data folder (ADR-0005): what the user has seen, as ids, a sha and a time, never a text.
//
// A Linked machine gets the snapshot of the Project machine through these channels and never polls GitHub itself.
import { z } from 'zod'
import { invokeChannel, eventChannel } from './channels'
import { ciStateSchema } from './checks'

/** The groups of the view, in the order it shows them. */
export const PR_INBOX_GROUPS = ['needs-review', 'needs-answer', 'needs-fix', 'ready', 'waiting'] as const
export const prInboxGroupSchema = z.enum(PR_INBOX_GROUPS)
export type PrInboxGroup = z.infer<typeof prInboxGroupSchema>

/**
 * The groups whose pull requests need the user: they make the count on the Pull requests rail button and the
 * «N PR need you» of a Project card (src/main/ipc/project-pulse.ts).
 */
export const PR_NEED_YOU: ReadonlySet<PrInboxGroup> = new Set<PrInboxGroup>(['needs-review', 'needs-answer', 'needs-fix'])

/** What the view calls each group. */
export const PR_INBOX_GROUP_TITLES: Readonly<Record<PrInboxGroup, string>> = {
  'needs-review': 'Needs my review',
  'needs-answer': 'Needs my answer',
  'needs-fix': 'Needs a fix',
  ready: 'Ready',
  waiting: 'Waiting on others',
}

export const prInboxCommentSchema = z.object({
  /** GitHub's node id. */
  id: z.string(),
  databaseId: z.number().int().nullable(),
  /** The login; null for a deleted account. */
  author: z.string().nullable(),
  body: z.string(),
  createdAt: z.string(),
  url: z.string(),
})
export type PrInboxComment = z.infer<typeof prInboxCommentSchema>

export const prInboxThreadSchema = z.object({
  id: z.string(),
  isResolved: z.boolean(),
  isOutdated: z.boolean(),
  path: z.string().nullable(),
  line: z.number().int().nullable(),
  /** The side of the diff `line` is on (GitHub `diffSide`): LEFT — a line of the base, RIGHT — of the head; absent reads as RIGHT. */
  side: z.enum(['LEFT', 'RIGHT']).optional(),
  viewerCanReply: z.boolean(),
  /** The last comments of the thread, oldest first. */
  comments: z.array(prInboxCommentSchema),
})
export type PrInboxThread = z.infer<typeof prInboxThreadSchema>

/**
 * A reviewer of a PR as the Approvals cell lists them (worfy-pr-review ticket 03): their latest review, or their review
 * request still open. `login` is a user's login, a team's `org/slug`, or, for a team the account cannot see (`hidden`),
 * a name worfy gives it.
 */
export const prReviewerSchema = z.object({
  login: z.string(),
  kind: z.enum(['user', 'team', 'hidden']),
  /** `stale`: an approval that "dismiss stale reviews on push" takes away; `requested`: asked and not answered yet. */
  state: z.enum(['approved', 'changes-requested', 'commented', 'dismissed', 'stale', 'requested']),
  /** The review is an approval the rule counts: the reviewer can push, it is not the author's, it is not stale. */
  counts: z.boolean(),
  /** Asked as a code owner. */
  codeOwner: z.boolean(),
})
export type PrReviewer = z.infer<typeof prReviewerSchema>

/**
 * The approvals of a PR by the rules of its base branch (worfy-pr-review ticket 02, src/shared/github/approvals.ts):
 * how many count, how many the branch asks for, and where that number comes from.
 */
export const prApprovalsSchema = z.object({
  /** The latest approvals of reviewers who can push to the repository, not the author's, not stale. */
  have: z.number().int().nonnegative(),
  /** The approvals the base branch asks for; null when a rule the account cannot see asks for reviews (`hidden`). */
  need: z.number().int().nonnegative().nullable(),
  /**
   * Where `need` comes from: a ruleset of the branch, its classic protection (visible to an admin only), a rule the
   * account cannot see (GitHub gives a review decision, worfy reads no rule), or none (nothing asks for reviews).
   */
  source: z.enum(['ruleset', 'protection', 'hidden', 'none']),
  /** Code owners whose review is asked and still open while a rule wants their review: logins and `org/team`. */
  codeOwnersPending: z.array(z.string()),
  /** Approvals of an older commit that "dismiss stale reviews on push" takes away. */
  stale: z.number().int().nonnegative(),
  /** A rule wants the last push approved by someone other than who pushed it, and no counted approval does that. */
  lastPushNeedsOther: z.boolean(),
  /** A rule worfy does not count applies (reviewers by file path, an extra approval for unattributed changes). */
  moreRules: z.boolean(),
  /**
   * What the count comes to: GitHub's `reviewDecision` when it gives one, else worfy's count against `need`; null
   * when nothing asks for reviews.
   */
  decision: z.enum(['approved', 'changes-requested', 'review-required']).nullable(),
  /**
   * Who `decision` is from: GitHub's `reviewDecision`, or worfy's own count when GitHub gives none. Absent in a snapshot
   * of a Project machine that does not say yet: read as GitHub's.
   */
  decidedBy: z.enum(['github', 'worfy']).optional(),
  /**
   * Each reviewer once, the reviews first, then the review requests still open (worfy-pr-review ticket 03). Absent in a
   * snapshot of a Project machine that does not list them yet.
   */
  reviewers: z.array(prReviewerSchema).optional(),
})
export type PrApprovals = z.infer<typeof prApprovalsSchema>

export const prInboxRowSchema = z.object({
  /** `owner/name`. */
  repo: z.string(),
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
  isDraft: z.boolean(),
  author: z.string().nullable(),
  headRefName: z.string(),
  headRefOid: z.string().nullable(),
  /**
   * The base branch and its commit, the base of the PR's diff in Review mode (worfy-pr-review ticket 09). Absent in a
   * snapshot of a Project machine that does not read them yet: Review mode then waits for a read that has them.
   */
  baseRefName: z.string().optional(),
  baseRefOid: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  ci: ciStateSchema.nullable(),
  /** APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED; null when GitHub gives none. */
  reviewDecision: z.string().nullable(),
  /** CLEAN, DIRTY, BLOCKED, BEHIND, UNSTABLE, …; null when GitHub gives none. */
  mergeStateStatus: z.string().nullable(),
  /**
   * Lines the PR adds and removes, as GitHub counts them; null when GitHub gives none. A snapshot of a Project machine
   * that does not read them yet (a Linked machine of another version) parses with null.
   */
  additions: z.number().int().nonnegative().nullable().default(null),
  deletions: z.number().int().nonnegative().nullable().default(null),
  /**
   * The PR comes from a fork (GitHub's `isCrossRepository`): "Fix checks", "Resolve conflicts" and "Address comments"
   * refuse it, as the skill cannot push to someone else's fork (worfy-pr-follow ticket 01). Absent in a snapshot of a
   * Project machine that does not read it yet, which reads as false, the value GitHub gives a PR of the repository itself.
   */
  isCrossRepository: z.boolean().optional(),
  /**
   * The approvals of the PR against the rules of its base branch (worfy-pr-review ticket 02). Absent in a snapshot of a
   * Project machine that does not read them yet.
   */
  approvals: prApprovalsSchema.optional(),
  /** The review is asked of the user only through a team: the row says "via team". */
  viaTeam: z.boolean(),
  unresolvedThreads: z.number().int().nonnegative(),
  /** Comments of others newer than the user's last look at the PR (`prInbox.markSeen`). */
  newSinceSeen: z.number().int().nonnegative(),
  /** The time of the last comment or review, else `updatedAt`: the age the row shows. */
  lastActivityAt: z.string(),
  threads: z.array(prInboxThreadSchema),
  /** The last comments of the conversation tab, oldest first. */
  comments: z.array(prInboxCommentSchema),
})
export type PrInboxRow = z.infer<typeof prInboxRowSchema>

export const prInboxSnapshotSchema = z.object({
  projectId: z.string(),
  /** False when the Project's `settings.json` says `prInbox: false` or none of its repositories is on GitHub. */
  enabled: z.boolean(),
  /** The login the PRs are read as; null before the first search. */
  viewer: z.string().nullable(),
  /** Every group, in the order of PR_INBOX_GROUPS, empty ones too. */
  groups: z.array(z.object({ group: prInboxGroupSchema, rows: z.array(prInboxRowSchema) })),
  /** When the last read that ended with its details began (ISO); null before the first one, and while it runs. */
  readAt: z.string().nullable(),
  /** When the next search runs (ISO); null while the reader is off. */
  nextSearchAt: z.string().nullable(),
  /** Why the last read failed, or why the reader waits (a low rate limit); null when it went well. */
  error: z.string().nullable(),
  /**
   * The last read failed because GitHub refused gh's sign-in (worfy-auth-check ticket 07): `error` is then the reason of
   * the Project's GitHub access row, and the view links Health check. Absent — false.
   */
  signInFailed: z.boolean().optional(),
  /** A line for the view about how the inbox is read (worfy-pr-inbox ticket 08 fills it); null here. */
  notice: z.string().nullable(),
  /**
   * What the last search found (worfy-polish 172): every PR it named, `owner/name#N` in lower case, with a row or
   * without one (a PR whose details did not read leaves the rows, not this list), and whether the search was whole —
   * each of its two searches gave fewer PRs than its one page holds. The attention core closes the item of an open PR
   * no whole search found any more. Null before the first read and while the reader is off; absent — not known.
   */
  search: z.object({ complete: z.boolean(), found: z.array(z.string()) }).nullable().optional(),
})
export type PrInboxSnapshot = z.infer<typeof prInboxSnapshotSchema>

const projectInput = z.object({ projectId: z.string().min(1) })

/**
 * The Project's PR inbox as last read; the first call reads it when it was never read. With `opened` — the Pull requests
 * view was just opened (worfy-polish 125) — main reads the Project first, out of turn of its timer, unless it read it
 * within 30 seconds, waits for its rate limit or for the backoff after a failed read, or the Project is off. A Project
 * machine without this field ignores it and answers as before.
 */
export const prInboxGet = invokeChannel('prInbox.get', projectInput.extend({ opened: z.boolean().optional() }), prInboxSnapshotSchema, 'project', 'read')

/** The user has seen this PR now: "N new since you looked" starts again from zero. Writes only `pr-inbox.json`. */
export const prInboxMarkSeen = invokeChannel(
  'prInbox.markSeen',
  projectInput.extend({ repo: z.string().regex(/^[^/\s]+\/[^/\s]+$/u), number: z.number().int().positive() }),
  prInboxSnapshotSchema,
  'project',
  'write',
)

/** The PR inbox of a Project changed: a read answered, or a PR was marked seen. The view asks `prInbox.get`. */
export const prInboxChanged = eventChannel('prInbox.changed', projectInput, 'project', 'read')

/**
 * The morning digest (worfy-pr-inbox ticket 07, src/main/github/inbox-digest.ts): a window of this Machine asks when
 * it gets the focus. `show` — the first time today, with the line and the Projects it counts (in the order of the
 * list); `pending` — an inbox is not read yet, ask again when one changes; `none` — nothing to show. This Machine's
 * windows only: a Linked machine has no digest of the Project machine's inboxes.
 */
export const prInboxDigestAnswerSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('pending') }),
  z.object({ state: z.literal('none') }),
  z.object({ state: z.literal('show'), text: z.string(), projectIds: z.array(z.string()) }),
])
export type PrInboxDigestAnswer = z.output<typeof prInboxDigestAnswerSchema>
export const prInboxDigest = invokeChannel('prInbox.digest', z.void(), prInboxDigestAnswerSchema, 'local')

// ── the drafts of replies and Send (worfy-pr-inbox ticket 05, ADR-0105) ─────────────────────────────────────────
//
// Skill pr-reply writes the drafts of replies of one PR into `<Profile folder>/state/pr-inbox/drafts/<owner>-<name>-<N>.json`
// (harness/bin/pr-reply-draft). The view shows them under their threads; the user edits a text, discards it, or
// sends it. Send is the one write to GitHub main ever makes (src/main/github/pr-reply-send.ts): the text shown, as it
// is, after review-draft-lint --reply checked it again, once. Every channel below is `local`: a Linked machine never
// reaches the drafts or Send, whatever its access.

/** The labels skill pr-reply gives a reply (harness/bin/review-draft-lint, `--reply`). */
export const PR_REPLY_LABELS = ['needs code change', 'needs answer', 'FYI', 'resolved by push'] as const
export const PR_REPLY_STATES = ['draft', 'sent', 'discarded'] as const
/** GitHub's longest comment body, in characters; the lint holds a reply to far less. */
export const PR_REPLY_MAX_CHARS = 65_536

/** A repository on GitHub as `owner/name`, as the draft file and the reply's path name it. */
const repoSchema = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/u)

/** One reply of a draft file, with its place in the file's `items`. */
export const prReplyItemSchema = z.object({
  /** The place of the reply in the file's `items` when it was read; a save, a discard and a send name the reply by `kind`, `threadId` and its text. */
  index: z.number().int().nonnegative(),
  kind: z.enum(['thread', 'conversation']),
  /** The review thread's node id; null for a reply in the conversation. */
  threadId: z.string().nullable(),
  /** The databaseId of the thread's first comment, which the reply goes under; null for the conversation. */
  replyTo: z.number().int().positive().nullable(),
  label: z.string(),
  body: z.string(),
  /** A plan for the user, never posted. */
  fixPlan: z.string().nullable(),
  state: z.enum(PR_REPLY_STATES),
  sentUrl: z.string().nullable(),
  /** Why the last Send did not post it, or the mark of a Send in flight (one that stays: worfy stopped mid-post); null when none failed. */
  error: z.string().nullable(),
  /** The user changed the text: skill pr-reply keeps it as it is when it runs again. */
  edited: z.boolean(),
})
export type PrReplyItem = z.infer<typeof prReplyItemSchema>

export const prReplyDraftsSchema = z.object({
  repo: z.string(),
  pr: z.number().int().positive(),
  /** The head commit the drafts are about; null without a draft file. */
  headOid: z.string().nullable(),
  /** Every reply of the file, in its order; empty without a file. */
  items: z.array(prReplyItemSchema),
  /** Why the drafts cannot be read (no Profile folder, a file of another shape); null when they can, or there are none. */
  problem: z.string().nullable(),
})
export type PrReplyDrafts = z.infer<typeof prReplyDraftsSchema>

const pullInput = projectInput.extend({ repo: repoSchema, number: z.number().int().positive() })

const bodySchema = z.string().max(PR_REPLY_MAX_CHARS)

/**
 * Which reply: its kind and thread, and `base`, the text the view last read of it; `index`, its place in the file then,
 * only orders the candidates. A Session that rewrote the file meanwhile moves replies: main takes the reply of that
 * kind and thread whose text is `base` or the text shown, and refuses when there is none.
 */
export const prReplyRefSchema = z.object({ index: z.number().int().nonnegative(), kind: z.enum(['thread', 'conversation']), threadId: z.string().min(1).nullable(), base: bodySchema })
export type PrReplyRef = z.infer<typeof prReplyRefSchema>

/** What became of one reply of a Send. */
export const prReplySendResultSchema = z.object({
  index: z.number().int().nonnegative(),
  /**
   * `sent` — posted now (with a reason when the draft file could not record it); `already-sent` — the text of this
   * account was on GitHub already (a Send whose answer was lost; asked only when an earlier Send was not confirmed),
   * the reply is only marked sent; `refused` — not posted, and nothing was sent to GitHub: a lint finding, a reply
   * sent or discarded before, a file that changed, a thread whose first comment is not the one the draft answers;
   * `failed` — GitHub or the network failed, the reply stays a draft with the reason; `skipped` — not tried, since an
   * earlier reply of the same Send failed.
   */
  outcome: z.enum(['sent', 'already-sent', 'refused', 'failed', 'skipped']),
  reason: z.string().nullable(),
  sentUrl: z.string().nullable(),
})
export type PrReplySendResult = z.infer<typeof prReplySendResultSchema>

/** The drafts of replies of one PR on this machine. Reads only. */
export const prInboxDrafts = invokeChannel('prInbox.drafts', pullInput, prReplyDraftsSchema, 'local')

/** The user's text of one reply into the draft file, as it is; the reply is marked `edited`. Never reaches GitHub. */
export const prInboxSaveDraft = invokeChannel('prInbox.saveDraft', pullInput.extend({ item: prReplyRefSchema, body: bodySchema }), prReplyDraftsSchema, 'local')

/** The reply will not be sent: `discarded` in the draft file. `body` is the text shown, which a save on blur may have put there. Never reaches GitHub. */
export const prInboxDiscard = invokeChannel('prInbox.discard', pullInput.extend({ item: prReplyRefSchema, body: bodySchema }), prReplyDraftsSchema, 'local')

/**
 * Send, on the user's click: each reply with the text shown in its field, one after another — Send on one reply,
 * or Send all after the dialog with every text. Main saves the text, checks it again with review-draft-lint --reply,
 * and posts it once (ADR-0105).
 */
export const prInboxSend = invokeChannel(
  'prInbox.send',
  pullInput.extend({ items: z.array(prReplyRefSchema.extend({ body: bodySchema })).min(1).max(100) }),
  z.object({ results: z.array(prReplySendResultSchema), drafts: prReplyDraftsSchema }),
  'local',
)

/**
 * What the owner's mark of a PR is about (worfy-harness-guarantees ticket 10; the spec of that Epic, Q3 (a)): `land
 * --verification` of the Harness reads it by the rule `land` merges by. `needed` — the PR adds a verification path to
 * the trail of a Ticket, has no Ticket and changes one, or changes one by an older trail entry: `land` merges it only with the commit status `owner` success
 * on its head, which Allow verification change writes. `lines` — what the mark allows, one line each («adds
 * .github/workflows/ci.yml to the trail of worfy-x 07»); `allowed` — the status is success on `head` already; `error` —
 * why it could not be read (then `needed` is false and nothing is offered); `unknown` — why it is not known yet: the PR's
 * head is not in the Project's checkout, which the look never fetches (then `needed` is false and nothing is offered).
 */
export const ownerMarkLookSchema = z.object({
  needed: z.boolean(),
  head: z.string().nullable(),
  lines: z.array(z.string()),
  allowed: z.boolean(),
  error: z.string().nullable(),
  unknown: z.string().nullable().optional(),
})
export type OwnerMarkLook = z.infer<typeof ownerMarkLookSchema>

/** What the owner's mark of the PR is about. Reads only: nothing is written to GitHub. */
export const prInboxVerification = invokeChannel('prInbox.verification', pullInput, ownerMarkLookSchema, 'local')

/**
 * Allow verification change, on the owner's click only (src/main/github/owner-mark.ts): the commit status `owner`
 * success on `head`, the head the view showed. `allowed` — written now; `already` — it was success on that head, nothing
 * written; `refused` — nothing was sent to GitHub (the head moved, nothing to allow, no `github.account`, a click in
 * flight); `failed` — GitHub or the network failed, never retried by itself. `look` — the PR as it is after it.
 */
export const prInboxAllowVerification = invokeChannel(
  'prInbox.allowVerification',
  pullInput.extend({ head: z.string().regex(/^[0-9a-f]{40}$/u) }),
  z.object({ outcome: z.enum(['allowed', 'already', 'refused', 'failed']), reason: z.string().nullable(), look: ownerMarkLookSchema }),
  'local',
)
export type OwnerMarkResult = z.infer<(typeof prInboxAllowVerification)['output']>

declare module './channels' {
  interface IpcContract {
    'prInbox.digest': typeof prInboxDigest
    'prInbox.get': typeof prInboxGet
    'prInbox.markSeen': typeof prInboxMarkSeen
    'prInbox.changed': typeof prInboxChanged
    'prInbox.drafts': typeof prInboxDrafts
    'prInbox.saveDraft': typeof prInboxSaveDraft
    'prInbox.discard': typeof prInboxDiscard
    'prInbox.send': typeof prInboxSend
    'prInbox.verification': typeof prInboxVerification
    'prInbox.allowVerification': typeof prInboxAllowVerification
  }
}
