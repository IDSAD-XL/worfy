// The Pipeline of a Project and the Stage of each of its Tickets (ADR-0067; CONTEXT.md, terms
// Pipeline and Stage). A Pipeline is a list of Stages taken from a fixed catalogue of kinds; the
// Profile turns kinds on, orders and renames them (`workflow.pipeline`), and every kind has its
// predicate here, in code. The Stage is computed, never stored (ADR-0002, ADR-0005): `stageOf` takes
// the facts main collected (src/main/workflow/stages.ts) and does no input or output of its own.
//
// The rule: the Stages go in Pipeline order, and the Ticket stands on the first one not passed.
// Irreversible facts pass every Stage before them: a merged PR passes all the Stages before the
// merge, Status `done` passes all but Done. A mark of an agent counts only on the head SHA.
// Comments of PRs are not read here: a verdict is a mark (`review`, `check/<name>`), not a text.
import { z } from 'zod'
import { whoWaits } from '../asks/who-waits'
import type { TicketState } from './types'

/** The catalogue of Stage kinds, in the order ADR-0067 lists them, and `release` of ADR-0104 before the merge. */
export const STAGE_KINDS = ['queued', 'implementing', 'ci', 'agent-review', 'human-review', 'check', 'release', 'gate-merge', 'awaiting-merge', 'deploy', 'closing', 'done'] as const
export const stageKindSchema = z.enum(STAGE_KINDS)
export type StageKind = z.infer<typeof stageKindSchema>

/**
 * The kinds whose predicate holds once the PR is merged: everything up to and including the merge. `release` too:
 * the consumer's PR is merged only after the release it waits for (ADR-0104, item 6).
 */
const BEFORE_MERGE: ReadonlySet<StageKind> = new Set(['queued', 'implementing', 'ci', 'agent-review', 'human-review', 'check', 'release', 'gate-merge', 'awaiting-merge'])

/** The kinds whose work belongs to people other than the agents (`Waits:` absent): the team. The team makes the release. */
const TEAM_KINDS: ReadonlySet<StageKind> = new Set(['human-review', 'release', 'awaiting-merge'])

const CHECK_NAME = /^[a-z0-9][a-z0-9-]*$/u

/** A string with something besides white space in it, as the Harness checks `label` and `environment`. */
const nonBlank = (message: string) => z.string().refine((text) => text.trim() !== '', { message })

/**
 * One Stage of `workflow.pipeline`, as `bin/profile` resolves it into `_resolved.pipeline`. Each field
 * follows the rule of the Harness (harness/lib/pipeline.cjs), so the Pipeline editor in Settings
 * refuses what `bin/profile-set` would refuse.
 */
export const pipelineStageSchema = z.object({
  kind: stageKindSchema,
  /** `check` only, required there: the mark `check/<name>` the Stage waits for. */
  name: z.string().regex(CHECK_NAME, 'lower case letters, digits and dashes').optional(),
  /** The Stage's name on the board, instead of the catalogue's. */
  label: nonBlank('a label is not empty').optional(),
  /** `<number>h` or `<number>m`, the number from 1: how long a Ticket may stay before it counts as stuck (stuckAfterMs). */
  stuck_after: z.string().regex(/^[1-9]\d*[hm]$/u, 'a number from 1 and h or m, e.g. 2h or 30m').optional(),
  /** `deploy` only: the GitHub Deployment environment; without it the Stage waits for the commit status `deploy`. */
  environment: nonBlank('an environment is not empty').optional(),
})
export type PipelineStage = z.infer<typeof pipelineStageSchema>

/** The id of a Stage within its Pipeline: the kind, or `check/<name>` for a Check. */
export const stageId = (stage: PipelineStage): string => (stage.kind === 'check' ? `check/${stage.name ?? ''}` : stage.kind)

/**
 * A Pipeline: the rules `bin/profile` checks (harness/profiles/README.md, `workflow.pipeline`) —
 * `queued` first, `done` last, each kind once (`check` once per name, and only with a name),
 * `gate-merge` and `awaiting-merge` not together.
 */
export const pipelineSchema = z
  .array(pipelineStageSchema)
  .min(2)
  .superRefine((stages, context) => {
    const issue = (message: string) => context.addIssue({ code: 'custom', message })
    if (stages[0]?.kind !== 'queued') issue('queued must be the first Stage')
    if (stages.at(-1)?.kind !== 'done') issue('done must be the last Stage')
    const seen = new Set<string>()
    for (const stage of stages) {
      if (stage.kind === 'check' && stage.name === undefined) issue('a check Stage needs a name')
      if (stage.kind !== 'check' && stage.name !== undefined) issue(`${stage.kind} takes no name`)
      if (stage.kind !== 'deploy' && stage.environment !== undefined) issue(`${stage.kind} takes no environment`)
      const id = stageId(stage)
      if (seen.has(id)) issue(`${id} is in the Pipeline twice`)
      seen.add(id)
    }
    if (seen.has('gate-merge') && seen.has('awaiting-merge')) issue('gate-merge and awaiting-merge cannot be in one Pipeline')
  })

/** The Pipeline of a Project whose Profile has no `workflow.pipeline` (ADR-0067). */
export const DEFAULT_PIPELINE: readonly PipelineStage[] = Object.freeze(
  (['queued', 'implementing', 'ci', 'agent-review', 'gate-merge', 'closing', 'done'] as const).map((kind) => Object.freeze({ kind })),
)

const KIND_LABELS: Record<StageKind, string> = {
  queued: 'Queued',
  implementing: 'Implementing',
  ci: 'CI',
  'agent-review': 'Agent review',
  'human-review': 'Human review',
  check: 'Check',
  release: 'Release',
  'gate-merge': 'Gate & merge',
  'awaiting-merge': 'Awaiting merge',
  deploy: 'Deploy',
  closing: 'Closing',
  done: 'Done',
}

/** The name of a Stage on the board: the Profile's `label`, else the catalogue's (`Check «<name>»` for a Check). */
export function stageLabel(stage: PipelineStage): string {
  if (stage.label !== undefined) return stage.label
  return stage.kind === 'check' ? `Check «${stage.name ?? ''}»` : KIND_LABELS[stage.kind]
}

// ── the facts ────────────────────────────────────────────────────────────────

export const markVerdictSchema = z.enum(['pending', 'success', 'failure', 'skipped'])
export type MarkVerdict = z.infer<typeof markVerdictSchema>

/** An agent's mark (`bin/ticket mark`): `review` or `check/<name>`, bound to a commit. */
export interface MarkFact {
  kind: string
  verdict: MarkVerdict
  sha: string
  /** When it was set: `at` of the Silent mode file, `startedAt` (the status's createdAt) on GitHub. */
  at: string | null
}

/** One CI check of a PR, the agents' marks left out. */
export interface CheckFact {
  name: string
  state: 'pending' | 'success' | 'failure'
  startedAt: string | null
  completedAt: string | null
}

export interface PullFacts {
  number: number
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  /** `headRefOid`; null when gh did not say. */
  headSha: string | null
  checks: readonly CheckFact[]
  /** `reviewDecision` as GitHub gives it: APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED; null without one. */
  reviewDecision: string | null
  mergedAt: string | null
  mergeCommit: string | null
}

/** A deployed commit: a GitHub Deployment of `environment`, or the commit status `deploy` (environment null). */
export interface DeployFact {
  sha: string
  at: string | null
  environment: string | null
  /** Whether the Ticket's merge commit is this commit or its ancestor (`git merge-base --is-ancestor`). */
  containsMerge: boolean
}

/** The facts of one repository of a Ticket over several repositories (ADR-0104): what StageFacts holds for a Ticket of one. */
export interface RepoStageFacts {
  /** The repository's name, as the Ticket's `Repo:` line says it. */
  repo: string
  /** The head of the Ticket's branch in this repository: its PR's head while the PR is open, else the branch's own. */
  headSha: string | null
  /** The PR of the Ticket's branch in this repository, found by the pair (repo, branch). */
  pr: PullFacts | null
  /** The Ticket's marks: only those on this repository's head count for it. */
  marks: readonly MarkFact[]
  deploys: readonly DeployFact[]
}

/**
 * One `Release:` line of a Ticket (ADR-0104, item 5) and what worfy saw of it (src/main/workflow/release.ts):
 * `released` — the tag is in the library's remote, or the version is published; `waiting` — not yet; `not checked` —
 * the remote or the registry did not answer, or the line could not be asked about. Only `released` meets the line.
 */
export const releaseFactSchema = z.object({
  /** The library's repository, as the line names it. */
  repo: z.string(),
  /** `tag` or `package`; another kind is never `released`. */
  kind: z.string(),
  /** The tag, or `<name>@<version>`. */
  ref: z.string(),
  state: z.enum(['released', 'waiting', 'not checked']),
})
export type ReleaseFact = z.infer<typeof releaseFactSchema>

export interface StageFacts {
  mode: 'full' | 'silent'
  status: TicketState
  statusAt: string | null
  blockedReason: string | null
  waits: string | null
  /** The head of the Ticket's branch: the PR's head while it is open, else the branch's own; null without a branch. */
  headSha: string | null
  /** The Ticket's PR: an open one first, then a merged one, then a closed one; null without any. */
  pr: PullFacts | null
  /** The agents' marks, oldest first, on any SHA: only those on the head SHA count. */
  marks: readonly MarkFact[]
  /** Collected only for a Ticket on Deploy; empty otherwise. */
  deploys: readonly DeployFact[]
  /** The e2e lock (`workflow.e2e_lock`): null when it is free; `prs` null when holder.json is empty or unreadable. */
  lock: { prs: readonly number[] | null } | null
  /**
   * A Ticket over several repositories (ADR-0104): the facts of each repository its `Repo:` lines name, in their
   * order; `headSha`, `pr`, `marks` and `deploys` above are not read then. Absent or empty for a Ticket of one
   * repository.
   */
  repos?: readonly RepoStageFacts[]
  /**
   * The Ticket's `Release:` lines with what worfy saw of each, in file order; collected only when the Pipeline has a
   * `release` Stage. Absent or empty: nothing to wait for.
   */
  releases?: readonly ReleaseFact[]
  /** The repository of a Ticket whose facts come from one repository (its `Repo:` line): it does not wait for its own release. */
  repo?: string | null
}

// ── the Stage ────────────────────────────────────────────────────────────────

/** A caption of the Stage: why it waits within it. */
export const stageSubSchema = z.enum(['failing', 'gate running', 'waiting for gate', 'gate busy'])
export type StageSub = z.infer<typeof stageSubSchema>

/** The PR of a Ticket's branch in one of its repositories, as the board shows it in a row of the Ticket's card. */
export const repoPullSchema = z.object({
  /** The repository, as the Ticket's `Repo:` line names it. */
  repo: z.string(),
  /** Null while the branch has no PR in this repository. */
  number: z.number().int().positive().nullable(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']).nullable(),
  /** The id of the Stage this repository alone stands on (stageId); the Ticket stands on the earliest of them. */
  stage: z.string(),
  /** That Stage's caption in this repository: `failing` names the PR whose CI is red. */
  sub: stageSubSchema.nullable(),
})
export type RepoPull = z.infer<typeof repoPullSchema>

export const ticketStageSchema = z.object({
  /** The id of the Stage the Ticket stands on (stageId). */
  stage: z.string(),
  /** Its index in the Pipeline. */
  index: z.number().int().nonnegative(),
  kind: stageKindSchema,
  /** The ids of the Stages passed, in Pipeline order. */
  passed: z.array(z.string()),
  /** Of those, the Checks passed by a `skipped` mark: the stepper shows them skipped (ticket 05). */
  skipped: z.array(z.string()),
  /** Status `blocked`: a flag with its reason, on whatever Stage. */
  blocked: z.object({ reason: z.string().nullable() }).nullable(),
  /** Implementing again after a `failure` mark on the head SHA. */
  rework: z.boolean(),
  sub: stageSubSchema.nullable(),
  /** Who the Ticket waits for: its `Waits:` line, else by the kind of the Stage (`team` or `agent`); null on Done. */
  waits: z.string().nullable(),
  /** When the Ticket entered the Stage, ISO; from structured times only, null when none is known. */
  enteredAt: z.string().nullable(),
  /**
   * The time of its `Status:` line as the file has it: with Waits, the key of one wait (ticket 06).
   * Optional, and absent reads as null: a Linked machine's older worfy does not send it.
   */
  statusAt: z.string().nullable().optional(),
  /**
   * A Ticket over several repositories (ADR-0104, item 8): how many of its repositories have their PR merged, of
   * how many («1/2 merged»). Absent for a Ticket of one repository, and from a Linked machine's older worfy.
   */
  merged: z.object({ count: z.number().int().nonnegative(), of: z.number().int().positive() }).optional(),
  /**
   * The Ticket's `Release:` lines and what worfy saw of each («waits for release lib-v1.4.0», «release not checked»),
   * when its Pipeline has `release` and it has such lines. Absent otherwise, and from a Linked machine's older worfy.
   */
  release: z.array(releaseFactSchema).optional(),
  /**
   * A Ticket over several repositories (ADR-0104, items 3, 8): the PR of its branch in each repository, in the order of
   * its `Repo:` lines, for the rows of its card on the Pipeline board — the number and state (null while the
   * repository has no PR), the Stage that repository alone stands on and its caption. Absent for a Ticket of one
   * repository, and from a Linked machine's older worfy.
   */
  prs: z.array(repoPullSchema).optional(),
})
export type TicketStage = z.infer<typeof ticketStageSchema>

/** A time as a number; a date alone is 00:00 UTC; null when it does not read. */
function timeOf(text: string | null | undefined): number | null {
  if (text == null || text === '') return null
  const value = Date.parse(/^\d{4}-\d{2}-\d{2}$/u.test(text) ? `${text}T00:00Z` : text)
  return Number.isNaN(value) ? null : value
}

const earliest = (times: readonly (number | null)[]): number | null => times.reduce<number | null>((min, t) => (t === null ? min : min === null || t < min ? t : min), null)
const latest = (times: readonly (number | null)[]): number | null => times.reduce<number | null>((max, t) => (t === null ? max : max === null || t > max ? t : max), null)

/** The last mark of each kind on `sha`, by the order they were set. */
function marksOn(marks: readonly MarkFact[], sha: string | null): Map<string, MarkFact> {
  const last = new Map<string, MarkFact>()
  if (sha === null) return last
  for (const mark of marks) if (mark.sha === sha) last.set(mark.kind, mark)
  return last
}

/**
 * The Stage of one Ticket in `pipeline` from its facts. A Ticket over several repositories (`facts.repos`, ADR-0104,
 * items 4, 5, 8) is judged in each repository by the facts of that repository, and stands on the earliest of their
 * Stages: a `review` mark counts only on the head of every branch, so a new head of any branch takes the verdict off
 * the whole Ticket; red CI of any PR is red CI of the Ticket; one PR merged leaves the Ticket on the Stage of the
 * other. The Stage `release` (ADR-0104, items 5, 6) holds a Ticket while any of its `Release:` lines is not met: a
 * repository waits for the lines of the repositories before it in the `Repo:` lines (the order of the merges, the
 * library first) and of libraries that are none of the Ticket's repositories, never for its own or a later one's, so
 * the library goes on to its merge while the consumer waits; a merged PR passes it, as every Stage before the merge.
 * The Ticket entered its Stage when the last of its repositories reached it: one that has gone on since counts too.
 */
export function stageOf(facts: StageFacts, pipeline: readonly PipelineStage[]): TicketStage {
  // A Project that has no `release` in its Pipeline does not see the Stage, nor do its Release: lines change anything.
  const releases = pipeline.some((stage) => stage.kind === 'release') ? (facts.releases ?? []) : []
  const own = releases.length > 0 ? { release: releases.map(({ repo, kind, ref, state }) => ({ repo, kind, ref, state })) } : {}
  /** The lines not met that a repository waits for: of any repository but those in `not` (itself, and those after it). */
  const awaited = (not: readonly (string | null)[]) => releases.filter((release) => release.state !== 'released' && !not.includes(release.repo))
  const repos = facts.repos ?? []
  if (repos.length === 0) return { ...stageOfOne(facts, pipeline, awaited([facts.repo ?? null])).stage, ...own }
  const names = repos.map((repo) => repo.repo)
  const judged = repos.map((repo, at) => stageOfOne({ ...facts, headSha: repo.headSha, pr: repo.pr, marks: repo.marks, deploys: repo.deploys }, pipeline, awaited(names.slice(at))))
  const each = judged.map(({ stage }) => stage)
  const index = Math.min(...each.map((stage) => stage.index))
  const behind = each.filter((stage) => stage.index === index)
  // Every repository on the Ticket's Stage has passed the same Stages before it.
  const first = behind[0]!
  // A repository on the Stage entered it at its own enteredAt (a rework counts); one past it, when it reached it.
  const entered = latest(judged.map(({ stage, reached }) => (stage.index === index ? timeOf(stage.enteredAt) : (reached[index] ?? null))))
  return {
    ...first,
    skipped: first.passed.filter((id) => each.some((stage) => stage.skipped.includes(id))),
    rework: behind.some((stage) => stage.rework),
    // `failing` first: red CI of any PR is red CI of the Ticket.
    sub: stageSubSchema.options.find((sub) => behind.some((stage) => stage.sub === sub)) ?? null,
    enteredAt: entered === null ? null : new Date(entered).toISOString(),
    merged: { count: repos.filter((repo) => repo.pr?.state === 'MERGED').length, of: repos.length },
    prs: repos.map((repo, at) => ({ repo: repo.repo, number: repo.pr?.number ?? null, state: repo.pr?.state ?? null, stage: each[at]!.stage, sub: each[at]!.sub })),
    ...own,
  }
}

/**
 * The Stage of a Ticket from the facts of one repository. `awaited`: the Release: lines this repository still waits
 * for; while there are any, its CI is not judged — red CI of a consumer before the release of the version it needs is
 * expected (ADR-0104, item 6) — and the Stage `release` is not passed. `reached`: for each Stage up to the one it
 * stands on, when this repository reached it — the latest of the times of the Stages passed before it.
 */
function stageOfOne(facts: StageFacts, pipeline: readonly PipelineStage[], awaited: readonly ReleaseFact[]): { stage: TicketStage; reached: (number | null)[] } {
  const pull = facts.pr !== null && facts.pr.state !== 'CLOSED' ? facts.pr : null
  const open = pull?.state === 'OPEN' ? pull : null
  const merged = pull?.state === 'MERGED'
  const done = facts.status === 'done'
  const head = open?.headSha ?? facts.headSha
  const onHead = marksOn(facts.marks, head)
  const failure = [...onHead.values()].find((mark) => mark.verdict === 'failure') ?? null
  const checks = open?.checks ?? []

  /** Whether `stage` is passed, and the time of the fact that passed it. */
  const judge = (stage: PipelineStage): { passed: boolean; at: number | null; skipped?: boolean } => {
    if (done && stage.kind !== 'done') return { passed: true, at: stage.kind === 'closing' ? timeOf(facts.statusAt) : null }
    if (merged && BEFORE_MERGE.has(stage.kind)) {
      return { passed: true, at: stage.kind === 'gate-merge' || stage.kind === 'awaiting-merge' ? timeOf(pull.mergedAt) : null }
    }
    switch (stage.kind) {
      case 'queued':
        return { passed: facts.status !== 'open' && facts.status !== 'none', at: timeOf(facts.statusAt) }
      case 'implementing':
        return {
          passed: (open !== null || onHead.size > 0) && failure === null,
          at: earliest([...[...onHead.values()].map((mark) => timeOf(mark.at)), ...checks.map((check) => timeOf(check.startedAt))]),
        }
      case 'ci':
        return { passed: open !== null && (awaited.length > 0 || checks.every((check) => check.state === 'success')), at: latest(checks.map((check) => timeOf(check.completedAt))) }
      case 'release':
        return { passed: awaited.length === 0, at: null }
      case 'agent-review': {
        const review = onHead.get('review')
        return { passed: review?.verdict === 'success', at: timeOf(review?.at) }
      }
      case 'check': {
        const check = onHead.get(stageId(stage))
        const passed = check?.verdict === 'success' || check?.verdict === 'skipped'
        return { passed, at: timeOf(check?.at), skipped: check?.verdict === 'skipped' }
      }
      case 'human-review':
        return { passed: open?.reviewDecision === 'APPROVED', at: null }
      case 'gate-merge':
      case 'awaiting-merge':
        return { passed: false, at: null }
      case 'deploy': {
        // Silent mode writes no commit status `deploy` (ADR-0067): only a Deployment of the environment counts there.
        const environment = stage.environment ?? null
        const found = merged ? facts.deploys.filter((deploy) => deploy.containsMerge && deploy.environment === environment && (environment !== null || facts.mode === 'full')) : []
        return { passed: found.length > 0, at: earliest(found.map((deploy) => timeOf(deploy.at))) }
      }
      case 'closing':
        return { passed: false, at: null }
      case 'done':
        return { passed: false, at: null }
    }
  }

  const passed: string[] = []
  const skipped: string[] = []
  const times: (number | null)[] = [timeOf(facts.statusAt)]
  const reached: (number | null)[] = []
  let index = pipeline.length - 1
  for (const [at, stage] of pipeline.entries()) {
    reached.push(latest(times))
    const verdict = judge(stage)
    if (!verdict.passed) {
      index = at
      break
    }
    passed.push(stageId(stage))
    if (verdict.skipped) skipped.push(stageId(stage))
    times.push(verdict.at)
  }
  const current = pipeline[index] ?? { kind: 'done' as const }
  const rework = current.kind === 'implementing' && failure !== null
  if (rework) times.push(timeOf(failure.at))
  if (passed.length === pipeline.length) passed.pop()

  let sub: StageSub | null = null
  if (current.kind === 'ci' && checks.some((check) => check.state === 'failure')) sub = 'failing'
  if (current.kind === 'gate-merge' && facts.lock !== null) {
    const holders = facts.lock.prs
    if (holders === null || holders.length === 0) sub = 'gate busy'
    else sub = open !== null && holders.includes(open.number) ? 'gate running' : 'waiting for gate'
  }

  const entered = latest(times)
  const stage: TicketStage = {
    stage: stageId(current),
    index,
    kind: current.kind,
    passed,
    skipped,
    blocked: facts.status === 'blocked' ? { reason: facts.blockedReason } : null,
    rework,
    sub,
    waits: current.kind === 'done' ? null : (facts.waits ?? (TEAM_KINDS.has(current.kind) ? 'team' : 'agent')),
    enteredAt: entered === null ? null : new Date(entered).toISOString(),
    statusAt: facts.statusAt,
  }
  return { stage, reached }
}

// ── stuck ────────────────────────────────────────────────────────────────────

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

/** The Stages of the agents: stuck after 2 h unless the Profile says otherwise (spec, owner's decision 7). */
const AGENT_KINDS: ReadonlySet<StageKind> = new Set(['implementing', 'agent-review', 'ci', 'gate-merge'])
export const AGENT_STUCK_MS = 2 * HOUR_MS
/** The Stages of people, and any Stage that waits for the owner or the team: 24 h. */
export const PEOPLE_STUCK_MS = 24 * HOUR_MS

/**
 * How long a Ticket may stand on `stage` while it waits for `waits` before it counts as stuck, in
 * ms: the Profile's `stuck_after`, else 24 h for Human review, Awaiting merge and any Stage that
 * waits for the owner or the team, else 2 h for the Stages of the agents. Null: the Stage has no
 * threshold (Queued, a Check, Deploy, Closing without `stuck_after`; Done always).
 */
export function stuckAfterMs(stage: PipelineStage, waits: string | null): number | null {
  if (stage.kind === 'done') return null
  const own = stage.stuck_after === undefined ? null : /^(\d+)([hm])$/u.exec(stage.stuck_after)
  if (own) return Number(own[1]) * (own[2] === 'h' ? HOUR_MS : MINUTE_MS)
  const who = whoWaits({ waits })
  if (TEAM_KINDS.has(stage.kind) || who === 'owner' || who === 'team') return PEOPLE_STUCK_MS
  return AGENT_KINDS.has(stage.kind) ? AGENT_STUCK_MS : null
}

export interface Stuck {
  /** Whether the Ticket has stood on its Stage for its threshold or longer. */
  stuck: boolean
  /** How long it has stood there: now − enteredAt. */
  forMs: number
  /** The threshold (stuckAfterMs); null when the Stage has none. */
  afterMs: number | null
}

/** How long a Ticket has stood on `stage` at `now` and whether that makes it stuck; null without a known `enteredAt`. */
export function stuckOf(stage: PipelineStage, ticket: Pick<TicketStage, 'waits' | 'enteredAt'>, now: number): Stuck | null {
  const entered = timeOf(ticket.enteredAt)
  if (entered === null) return null
  const forMs = Math.max(0, now - entered)
  const afterMs = stuckAfterMs(stage, ticket.waits)
  return { stuck: afterMs !== null && forMs >= afterMs, forMs, afterMs }
}

/** The time on a Stage in words, as the tooltips say it: «on CI for 3 h». */
export function onStageFor(title: string, ms: number): string {
  const minutes = Math.floor(ms / MINUTE_MS)
  const hours = Math.floor(ms / HOUR_MS)
  const time = hours < 1 ? `${minutes} min` : hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`
  return `on ${title} for ${time}`
}
