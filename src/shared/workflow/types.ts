// The workflow model of a Project: its Epics and Tickets as `epic-status --json` reports them,
// plus the two things that script does not carry: the files listed under a Ticket's
// trail section (the profile's `tickets.trail_section`) and the Epic's title from spec.md (ADR-0002: worfy reads the workflow,
// it never owns it). In Silent mode both come from the Workflow folder (ADR-0042).
import { z } from 'zod'

/** Ticket state as epic-status reads the `Status:` line; `none` — no line, or an old header (`statusError`). */
export const ticketStateSchema = z.enum(['open', 'work', 'blocked', 'done', 'none'])
export type TicketState = z.infer<typeof ticketStateSchema>

/** One Epic in `epic-status --json`. */
export const epicStatusEpicSchema = z.object({
  epic: z.string().min(1),
  hasSpec: z.boolean(),
  hasMap: z.boolean(),
  /*
   * The spec's Status line and the date the owner accepted it (harness/bin/TICKETS.md, "Spec status"). Optional:
   * an epic without spec.md and an older Harness do not send them; absent reads as null.
   */
  /** The `Status:` line of spec.md, continuation lines joined, at most 300 characters; null without one. */
  specStatus: z.string().nullable().optional(),
  /** `YYYY-MM-DD`: the date of a Status line that says the owner accepted the spec; null otherwise. */
  acceptedAt: z.string().nullable().optional(),
})

/*
 * A Ticket over several repositories of a Project (ADR-0104): a `Repo:` line per repository, one `Branch:` for all of
 * them, a `PR: <repo>#N` line per PR and a `Release: <repo> tag <tag>` or `Release: <repo> package <name>@<version>`
 * line per release a consumer waits for (spec.md of Epic worfy-multi-repo-ticket, "Ticket header"). epic-status gives
 * them as `repos`, `prs` and `releases`, only for such a Ticket (harness/bin/TICKETS.md, "Header").
 */

/** One PR of a Ticket: the repository it is in, null for a bare `PR: #N`. */
export const ticketPrSchema = z.object({ repo: z.string().nullable(), number: z.number().int().positive() })
export type TicketPr = z.infer<typeof ticketPrSchema>

/**
 * One `Release:` line: `kind` is `tag` or `package`, `ref` the tag or `<name>@<version>`. Kind is a plain string here,
 * as the Evidence kinds are: a newer Harness or a Linked machine's newer worfy may know a kind this one does not.
 */
export const ticketReleaseSchema = z.object({ repo: z.string(), kind: z.string(), ref: z.string() })
export type TicketRelease = z.infer<typeof ticketReleaseSchema>

/**
 * A list of epic-status whose items that do not read (`PR: lib#0`) are dropped: one bad line of one Ticket must not
 * refuse the whole answer and empty the board. epic-status takes any digits as a PR number, and an older Harness
 * gives what it gives.
 */
const readableItems = <T extends z.ZodType>(item: T) =>
  z.preprocess((items) => (Array.isArray(items) ? items.filter((each) => item.safeParse(each).success) : items), z.array(item))

/**
 * A Ticket's number as the model holds it: a file `00-…` is Ticket 0. What carries a Ticket of the model over a channel
 * or into a file takes this one: one that refuses a number the model has loses the whole list (worfy-polish ticket 543).
 */
export const ticketNumberSchema = z.number().int().nonnegative()

/** One Ticket in `epic-status --json`. */
export const epicStatusTicketSchema = z.object({
  epic: z.string().min(1),
  num: ticketNumberSchema,
  slug: z.string(),
  title: z.string(),
  statusRaw: z.string().nullable(),
  state: ticketStateSchema,
  /*
   * The header facts beside Status, one per line (harness/bin/TICKETS.md, "Header"). Optional, and absent
   * reads as null: an older Harness and a Linked machine's older worfy do not send them.
   */
  /** The time of the `Status:` line: `2026-10-17T09:41Z`, or a date alone for a migrated Ticket; null without one. */
  statusAt: z.string().nullable().optional(),
  /** Why `state` is `none` although the file has a Status line: "old header" until `ticket migrate` runs. */
  statusError: z.string().nullable().optional(),
  /** The `Blocked reason:` line. */
  blockedReason: z.string().nullable().optional(),
  /** The `Waits:` line: owner, team, agent or a Machine name. */
  waits: z.string().nullable().optional(),
  /*
   * What a Ticket with `Waits: owner` asks of the owner (worfy-polish ticket 220): a `Question:` with its `Options:`
   * (one string per option, the recommended one marked «(recommended)» in its text), or one `Action:`. Absent from a
   * Ticket without them and from an older Harness, read as none.
   */
  question: z.string().nullable().optional(),
  options: z.array(z.string()).optional().catch(undefined),
  action: z.string().nullable().optional(),
  /** The number of the `PR: #N` line; null for a number that does not read (`PR: #0`), as for no line. */
  pr: z.number().int().positive().nullable().optional().catch(null),
  /**
   * The number of the merged PR whose `ticket done` waits in the docs queue of the Harness's `land` (worfy-dev-speed
   * ticket 04): the main branch still says claimed until the queue is flushed. Absent for any other Ticket and from an
   * older Harness.
   */
  donePending: z.number().int().positive().nullable().optional().catch(null),
  blockedRaw: z.string().nullable(),
  blockedNums: z.array(z.number().int().nonnegative()),
  blockedParsed: z.boolean(),
  /**
   * The Ticket's `Branch:` line (worfy-harness ticket 22): the branch it is worked in. In Silent mode
   * the branch is named by the change, so only this line ties it to the Ticket; null or absent
   * without the line, absent from a Harness before Silent mode.
   */
  branch: z.string().nullable().optional(),
  /** The Ticket's `Repo:` line: the repository of a Project over several repositories (ADR-0045). */
  repo: z.string().nullable().optional(),
  /*
   * A Ticket over several repositories (ADR-0104). epic-status gives these three only for such a Ticket, and an older
   * Harness never: `repoFactsOf` reads them with the defaults. `repo` and `pr` above stay what they were, so a Ticket of
   * one repository reads as before.
   */
  /** Every `Repo:` line, in file order, each repository once. */
  repos: z.array(z.string()).optional(),
  /** Every `PR:` line of the header, in file order. */
  prs: readableItems(ticketPrSchema).optional(),
  /** Every `Release:` line of the header, in file order. */
  releases: readableItems(ticketReleaseSchema).optional(),
})

/**
 * The repositories, PRs and releases of a Ticket. Where epic-status gave none (a Ticket of one repository, an older
 * Harness, a model from an older worfy): `repos` is its `Repo:` line or [], `prs` its `pr` with no repository or [],
 * `releases` [].
 */
export function repoFactsOf(ticket: Pick<z.infer<typeof epicStatusTicketSchema>, 'repo' | 'pr' | 'repos' | 'prs' | 'releases'>): {
  repos: string[]
  prs: TicketPr[]
  releases: TicketRelease[]
} {
  return {
    repos: ticket.repos ?? (ticket.repo ? [ticket.repo] : []),
    prs: ticket.prs ?? (ticket.pr ? [{ repo: null, number: ticket.pr }] : []),
    releases: ticket.releases ?? [],
  }
}

/**
 * The PRs of a Ticket, each in its repository: a bare `PR: #N` of a Ticket with one `Repo:` line is that repository's.
 * Its `repo` stays null where the header does not say: no `Repo:` line (the Project's one repository), or several.
 * In a Project of one repository (`single`) a bare PR is of that one whatever `Repo:` calls it, so its `repo` is null
 * too: a name there is always the one a `PR: <repo>#N` line gives, and may be another repository's.
 */
export function ticketPrsOf(ticket: Parameters<typeof repoFactsOf>[0], single = false): TicketPr[] {
  const { repos, prs } = repoFactsOf(ticket)
  return repos.length === 1 && !single ? prs.map((pr) => (pr.repo === null ? { ...pr, repo: repos[0]! } : pr)) : prs
}

/** The PR a Ticket's Code story is of: its bare `PR: #N`, else its first `PR:` line, with its repository (ticketPrsOf); null without one. */
export function ticketPrOf(ticket: Parameters<typeof ticketPrsOf>[0], single = false): TicketPr | null {
  const prs = ticketPrsOf(ticket, single)
  return prs.find((one) => one.number === ticket.pr) ?? prs[0] ?? null
}

/** The whole answer of `epic-status --json [--ref <branch>]`. Unknown keys are dropped. */
export const epicStatusSchema = z.object({
  ref: z.string(),
  epics: z.array(epicStatusEpicSchema),
  tickets: z.array(epicStatusTicketSchema),
})
export type EpicStatusSnapshot = z.infer<typeof epicStatusSchema>

/**
 * A Code story file of an Epic (worfy-code-stories ticket 08; harness/bin/TICKETS.md, "Code story"): the Epic's
 * `story.md` or the story of a Ticket's PR, `stories/NN-<slug>.md`. The model carries where it is, not the story: the
 * story is read and parsed when it is opened (`stories.read`, which gives the reason of a file that does not fit the
 * format), so a large one is not sent with every change of the Project.
 */
export const storyEntrySchema = z.object({
  /** `epic` for story.md, `pr` for a file of stories/. */
  kind: z.enum(['pr', 'epic']),
  /** The file under the Tickets root, `/` between the parts: `<epic>/story.md`, `<epic>/stories/04-cart-total.md`. */
  path: z.string(),
  /** The Ticket of a PR story, the number from its file name (two digits at least); null for the Epic's story and a name without a number. */
  ticket: z.string().nullable(),
  /** A hash of the file's text: an edit of the story is a change of its Epic, and an open view reads it again. */
  version: z.string(),
})
export type StoryEntry = z.infer<typeof storyEntrySchema>

export const epicSchema = epicStatusEpicSchema.extend({
  /** The H1 of the Epic's spec.md, without the leading `#`; null when there is no spec or no H1. */
  title: z.string().nullable(),
  /**
   * When spec.md was last written (its mtime, ISO); null when it cannot be read. The sidebar takes it as the Epic's last
   * work while none of its Tickets has changed status (worfy-polish ticket 98). Absent from a reader that has no file
   * times (a stand-in in tests) and from a Linked machine's older worfy.
   */
  specAt: z.string().nullable().optional(),
  /**
   * The Code stories of the Epic, the Epic's own first, then the PR stories by file name. Absent when it has none, and
   * from a Linked machine's older worfy.
   */
  stories: z.array(storyEntrySchema).optional(),
})
export type Epic = z.infer<typeof epicSchema>

/** A manual item (the profile's manual mark) of a Ticket's done section (`tickets.done_section`): a check a person makes (manual-checks.ts). */
export const manualCheckSchema = z.object({
  /** The item's text without the checkbox and the manual mark; continuation lines joined with a space. */
  text: z.string(),
  /** True for `[x]`: the check was made and the Ticket file says so. */
  checked: z.boolean(),
})
export type ManualCheck = z.infer<typeof manualCheckSchema>

/*
 * The Evidence of a Ticket (evidence.ts): what proves each item of its done section and where it was checked. Kind,
 * platform and copy are plain strings here, not the catalogues of evidence.ts: a Linked machine's newer worfy may
 * know a kind this one does not, and its model must still be read.
 */

/** One `- evidence: <kind> <verdict> · <ref> · <platform> <copy> · <sha>[ · scrub: <date>]` line of an item. */
export const evidenceLineSchema = z.object({
  /** `commit`, `test-run`, `ci-check`, `gate`, `review`, `screenshot`, `video` or `owner-check`. */
  kind: z.string(),
  verdict: z.enum(['pass', 'fail']),
  /** A command with its exit code, `PR #N`, a URL, or a path in backticks relative to the Ticket file. */
  ref: z.string(),
  /** `mac`, `windows`, `linux`, `ci`; `-` for `commit` and `review`. A platform, never a host name. */
  platform: z.string(),
  /** The copy of the app: `stable`, `installed`, `dev`, `ci`, or `-` for none. */
  copy: z.string(),
  sha: z.string(),
  /** The date a person checked the pixels of a screenshot; null without the field. */
  scrub: z.string().nullable(),
  /** The line in the Ticket file, from 1. */
  line: z.number().int().positive(),
})
export type EvidenceLine = z.infer<typeof evidenceLineSchema>

/** `- needs: <platform> [<copy>]`: where an item must be checked; copy null — any copy. */
export const evidenceNeedsSchema = z.object({ platform: z.string(), copy: z.string().nullable() })
export type EvidenceNeeds = z.infer<typeof evidenceNeedsSchema>

/** One checkbox item of the done section with its Evidence lines and the state they give it. */
export const evidenceItemSchema = z.object({
  /** The item's number in file order, from 1, at any depth of the list. */
  index: z.number().int().positive(),
  /** The item's text after the checkbox, continuation lines joined with a space. */
  text: z.string(),
  checked: z.boolean(),
  /** A `(<manual mark>)` item: only `owner-check`, `screenshot` and `video` prove it. */
  manual: z.boolean(),
  needs: evidenceNeedsSchema.nullable(),
  /**
   * `- check: ../checks/<NN>-<item>.json`: the Check recipe of the item, as a path from the Ticket file. Optional: absent
   * without such a line, and from an older worfy (a Linked machine), which does not read it.
   */
  check: z.string().optional(),
  evidence: z.array(evidenceLineSchema),
  /** The lines under the item that do not read, as "line N: why". */
  errors: z.array(z.string()),
  /** The item's line in the Ticket file, from 1. */
  line: z.number().int().positive(),
  state: z.enum(['verified', 'not-verified', 'failed']),
  /** Why the item is not verified (`no evidence`, `review only`, `needs windows stable, got windows installed`…); null otherwise. */
  reason: z.string().nullable(),
})
export type EvidenceItem = z.infer<typeof evidenceItemSchema>

export const ticketSchema = epicStatusTicketSchema.extend({
  /** Paths in backticks from the list items of the trail section, in file order. */
  files: z.array(z.string()),
  /** False when the Ticket has no trail section at all ("files not listed"). */
  filesListed: z.boolean(),
  /**
   * Set when `state`, `statusRaw` and the header facts beside them come from a worktree branch rather than the Project's
   * checkout: the Ticket was claimed in that branch and the change has not reached the checkout.
   */
  fromBranch: z.string().nullable(),
  /**
   * The worktree branch of the Ticket whose last read failed (`branchErrors` has the reason): the
   * status may be behind that branch, so the Ticket goes into no Wave until a read works. Absent
   * otherwise, from an older worfy (a Linked machine), and on a Ticket blocked or done in the checkout.
   */
  unreadBranch: z.string().optional(),
  /**
   * The manual items of the done section, in file order. Optional, and absent reads
   * as none: a model from an older worfy (a Linked machine) and the Tickets built in tests stay valid.
   */
  manualChecks: z.array(manualCheckSchema).optional(),
  /**
   * Every checkbox item of the done section with its Evidence lines and state, in file order; [] without the
   * section. Optional, and absent reads as no items, as `manualChecks` does.
   */
  evidence: z.array(evidenceItemSchema).optional(),
  /**
   * Changes whenever the text of the Ticket file changes (a hash of it), so an edit that changes
   * nothing else is still sent as a change of the Ticket and its open view reads the text again.
   * Absent when the file could not be read, and from an older worfy (a Linked machine).
   */
  version: z.string().optional(),
})
export type Ticket = z.infer<typeof ticketSchema>

/** Why the model is empty. `message` is shown in the UI as is. */
export const workflowErrorSchema = z.object({
  code: z.enum(['not-found', 'failed', 'invalid-output']),
  message: z.string(),
})
export type WorkflowError = z.infer<typeof workflowErrorSchema>

/** A worktree branch whose snapshot could not be read; the checkout's values stand for its Ticket. */
export const branchErrorSchema = z.object({ branch: z.string(), message: z.string() })
export type BranchError = z.infer<typeof branchErrorSchema>

/**
 * Where the list of a Project was read from (ADR-0107): the main branch of its repository, or the working tree of its
 * folder when that branch does not resolve. Absent where the working tree is the truth (Silent mode, Tickets outside
 * git) and from an older worfy (a Linked machine).
 */
export const workflowSourceSchema = z.object({
  /** The full name of the ref read (`refs/remotes/origin/main`); null: the working tree of the Project folder. */
  ref: z.string().nullable(),
  /** The commit read; for the working tree, its HEAD when it has one. */
  sha: z.string().nullable(),
  /** When the ref was last brought up to date by a fetch that worked (ISO); null before one has, and for the working tree. */
  updatedAt: z.string().nullable(),
  /** Why the window shows the "As of" line: the main branch did not resolve, or fetch has failed for a while; null otherwise. */
  notice: z.string().nullable(),
})
export type WorkflowSourceView = z.infer<typeof workflowSourceSchema>

export const workflowModelSchema = z.object({
  /** Absolute path of the Project root: its repository, or the folder above its repositories (ADR-0045). */
  root: z.string(),
  epics: z.array(epicSchema),
  tickets: z.array(ticketSchema),
  /** Null when the read succeeded; otherwise the model is empty and this says why. */
  error: workflowErrorSchema.nullable(),
  branchErrors: z.array(branchErrorSchema),
  /**
   * The page of the Project's repository from the `origin` remote of its root (`https://github.com/<owner>/<repo>`),
   * where links to a commit or a PR of an Evidence line go; null when the root has no such remote. Absent from a
   * model whose read failed and from an older worfy (a Linked machine).
   */
  repoUrl: z.string().nullable().optional(),
  /** Where the list was read from; see workflowSourceSchema. */
  source: workflowSourceSchema.nullable().optional(),
})
export type WorkflowModel = z.infer<typeof workflowModelSchema>

/** What changed between two reads of one Project; only these Epics and Tickets are sent. */
export const workflowDeltaSchema = z.object({
  root: z.string(),
  epics: z.array(epicSchema),
  tickets: z.array(ticketSchema),
  removedEpics: z.array(z.string()),
  removedTickets: z.array(z.object({ epic: z.string(), num: z.number().int().nonnegative() })),
  error: workflowErrorSchema.nullable(),
  branchErrors: z.array(branchErrorSchema),
  /** The model's `source` when it or the one before has one; absent otherwise and from an older worfy. */
  source: workflowSourceSchema.nullable().optional(),
})
export type WorkflowDelta = z.infer<typeof workflowDeltaSchema>

/** The key that identifies a Ticket across reads: Epic name and number. */
export const ticketKey = (ticket: { epic: string; num: number }): string => `${ticket.epic}/${ticket.num}`

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * Whether two reads of one Project differ in nothing but the `version` of Tickets: a Ticket file's
 * text changed and nothing parsed from it did (an edit of the body). Its open view reads the text
 * again; what is computed from the Tickets' fields alone — the Stages, Autopilot's cycle — is not.
 */
export function onlyTextChanged(previous: WorkflowModel, next: WorkflowModel): boolean {
  // `same` compares JSON, which leaves out a key whose value is undefined.
  const fields = (model: WorkflowModel) => ({ ...model, tickets: model.tickets.map((ticket) => ({ ...ticket, version: undefined })) })
  return same(fields(previous), fields(next))
}

/** Compares two reads of one Project. Returns null when nothing changed. */
export function diffModels(previous: WorkflowModel | null, next: WorkflowModel): WorkflowDelta | null {
  const oldEpics = new Map((previous?.epics ?? []).map((epic) => [epic.epic, epic]))
  const newEpics = new Set(next.epics.map((epic) => epic.epic))
  const oldTickets = new Map((previous?.tickets ?? []).map((ticket) => [ticketKey(ticket), ticket]))
  const newTickets = new Set(next.tickets.map(ticketKey))

  const epics = next.epics.filter((epic) => !same(oldEpics.get(epic.epic), epic))
  const tickets = next.tickets.filter((ticket) => !same(oldTickets.get(ticketKey(ticket)), ticket))
  const removedEpics = [...oldEpics.keys()].filter((name) => !newEpics.has(name))
  const removedTickets = [...oldTickets.entries()]
    .filter(([key]) => !newTickets.has(key))
    .map(([, ticket]) => ({ epic: ticket.epic, num: ticket.num }))
  const errorChanged = !same(previous?.error ?? null, next.error)
  const branchErrorsChanged = !same(previous?.branchErrors ?? [], next.branchErrors)
  const sourced = next.source !== undefined || (previous?.source ?? undefined) !== undefined
  const sourceChanged = sourced && !same(previous?.source ?? null, next.source ?? null)

  const nothing = !epics.length && !tickets.length && !removedEpics.length && !removedTickets.length
  if (nothing && !errorChanged && !branchErrorsChanged && !sourceChanged && previous !== null) return null
  return {
    root: next.root,
    epics,
    tickets,
    removedEpics,
    removedTickets,
    error: next.error,
    branchErrors: next.branchErrors,
    ...(sourced ? { source: next.source ?? null } : {}),
  }
}
